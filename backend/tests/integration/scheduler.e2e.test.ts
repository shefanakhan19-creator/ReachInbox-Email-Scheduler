import { Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { exec, rows } from '../../src/config/db';
import * as userModel from '../../src/models/userModel';
import { emailQueue } from '../../src/queues/emailQueue';
import { reconcile } from '../../src/services/reconcileService';
import { WINDOW_MS } from '../../src/services/rateLimiter';
import { scheduleBatch } from '../../src/services/schedulerService';
import { createCustomSender } from '../../src/services/senderService';
import * as slackService from '../../src/services/slackService';
import * as slackModel from '../../src/models/slackModel';
import { encrypt } from '../../src/utils/crypto';
import { createEmailWorker } from '../../src/workers/emailWorker';
import { AuthUser } from '../../src/types';
import { ensureSafeWindow, resetState, shutdownInfra, sleep, startFakeSlack, startSmtpSink, waitFor } from './helpers';

const up = inject('infraUp');

interface Row {
  seq: number;
  recipient: string;
  status: string;
  scheduled_at: Date;
  attempts: number;
  error: string | null;
}

describe.skipIf(!up)('scheduler end-to-end (real MySQL + Redis + BullMQ + SMTP sink)', () => {
  let sink: Awaited<ReturnType<typeof startSmtpSink>>;
  let user: AuthUser;
  let worker: Worker;
  let senderCounter = 0;

  const makeSender = async (port = sink.port) =>
    createCustomSender(user.id, { name: `Sender ${++senderCounter}`, fromEmail: `sender${senderCounter}@test.local`, smtpHost: '127.0.0.1', smtpPort: port, smtpSecure: false });

  const recipients = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}@example.test`);

  const batchRows = (batchId: number) =>
    rows<Row>('SELECT seq, recipient, status, scheduled_at, attempts, error FROM emails WHERE batch_id = ? ORDER BY seq', [batchId]);

  const countStatus = async (batchId: number, status: string) => (await batchRows(batchId)).filter((r) => r.status === status).length;

  beforeAll(async () => {
    await resetState();
    sink = await startSmtpSink(['bad0@example.test']);
    user = await userModel.upsertGoogleUser({ googleId: 'g-e2e', email: 'e2e@test.local', name: 'E2E', picture: null });
    worker = createEmailWorker();
  });

  afterAll(async () => {
    await worker.close();
    await sink.close();
    await emailQueue.obliterate({ force: true }).catch(() => undefined);
    await shutdownInfra();
  });

  it('sends a bulk batch in order and respects the minimum delay between sends', async () => {
    const sender = await makeSender();
    const { batchId } = await scheduleBatch({
      userId: user.id, senderId: sender.id, subject: 'Bulk', body: 'hello', startAt: new Date(), delayMs: 600, hourlyLimit: 100, recipients: recipients('bulk', 5),
    });
    await waitFor(async () => (await countStatus(batchId, 'sent')) === 5, 20_000);

    const got = sink.to('bulk');
    expect(got.map((m) => m.to)).toEqual(recipients('bulk', 5)); // original order preserved
    for (let i = 1; i < got.length; i++) expect(got[i].at - got[i - 1].at).toBeGreaterThanOrEqual(500);
    expect(got[0].messageId).toMatch(/^<email-\d+\.\d+@reachinbox-scheduler\.local>$/);
  });

  it('enforces the hourly limit across two concurrent workers and reschedules the rest to the next window', async () => {
    await ensureSafeWindow(15_000);
    const second = createEmailWorker(); // second consumer on the same queue = horizontal scaling
    try {
      const sender = await makeSender();
      const windowEnd = (Math.floor(Date.now() / WINDOW_MS) + 1) * WINDOW_MS;
      const { batchId } = await scheduleBatch({
        userId: user.id, senderId: sender.id, subject: 'Limit', body: 'x', startAt: new Date(), delayMs: 0, hourlyLimit: 8, recipients: recipients('conc', 20),
      });
      await waitFor(async () => {
        const r = await batchRows(batchId);
        return r.filter((x) => x.status === 'sent').length === 8 && r.filter((x) => x.status === 'scheduled' && x.scheduled_at.getTime() >= windowEnd).length === 12;
      }, 20_000);
      await sleep(1500);
      expect(await countStatus(batchId, 'sent')).toBe(8); // still exactly 8 - no over-spend
      expect(sink.to('conc')).toHaveLength(8);
    } finally {
      await second.close();
    }
  });

  it('keeps order after rescheduling and sends exactly one Slack alert per window (Slack connected)', async () => {
    await ensureSafeWindow(20_000);
    const slack = await startFakeSlack();
    try {
      await slackModel.upsert({ userId: user.id, teamId: 'T1', teamName: 'Team', channel: '#alerts', channelId: 'C1', webhookUrlEnc: encrypt(slack.url) });
      const sender = await makeSender();
      const windowEnd = (Math.floor(Date.now() / WINDOW_MS) + 1) * WINDOW_MS;
      const { batchId } = await scheduleBatch({
        userId: user.id, senderId: sender.id, subject: 'Slack', body: 'x', startAt: new Date(), delayMs: 1000, hourlyLimit: 3, recipients: recipients('slk', 6),
      });
      await waitFor(async () => {
        const r = await batchRows(batchId);
        return r.filter((x) => x.status === 'sent').length === 3 && r.filter((x) => x.status === 'scheduled' && x.scheduled_at.getTime() >= windowEnd).length === 3;
      }, 25_000);

      const moved = (await batchRows(batchId)).filter((r) => r.status === 'scheduled');
      expect(moved.map((m) => m.seq)).toEqual([3, 4, 5]);
      const times = moved.map((m) => m.scheduled_at.getTime());
      expect(times[1]).toBeGreaterThan(times[0]);
      expect(times[2]).toBeGreaterThan(times[1]);

      await waitFor(async () => slack.posts.length >= 1, 5000);
      await sleep(500);
      expect(slack.posts).toHaveLength(1); // 3 deferred jobs -> ONE notification
      expect(slack.posts[0].text).toContain('Hourly email limit reached');
    } finally {
      await slackService.disconnect(user.id);
      await slack.close();
    }
  });

  it('keeps scheduling when Slack is disconnected and notifications resume after reconnecting', async () => {
    await ensureSafeWindow(10_000);
    const slack = await startFakeSlack();
    try {
      const sender = await makeSender();
      const run = async (label: string, expectedSent: number) => {
        const { batchId } = await scheduleBatch({
          userId: user.id, senderId: sender.id, subject: label, body: 'x', startAt: new Date(), delayMs: 0, hourlyLimit: 1, recipients: recipients(label, 2),
        });
        await waitFor(async () => (await countStatus(batchId, 'sent')) === expectedSent && (await batchRows(batchId)).some((r) => r.status === 'scheduled' && r.scheduled_at.getTime() > Date.now() + 60_000), 15_000);
      };
      await run('noslack', 1); // Slack not connected: first email sent, second deferred, nothing crashes
      expect(slack.posts).toHaveLength(0);

      await slackModel.upsert({ userId: user.id, teamId: 'T1', teamName: 'Team', channel: '#alerts', channelId: 'C1', webhookUrlEnc: encrypt(slack.url) });
      await run('reconnected', 0); // quota already used this hour -> both deferred; the earlier alert claim was released, so Slack is notified now
      await waitFor(async () => slack.posts.length === 1, 5000);
    } finally {
      await slackService.disconnect(user.id);
      await slack.close();
    }
  });

  it('prevents duplicate sends: idempotency key, duplicate jobs and the unique recipient constraint', async () => {
    const sender = await makeSender();
    const base = { userId: user.id, senderId: sender.id, subject: 'Dup', body: 'x', delayMs: 0, hourlyLimit: 100 };

    // (a) the same Idempotency-Key never creates a second batch
    const first = await scheduleBatch({ ...base, startAt: new Date(Date.now() + 800), recipients: recipients('dup', 1), idempotencyKey: 'key-12345678' });
    const again = await scheduleBatch({ ...base, startAt: new Date(Date.now() + 800), recipients: recipients('dup', 1), idempotencyKey: 'key-12345678' });
    expect(again.duplicate).toBe(true);
    expect(again.batchId).toBe(first.batchId);

    // (b) even a rogue second job for the same email cannot cause a second SMTP send (atomic DB claim)
    const [{ id: emailId }] = await rows<{ id: number }>('SELECT id FROM emails WHERE batch_id = ?', [first.batchId]);
    await emailQueue.add('send', { emailId }, { jobId: 'rogue-duplicate-job', delay: 800 });
    await waitFor(async () => (await countStatus(first.batchId, 'sent')) === 1, 15_000);
    await sleep(1500);
    expect(sink.to('dup')).toHaveLength(1);

    // (c) UNIQUE(batch_id, recipient) at the database level
    await expect(exec('INSERT INTO emails (batch_id, user_id, sender_id, seq, recipient, subject, scheduled_at) VALUES (?, ?, ?, 99, ?, ?, ?)', [first.batchId, user.id, sender.id, 'dup0@example.test', 'Dup', new Date()])).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
  });

  it('marks permanently rejected recipients as failed and retries transient errors before failing', async () => {
    // permanent: SMTP 550 -> failed immediately, one attempt
    const sender = await makeSender();
    const perm = await scheduleBatch({ userId: user.id, senderId: sender.id, subject: 'Perm', body: 'x', startAt: new Date(), delayMs: 0, hourlyLimit: 100, recipients: ['bad0@example.test'] });
    await waitFor(async () => (await countStatus(perm.batchId, 'failed')) === 1, 15_000);
    const [p] = await batchRows(perm.batchId);
    expect(p.attempts).toBe(1);
    expect(p.error).toContain('550');

    // transient: connection refused -> retried with backoff, then failed after MAX_SEND_ATTEMPTS
    const dead = await makeSender(1);
    const trans = await scheduleBatch({ userId: user.id, senderId: dead.id, subject: 'Trans', body: 'x', startAt: new Date(), delayMs: 0, hourlyLimit: 100, recipients: ['trans0@example.test'] });
    await waitFor(async () => (await countStatus(trans.batchId, 'failed')) === 1, 20_000);
    const [t] = await batchRows(trans.batchId);
    expect(t.attempts).toBe(3);
    expect(t.error).toContain('gave up after 3 attempts');
  });

  it('recovers from Redis data loss: reconciliation rebuilds jobs from MySQL and min-delay still holds', async () => {
    const sender = await makeSender();
    const { batchId } = await scheduleBatch({
      userId: user.id, senderId: sender.id, subject: 'Recover', body: 'x', startAt: new Date(Date.now() + 1500), delayMs: 800, hourlyLimit: 100, recipients: recipients('rec', 4),
    });
    await emailQueue.obliterate({ force: true }); // simulate losing every job in Redis
    await sleep(4500); // every email is now overdue but nothing is queued
    expect(await countStatus(batchId, 'scheduled')).toBe(4);
    expect(sink.to('rec')).toHaveLength(0);

    const report = await reconcile();
    expect(report.requeued).toBeGreaterThanOrEqual(4);
    await waitFor(async () => (await countStatus(batchId, 'sent')) === 4, 20_000);

    const got = sink.to('rec');
    expect(got).toHaveLength(4);
    // All 4 were due at once and 3 slots of concurrency were available; the Redis min-delay gate serialised them.
    for (let i = 1; i < got.length; i++) expect(got[i].at - got[i - 1].at).toBeGreaterThanOrEqual(700);
  });

  it('turns a stale "sending" row (crash mid-send) into "unknown" instead of resending it', async () => {
    const sender = await makeSender();
    const { batchId } = await scheduleBatch({
      userId: user.id, senderId: sender.id, subject: 'Stale', body: 'x', startAt: new Date(Date.now() + 3_600_000), delayMs: 0, hourlyLimit: 100, recipients: ['stale0@example.test'],
    });
    await exec("UPDATE emails SET status = 'sending', sending_at = ? WHERE batch_id = ?", [new Date(Date.now() - 3_600_000), batchId]);
    const report = await reconcile();
    expect(report.markedUnknown).toBe(1);
    const [r] = await batchRows(batchId);
    expect(r.status).toBe('unknown');
    expect(r.error).toContain('NOT retried');
    expect(sink.to('stale')).toHaveLength(0);
  });

  it('keeps scheduled jobs across a worker restart and sends them once the new worker starts', async () => {
    await worker.close(); // "server stopped"
    const sender = await makeSender();
    const { batchId } = await scheduleBatch({
      userId: user.id, senderId: sender.id, subject: 'Restart', body: 'x', startAt: new Date(Date.now() + 800), delayMs: 500, hourlyLimit: 100, recipients: recipients('rst', 2),
    });
    await sleep(2000); // jobs are due but nobody is consuming
    expect(await countStatus(batchId, 'sent')).toBe(0);
    worker = createEmailWorker(); // "server started again"
    await waitFor(async () => (await countStatus(batchId, 'sent')) === 2, 20_000);
    expect(sink.to('rst')).toHaveLength(2);
  });
});
