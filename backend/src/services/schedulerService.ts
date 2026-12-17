import { withTransaction } from '../config/db';
import * as batchModel from '../models/batchModel';
import * as emailModel from '../models/emailModel';
import * as senderModel from '../models/senderModel';
import { buildJob, enqueueBulk } from '../queues/emailQueue';
import { AppError, errorMessage } from '../utils/errors';
import { logger } from '../utils/logger';
import { syncEmails } from './searchService';

export interface ScheduleInput {
  userId: number;
  senderId: number;
  subject: string;
  body: string;
  startAt: Date;
  delayMs: number;
  hourlyLimit: number;
  recipients: string[];
  idempotencyKey?: string | null;
}

export interface ScheduleResult {
  batchId: number;
  total: number;
  firstScheduledAt: string;
  lastScheduledAt: string;
  duplicate: boolean;
  enqueued: boolean;
}

const INSERT_CHUNK = 500;

/**
 * 1. Verify the sender belongs to the user.
 * 2. Replay protection: the same Idempotency-Key returns the original batch.
 * 3. In ONE transaction insert the batch + every email row (status=scheduled, spaced by delayMs).
 *    MySQL is now the durable source of truth.
 * 4. After commit, add delayed BullMQ jobs (jobId = email-<id>). If Redis is down at this moment the
 *    rows still exist and startup reconciliation re-creates the jobs - nothing is lost.
 */
export async function scheduleBatch(input: ScheduleInput): Promise<ScheduleResult> {
  const sender = await senderModel.findForUser(input.senderId, input.userId);
  if (!sender) throw new AppError(404, 'Sender not found');

  if (input.idempotencyKey) {
    const existing = await batchModel.findByIdempotencyKey(input.userId, input.idempotencyKey);
    if (existing) return summarizeExisting(existing.id, existing.total_count);
  }

  const now = Date.now();
  const base = Math.max(input.startAt.getTime(), now); // never schedule in the past
  const times = input.recipients.map((_, i) => new Date(base + i * input.delayMs));

  let batchId: number;
  try {
    batchId = await withTransaction(async (conn) => {
      const id = await batchModel.insert(conn, {
        userId: input.userId,
        senderId: input.senderId,
        subject: input.subject,
        body: input.body,
        startAt: new Date(base),
        delayMs: input.delayMs,
        hourlyLimit: input.hourlyLimit,
        totalCount: input.recipients.length,
        idempotencyKey: input.idempotencyKey ?? null,
      });
      for (let i = 0; i < input.recipients.length; i += INSERT_CHUNK) {
        const slice = input.recipients.slice(i, i + INSERT_CHUNK);
        await emailModel.bulkInsert(
          conn,
          slice.map((recipient, j) => ({
            batchId: id,
            userId: input.userId,
            senderId: input.senderId,
            seq: i + j,
            recipient,
            subject: input.subject,
            scheduledAt: times[i + j],
          })),
        );
      }
      return id;
    });
  } catch (err) {
    // Two identical requests racing: the unique idempotency key lets only one transaction win.
    if (input.idempotencyKey && (err as { code?: string }).code === 'ER_DUP_ENTRY') {
      const existing = await batchModel.findByIdempotencyKey(input.userId, input.idempotencyKey);
      if (existing) return summarizeExisting(existing.id, existing.total_count);
    }
    throw err;
  }

  // Read ids back in order (never assume auto-increment ids are contiguous).
  const created = await emailModel.listByBatch(batchId);
  let enqueued = true;
  try {
    await enqueueBulk(created.map((e) => buildJob(e.id, e.scheduled_at, now)));
  } catch (err) {
    enqueued = false;
    logger.error('Could not enqueue jobs; reconciliation will recover them', { batchId, error: errorMessage(err) });
  }
  void syncEmails(created.map((e) => e.id));

  return {
    batchId,
    total: created.length,
    firstScheduledAt: created[0].scheduled_at.toISOString(),
    lastScheduledAt: created[created.length - 1].scheduled_at.toISOString(),
    duplicate: false,
    enqueued,
  };
}

async function summarizeExisting(batchId: number, total: number): Promise<ScheduleResult> {
  const emails = await emailModel.listByBatch(batchId);
  return {
    batchId,
    total,
    firstScheduledAt: emails[0]?.scheduled_at.toISOString() ?? new Date().toISOString(),
    lastScheduledAt: emails[emails.length - 1]?.scheduled_at.toISOString() ?? new Date().toISOString(),
    duplicate: true,
    enqueued: true,
  };
}

