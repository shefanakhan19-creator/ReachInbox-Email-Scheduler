import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

// Always load backend/.env regardless of the current working directory.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const bool = (def: boolean) =>
  z
    .enum(['true', 'false'])
    .default(def ? 'true' : 'false')
    .transform((v) => v === 'true');

// Fail fast on boot when configuration is missing or malformed.
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  FRONTEND_URL: z.string().url(),
  BACKEND_URL: z.string().url(),

  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string(),
  DB_NAME: z.string().regex(/^[A-Za-z0-9_]+$/, 'DB_NAME may only contain letters, digits and _'),

  REDIS_HOST: z.string().min(1),
  REDIS_PORT: z.coerce.number().int().default(6379),
  REDIS_PASSWORD: z.string().default(''),
  REDIS_KEY_PREFIX: z.string().min(1).default('reachinbox'),

  ELASTICSEARCH_ENABLED: bool(true),
  ELASTICSEARCH_URL: z.string().url().default('http://localhost:9200'),
  ELASTICSEARCH_INDEX: z.string().default('reachinbox-emails'),

  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 64 hex characters (32 bytes)'),

  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  GOOGLE_REDIRECT_URI: z.string().default(''),
  SLACK_CLIENT_ID: z.string().default(''),
  SLACK_CLIENT_SECRET: z.string().default(''),
  SLACK_REDIRECT_URI: z.string().default(''),

  // Scheduler tuning
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  RUN_WORKER_IN_API: bool(true),
  DEFAULT_DELAY_SECONDS: z.coerce.number().min(0).default(2),
  DEFAULT_HOURLY_LIMIT: z.coerce.number().int().min(1).default(50),
  MAX_RECIPIENTS_PER_BATCH: z.coerce.number().int().min(1).default(10000),
  MAX_SEND_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  RETRY_BACKOFF_MS: z.coerce.number().int().min(10).default(5000),
  SENDING_STALE_MS: z.coerce.number().int().min(1000).default(300000),

  // Comma separated list of emails allowed to open Bull Board and admin endpoints.
  // Empty = any signed-in user in development, nobody in production.
  ADMIN_EMAILS: z.string().default(''),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Invalid environment configuration:\n${issues}\nCopy backend/.env.example to backend/.env and fill it in.`);
  process.exit(1);
}

const data = parsed.data;

export const env = {
  ...data,
  GOOGLE_REDIRECT_URI: data.GOOGLE_REDIRECT_URI || `${data.BACKEND_URL}/auth/google/callback`,
  SLACK_REDIRECT_URI: data.SLACK_REDIRECT_URI || `${data.BACKEND_URL}/auth/slack/callback`,
  ADMIN_EMAILS: data.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
};
