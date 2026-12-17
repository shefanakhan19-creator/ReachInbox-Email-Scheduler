import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { rows } from '../../src/config/db';
import * as userModel from '../../src/models/userModel';
import { emailQueue } from '../../src/queues/emailQueue';
import { reconcile } from '../../src/services/reconcileService';
import { scheduleBatch } from '../../src/services/schedulerService';
import { createCustomSender } from '../../src/services/senderService';
import { AuthUser } from '../../src/types';
import { createEmailWorker } from '../../src/workers/emailWorker';
import { resetState, shutdownInfra, startSmtpSink, waitFor } from './helpers';

const up = inject('infraUp');
const gen = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}@example.test`);

describe.skipIf(!up)('scale: 1,000+ jobs (no real emails are sent)', () => {
  let user: AuthUser;
  let sink: Awaited<ReturnType<typeof startSmtpSink>>;

  beforeAll(async () => {
    await resetState();
    sink = await startSmtpSink();
    user = await userModel.upsertGoogleUser({ googleId: 'g-scale', email: 'scale@test.local', name: 'Scale', picture: null });
  });
  afterAll(async () => {
    await sink.close();
    await emailQueue.obliterate({ force: true }).catch(() => undefined);
    await shutdownInfra();
  });

  it('schedules 1,500 delayed jobs quickly, durably and without sending anything', async () => {
    const sender = await createCustomSender(user.id, { name: 'S', fromEmail: 'scale1@test.local', smtpHost: '127.0.0.1', smtpPort: sink.port, smtpSecure: false });
    const t0 = Date.now();
    const res = await scheduleBatch({
      userId: user.id, senderId: sender.id, subject: 'Scale', body: 'x', startAt: new Date(Date.now() + 24 * 3_600_000), delayMs: 2000, hourlyLimit: 100, recipients: gen('future', 1500),
    });
    const elapsed = Date.now() - t0;

    expect(res.total).toBe(1500);
    expect(res.enqueued).toBe(true);
    expect(elapsed).toBeLessThan(15_000);
    expect((await emailQueue.getJobCounts('delayed')).delayed).toBe(1500);
    const [{ c }] = await rows<{ c: number }>("SELECT COUNT(*) AS c FROM emails WHERE batch_id = ? AND status = 'scheduled'", [res.batchId]);
    expect(Number(c)).toBe(1500);
    expect(sink.messages).toHaveLength(0);

    // Reconciliation sees every job already present -> creates nothing (idempotent).
    const report = await reconcile();
    expect(report.requeued).toBe(0);
    expect(report.alreadyQueued).toBe(1500);
    console.log(`[scale] scheduled 1500 emails (MySQL + BullMQ) in ${elapsed} ms`);
  });

  it('delivers 1,000 emails exactly once through two concurrent workers into a local SMTP sink', async () => {
    await emailQueue.obliterate({ force: true });
    const sender = await createCustomSender(user.id, { name: 'S2', fromEmail: 'scale2@test.local', smtpHost: '127.0.0.1', smtpPort: sink.port, smtpSecure: false });
    const w1 = createEmailWorker();
    const w2 = createEmailWorker();
    try {
      const t0 = Date.now();
      const { batchId } = await scheduleBatch({
        userId: user.id, senderId: sender.id, subject: 'Blast', body: 'x', startAt: new Date(), delayMs: 0, hourlyLimit: 100_000, recipients: gen('blast', 1000),
      });
      await waitFor(async () => {
        const [{ c }] = await rows<{ c: number }>("SELECT COUNT(*) AS c FROM emails WHERE batch_id = ? AND status = 'sent'", [batchId]);
        return Number(c) === 1000;
      }, 150_000, 250);
      const delivered = sink.to('blast');
      expect(delivered).toHaveLength(1000);
      expect(new Set(delivered.map((m) => m.to)).size).toBe(1000); // no duplicates
      console.log(`[scale] delivered 1000 emails to the local sink in ${Date.now() - t0} ms`);
    } finally {
      await w1.close();
      await w2.close();
    }
  });
});
