import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env';
import * as admin from '../controllers/adminController';
import * as auth from '../controllers/authController';
import * as emails from '../controllers/emailController';
import * as senders from '../controllers/senderController';
import * as slack from '../controllers/slackController';
import { requireAdmin, requireAuth, requireAuthPage } from '../middleware/auth';
import { recipientUpload } from '../middleware/upload';
import { searchEnabled } from '../services/searchService';
import { slackConfigured } from '../services/slackService';
import { asyncHandler as h } from '../utils/asyncHandler';

const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 60, standardHeaders: true, legacyHeaders: false });
const apiLimiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false });

// ---------- Browser OAuth flows + session ----------
export const authRouter = Router();
authRouter.use(authLimiter);
authRouter.get('/google', auth.startGoogle);
authRouter.get('/google/callback', h(async (req, res) => auth.googleCallback(req, res)));
authRouter.post('/logout', auth.logout);
authRouter.get('/slack', requireAuthPage, slack.startSlack);
authRouter.get('/slack/callback', h(async (req, res) => slack.slackCallback(req, res)));

// ---------- JSON API (all routes require a valid session) ----------
export const apiRouter = Router();
apiRouter.use(apiLimiter);
apiRouter.use(requireAuth);

apiRouter.get('/me', auth.me);
apiRouter.get('/config', (_req, res) => {
  res.json({
    defaults: { delaySeconds: env.DEFAULT_DELAY_SECONDS, hourlyLimit: env.DEFAULT_HOURLY_LIMIT },
    maxRecipients: env.MAX_RECIPIENTS_PER_BATCH,
    googleConfigured: auth.googleConfigured(),
    slackConfigured: slackConfigured(),
    searchEnabled,
    bullBoardUrl: `${env.BACKEND_URL}/admin/queues`,
  });
});

apiRouter.get('/senders', h(senders.list));
apiRouter.post('/senders', h(senders.createCustom));
apiRouter.post('/senders/ethereal', h(senders.createEthereal));
apiRouter.delete('/senders/:id', h(senders.remove));

apiRouter.post('/emails/schedule', recipientUpload, h(emails.schedule));
apiRouter.get('/emails/scheduled', h(emails.listHandler('scheduled')));
apiRouter.get('/emails/sent', h(emails.listHandler('sent')));
apiRouter.get('/emails/summary', h(emails.summary));
apiRouter.get('/search', h(emails.search));

apiRouter.get('/slack/status', h(slack.slackStatus));
apiRouter.post('/slack/test', h(slack.slackTest));
apiRouter.delete('/slack', h(slack.slackDisconnect));

apiRouter.post('/admin/reconcile', requireAdmin, h(admin.runReconcile));
apiRouter.post('/admin/reindex', requireAdmin, h(admin.runReindex));
