import { app } from './app';
import { env } from './config/env';
import { pool } from './config/db';
import { redis } from './config/redis';
import { runMigrations } from './db/migrate';
import { emailQueue } from './queues/emailQueue';
import { reconcile } from './services/reconcileService';
import { reconcileIndex } from './services/searchService';
import { closeAllTransports } from './services/senderService';
import { createEmailWorker } from './workers/emailWorker';
import { errorMessage } from './utils/errors';
import { logger } from './utils/logger';

async function main(): Promise<void> {
  await runMigrations();

  const worker = env.RUN_WORKER_IN_API ? createEmailWorker() : null;

  // Recovery after restarts: re-create any BullMQ job that MySQL says should exist.
  await reconcile().catch((err) => logger.error('Reconciliation failed', { error: errorMessage(err) }));
  void reconcileIndex();

  const server = app.listen(env.PORT, () => {
    logger.info(`API listening on ${env.BACKEND_URL} (worker ${worker ? 'embedded' : 'external'})`);
    logger.info(`Bull Board: ${env.BACKEND_URL}/admin/queues`);
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info(`${signal} received, shutting down gracefully`);
    server.close();
    await worker?.close(); // waits for in-flight jobs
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
  logger.error('Fatal startup error', { error: err instanceof Error ? err.stack ?? err.message : String(err) });
  process.exit(1);
});
