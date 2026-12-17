// Stand-alone worker process: run several of these (`npm run start:worker`) to scale horizontally.
import { pool } from './config/db';
import { redis } from './config/redis';
import { runMigrations } from './db/migrate';
import { emailQueue } from './queues/emailQueue';
import { reconcile } from './services/reconcileService';
import { closeAllTransports } from './services/senderService';
import { createEmailWorker } from './workers/emailWorker';
import { errorMessage } from './utils/errors';
import { logger } from './utils/logger';

async function main(): Promise<void> {
  await runMigrations();
  const worker = createEmailWorker();
  await reconcile().catch((err) => logger.error('Reconciliation failed', { error: errorMessage(err) }));

  const shutdown = async (signal: string) => {
    logger.info(`${signal} received, closing worker`);
    await worker.close();
    await emailQueue.close();
    closeAllTransports();
    await pool.end();
    redis.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('Fatal worker error', { error: err instanceof Error ? err.stack ?? err.message : String(err) });
  process.exit(1);
});
