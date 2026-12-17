import { Worker } from 'bullmq';
import { env } from '../config/env';
import { bullConnection } from '../config/redis';
import { EMAIL_QUEUE_NAME } from '../queues/emailQueue';
import { processEmailJob } from '../services/emailProcessor';
import { EmailJobData } from '../types';
import { logger } from '../utils/logger';

/**
 * A worker is just a consumer of the Redis-backed queue, so you can run as many processes as you
 * like (`npm run start:worker`) - the Lua rate limiter and the MySQL claim keep them consistent.
 */
export function createEmailWorker(): Worker<EmailJobData> {
  const worker = new Worker<EmailJobData>(EMAIL_QUEUE_NAME, (job, token) => processEmailJob(job, token), {
    connection: bullConnection,
    prefix: env.REDIS_KEY_PREFIX,
    concurrency: env.WORKER_CONCURRENCY,
    lockDuration: 60_000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  });

  worker.on('failed', (job, err) => logger.error('Job failed', { jobId: job?.id, error: err.message }));
  worker.on('error', (err) => logger.error('Worker error', { error: err.message }));
  logger.info('Email worker started', { concurrency: env.WORKER_CONCURRENCY });
  return worker;
}
