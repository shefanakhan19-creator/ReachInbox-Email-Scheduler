import IORedis from 'ioredis';
import { env } from './env';
import { logger } from '../utils/logger';

const base = {
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  password: env.REDIS_PASSWORD || undefined,
};

/** Shared client used for the atomic rate-limit Lua script and alert de-duplication. */
export const redis = new IORedis(base);
redis.on('error', (err) => logger.error('Redis client error', { message: err.message }));

/** BullMQ needs `maxRetriesPerRequest: null` so blocking commands are never aborted. */
export const bullConnection = { ...base, maxRetriesPerRequest: null as null };
