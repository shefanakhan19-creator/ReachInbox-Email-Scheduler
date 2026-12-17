import { env } from '../config/env';
import * as emailModel from '../models/emailModel';
import { buildJob, emailQueue, enqueueBulk, jobIdFor } from '../queues/emailQueue';
import { logger } from '../utils/logger';
import { syncEmails } from './searchService';

export interface ReconcileReport {
  markedUnknown: number;
  scheduledInMysql: number;
  alreadyQueued: number;
  requeued: number;
}

/**
 * MySQL <-> Redis reconciliation. Runs at every start-up of the API/worker (no cron involved) and
 * on demand through POST /api/admin/reconcile. It is idempotent: job ids are deterministic, so
 * running it twice (or from two instances at once) can never create duplicate jobs.
 *
 *  1. 'sending' rows older than SENDING_STALE_MS -> 'unknown' (process died mid-send; not retried).
 *  2. 'scheduled' rows with no live BullMQ job (Redis flushed, enqueue failed, job failed/stalled)
 *     -> a fresh delayed job is created at the row's scheduled_at.
 */
export async function reconcile(): Promise<ReconcileReport> {
  const stale = await emailModel.findStaleSending(new Date(Date.now() - env.SENDING_STALE_MS));
  for (const id of stale) {
    await emailModel.markFinished(
      id,
      'unknown',
      new Date(),
      'The process stopped while this email was being sent. SMTP may or may not have accepted it; it was NOT retried to avoid a duplicate.',
    );
  }
  if (stale.length) await syncEmails(stale);

  const pending = await emailModel.findScheduledForRecovery();
  const missing: { id: number; scheduled_at: Date }[] = [];
  let alreadyQueued = 0;

  for (let i = 0; i < pending.length; i += 200) {
    const chunk = pending.slice(i, i + 200);
    const checks = await Promise.all(
      chunk.map(async (row) => {
        const job = await emailQueue.getJob(jobIdFor(row.id));
        if (!job) return { row, needsJob: true };
        const state = await job.getState();
        if (state === 'completed' || state === 'failed') {
          // Finished in BullMQ but MySQL still says scheduled -> job outcome was lost; recreate it.
          await job.remove().catch(() => undefined);
          return { row, needsJob: true };
        }
        return { row, needsJob: false };
      }),
    );
    for (const c of checks) {
      if (c.needsJob) missing.push(c.row);
      else alreadyQueued++;
    }
  }

  const now = Date.now();
  await enqueueBulk(missing.map((m) => buildJob(m.id, m.scheduled_at, now)));

  const report = { markedUnknown: stale.length, scheduledInMysql: pending.length, alreadyQueued, requeued: missing.length };
  logger.info('Reconciliation finished', { ...report });
  return report;
}
