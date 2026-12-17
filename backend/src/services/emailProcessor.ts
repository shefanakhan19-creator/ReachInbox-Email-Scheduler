import { DelayedError, Job } from 'bullmq';
import { env } from '../config/env';
import * as emailModel from '../models/emailModel';
import { EmailJobData, SendableEmail } from '../types';
import { classifySmtpError } from '../utils/smtpErrors';
import { errorMessage } from '../utils/errors';
import { logger } from '../utils/logger';
import nodemailer from 'nodemailer';
import { acquireSendSlot, WINDOW_MS } from './rateLimiter';
import { syncEmails } from './searchService';
import { getTransport } from './senderService';
import { notifyHourlyLimit } from './slackService';

/** Move the job back to the delayed set and abort the current run (BullMQ's DelayedError contract). */
async function delayJob(job: Job<EmailJobData>, token: string | undefined, untilMs: number): Promise<never> {
  await job.moveToDelayed(Math.max(untilMs, Date.now() + 5), token);
  throw new DelayedError();
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function withRetries<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 200 * (i + 1)));
    }
  }
  throw last;
}

/**
 * Process one email job. Every branch is safe to run twice (stalled-job replays, duplicate jobs):
 *
 *   status check -> due-time check -> atomic Redis slot (min delay + hourly limit)
 *   -> atomic MySQL claim (scheduled -> sending) -> SMTP -> record outcome
 */
export async function processEmailJob(job: Job<EmailJobData>, token?: string): Promise<string> {
  const emailId = job.data.emailId;
  const row = await emailModel.findForSending(emailId);
  if (!row) return 'missing';

  const now = Date.now();

  // A previous run may have died mid-send. Never resend blindly: wait until the row is clearly
  // stale, then record the outcome as UNKNOWN (see docs: SMTP delivery ambiguity).
  if (row.status === 'sending') {
    const startedAt = row.sending_at ? row.sending_at.getTime() : 0;
    if (now - startedAt >= env.SENDING_STALE_MS) {
      await emailModel.markFinished(
        emailId,
        'unknown',
        new Date(),
        'The worker stopped while sending. SMTP may or may not have accepted the message; it was NOT retried to avoid a duplicate.',
      );
      await syncEmails([emailId]);
      return 'marked-unknown';
    }
    return delayJob(job, token, startedAt + env.SENDING_STALE_MS + 1000);
  }
  if (row.status !== 'scheduled') return `skipped:${row.status}`;

  // Woke up early (e.g. clock skew or manual promotion): go back to sleep until due.
  const dueAt = row.scheduled_at.getTime();
  if (dueAt > now + 1000) return delayJob(job, token, dueAt);

  // ---- Atomic min-delay + hourly-limit check across all workers/instances ----
  const slot = await acquireSendSlot({
    senderId: row.sender_id,
    limit: row.hourly_limit,
    minDelayMs: row.delay_ms,
    reservedBucket: job.data.reservedBucket,
  });

  if (slot.kind === 'wait') return delayJob(job, token, slot.until);
  if (slot.kind === 'exhausted') return delayJob(job, token, now + WINDOW_MS);

  if (slot.kind === 'reschedule') {
    const at = new Date(slot.at);
    await emailModel.reschedule(emailId, at);
    await job.updateData({ ...job.data, reservedBucket: slot.bucket });
    await syncEmails([emailId]);
    await notifyHourlyLimit({
      senderId: row.sender_id,
      userId: row.user_id,
      senderLabel: row.from_email,
      limit: row.hourly_limit,
      windowStartMs: Math.floor(now / WINDOW_MS) * WINDOW_MS,
      nextSendAtMs: (Math.floor(now / WINDOW_MS) + 1) * WINDOW_MS,
    });
    logger.info('Hourly limit reached - email rescheduled', { emailId, senderId: row.sender_id, at: at.toISOString() });
    return delayJob(job, token, slot.at);
  }

  // ---- Claim: exactly one worker may move scheduled -> sending ----
  const claimed = await emailModel.claim(emailId, new Date());
  if (!claimed) return 'lost-claim';

  return sendClaimed(job, token, row);
}

async function sendClaimed(job: Job<EmailJobData>, token: string | undefined, row: SendableEmail): Promise<string> {
  const emailId = row.id;
  const transport = getTransport(row.sender_id, row);
  const messageId = `<email-${emailId}.${row.batch_id}@reachinbox-scheduler.local>`;

  let info: Awaited<ReturnType<typeof transport.sendMail>>;
  try {
    info = await transport.sendMail({
      from: { name: row.sender_name, address: row.from_email },
      to: row.recipient,
      subject: row.subject,
      text: row.body,
      html: `<div style="white-space:pre-wrap;font-family:sans-serif">${escapeHtml(row.body)}</div>`,
      messageId,
      headers: { 'X-Scheduler-Email-Id': String(emailId) },
    });
  } catch (err) {
    return handleSendError(job, token, row, err);
  }

  // SMTP accepted the message. Record it (retrying DB errors); if even that fails, the row stays
  // "sending" and is later resolved as UNKNOWN - we never send it again.
  const preview = nodemailer.getTestMessageUrl(info);
  await withRetries(() => emailModel.markSent(emailId, new Date(), info.messageId || messageId, preview || null));
  await syncEmails([emailId]);
  logger.info('Email sent', { emailId, recipient: row.recipient });
  return 'sent';
}

async function handleSendError(job: Job<EmailJobData>, token: string | undefined, row: SendableEmail, err: unknown): Promise<string> {
  const emailId = row.id;
  const message = errorMessage(err);
  const verdict = classifySmtpError(err);
  logger.warn('SMTP send failed', { emailId, verdict, attempt: row.attempts + 1, message });

  if (verdict === 'ambiguous') {
    await emailModel.markFinished(emailId, 'unknown', new Date(), `Delivery outcome unknown (not retried to avoid duplicates): ${message}`);
    await syncEmails([emailId]);
    return 'unknown';
  }

  const attemptsUsed = row.attempts + 1; // claim() already incremented the stored counter
  if (verdict === 'permanent' || attemptsUsed >= env.MAX_SEND_ATTEMPTS) {
    const suffix = verdict === 'transient' ? ` (gave up after ${attemptsUsed} attempts)` : '';
    await emailModel.markFinished(emailId, 'failed', new Date(), `${message}${suffix}`);
    await syncEmails([emailId]);
    return 'failed';
  }

  // Transient: exponential backoff, keep the email "scheduled" so it stays visible in the dashboard.
  const retryAt = new Date(Date.now() + env.RETRY_BACKOFF_MS * 2 ** (attemptsUsed - 1));
  await emailModel.requeue(emailId, retryAt, `Attempt ${attemptsUsed} failed: ${message}`);
  await syncEmails([emailId]);
  return delayJob(job, token, retryAt.getTime());
}
