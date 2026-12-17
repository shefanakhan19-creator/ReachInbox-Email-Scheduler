import { defineConfig } from 'vitest/config';

// Tests use their own MySQL database and their own Redis key prefix so they never touch dev data.
// Integration tests need MySQL + Redis (docker compose up -d mysql redis) and skip themselves otherwise.
export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/globalSetup.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false, // integration files share one DB + Redis
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      FRONTEND_URL: 'http://localhost:5173',
      BACKEND_URL: 'http://localhost:4000',
      DB_HOST: process.env.TEST_DB_HOST ?? '127.0.0.1',
      DB_PORT: process.env.TEST_DB_PORT ?? '3306',
      DB_USER: process.env.TEST_DB_USER ?? 'root',
      DB_PASSWORD: process.env.TEST_DB_PASSWORD ?? 'rootpass',
      DB_NAME: 'email_scheduler_test',
      REDIS_HOST: process.env.TEST_REDIS_HOST ?? '127.0.0.1',
      REDIS_PORT: process.env.TEST_REDIS_PORT ?? '6379',
      REDIS_KEY_PREFIX: 'reachinbox_test',
      ELASTICSEARCH_ENABLED: 'false',
      SESSION_SECRET: 'test_session_secret_test_session_secret_1234',
      ENCRYPTION_KEY: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
      WORKER_CONCURRENCY: '3',
      RUN_WORKER_IN_API: 'false',
      MAX_SEND_ATTEMPTS: '3',
      RETRY_BACKOFF_MS: '200',
      SENDING_STALE_MS: '2000',
    },
  },
});
