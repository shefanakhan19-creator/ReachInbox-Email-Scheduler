import { JobsOptions, Queue } from 'bullmq';
import { bullConnection } from '../config/redis';
import { env } from '../config/env';
import { EmailJobData } from '../types';

export const EMAIL_QUEUE_NAME = 'email-send';

/**
 * BullMQ delayed jobs live in Redis, so they survive API restarts. Completed jobs are kept for a day:
 * while a job with the same id exists, BullMQ refuses to add it again (idempotent enqueue).
 * Even after cleanup, the MySQL status check + atomic claim prevents a second send.
 */
export const emailQueue = new Queue<EmailJobData>(EMAIL_QUEUE_NAME, {
  connection: bullConnection,
  prefix: env.REDIS_KEY_PREFIX,
  defaultJobOptions: {
    // Safety net for unexpected infrastructure errors (DB/Redis blips). SMTP retries are handled
    // explicitly by the processor with delayed re-scheduling.
    attempts: 5,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: { age: 24 * 3600, count: 50000 },
    removeOnFail: { age: 7 * 24 * 3600 },
  },
});

/** Deterministic job id => one job per email, ever. */
export const jobIdFor = (emailId: number): string => `email-${emailId}`;

export interface BulkJob {
  name: string;
  data: EmailJobData;
  opts: JobsOptions;
}

export const buildJob = (emailId: number, scheduledAt: Date, now = Date.now()): BulkJob => ({
  name: 'send',
  data: { emailId },
  opts: { jobId: jobIdFor(emailId), delay: Math.max(0, scheduledAt.getTime() - now) },
});

/** Add jobs in chunks so 1000+ emails don't build one giant Redis pipeline. */
export async function enqueueBulk(jobs: BulkJob[], chunkSize = 500): Promise<void> {
  for (let i = 0; i < jobs.length; i += chunkSize) {
    await emailQueue.addBulk(jobs.slice(i, i + chunkSize));
  }
}
