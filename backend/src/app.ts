import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { pool } from './config/db';
import { redis } from './config/redis';
import { requireAdmin, requireAuthPage } from './middleware/auth';
import { errorHandler, notFound } from './middleware/errorHandler';
import { emailQueue } from './queues/emailQueue';
import { apiRouter, authRouter } from './routes';

export const app = express();
app.disable('x-powered-by');
app.use(cookieParser());

// Live BullMQ dashboard. Mounted before the global CSP because Bull Board ships inline assets;
// access still requires a signed-in (and, if ADMIN_EMAILS is set, authorised) user.
const boardAdapter = new ExpressAdapter();
boardAdapter.setBasePath('/admin/queues');
createBullBoard({ queues: [new BullMQAdapter(emailQueue)], serverAdapter: boardAdapter });
app.use(
  '/admin/queues',
  helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }),
  requireAuthPage,
  requireAdmin,
  boardAdapter.getRouter(),
);

app.use(helmet());
// credentials:true lets the browser send the httpOnly session cookie from the React app.
app.use(cors({ origin: env.FRONTEND_URL, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', async (_req, res) => {
  const status = { mysql: 'down', redis: 'down' };
  try {
    await pool.query('SELECT 1');
    status.mysql = 'up';
  } catch {
    /* reported as down */
  }
  try {
    if ((await redis.ping()) === 'PONG') status.redis = 'up';
  } catch {
    /* reported as down */
  }
  res.status(status.mysql === 'up' && status.redis === 'up' ? 200 : 503).json(status);
});

app.use('/auth', authRouter);
app.use('/api', apiRouter);
app.use(notFound);
app.use(errorHandler);
