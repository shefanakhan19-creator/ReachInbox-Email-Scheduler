import IORedis from 'ioredis';
import mysql from 'mysql2/promise';

declare module 'vitest' {
  export interface ProvidedContext {
    infraUp: boolean;
  }
}

/** Integration suites need MySQL + Redis. If they are not reachable the suites skip themselves. */
export default async function setup({ provide }: { provide: (key: 'infraUp', value: boolean) => void }): Promise<void> {
  let up = false;
  try {
    const conn = await mysql.createConnection({
      host: process.env.TEST_DB_HOST ?? '127.0.0.1',
      port: Number(process.env.TEST_DB_PORT ?? 3306),
      user: process.env.TEST_DB_USER ?? 'root',
      password: process.env.TEST_DB_PASSWORD ?? 'rootpass',
      connectTimeout: 2000,
    });
    await conn.end();
    const redis = new IORedis({
      host: process.env.TEST_REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.TEST_REDIS_PORT ?? 6379),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    redis.on('error', () => undefined);
    await redis.connect();
    await redis.ping();
    redis.disconnect();
    up = true;
  } catch {
    console.warn('\n[tests] MySQL and/or Redis not reachable - integration tests will be SKIPPED. Run `docker compose up -d mysql redis` first.\n');
  }
  provide('infraUp', up);
}
