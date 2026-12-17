import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import * as slackService from '../services/slackService';
import { AppError, errorMessage } from '../utils/errors';
import { logger } from '../utils/logger';
import { consumeSlackState, createSlackState } from '../utils/oauthStateStore';

const dashboard = (query: string) => `${env.FRONTEND_URL}/dashboard?${query}`;

export function startSlack(req: Request, res: Response, next: NextFunction): void {
  if (!slackService.slackConfigured()) throw new AppError(503, 'Slack OAuth is not configured. Set SLACK_CLIENT_ID and SLACK_CLIENT_SECRET in backend/.env');
  // The random state is stored server-side (Redis, 10 min, single use) and bound to the signed-in user.
  // Storing it server-side - not in a cookie - keeps the callback working even when Slack redirects
  // to a different host than the one that holds the session cookie (e.g. an HTTPS tunnel).
  createSlackState(req.user!.id)
    .then((state) => res.redirect(slackService.buildAuthorizeUrl(state)))
    .catch(next);
}

export async function slackCallback(req: Request, res: Response): Promise<void> {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  if (error) return res.redirect(dashboard('slack=denied'));
  if (!code || !state) return res.redirect(dashboard('slack=error'));
  try {
    const userId = await consumeSlackState(state);
    if (!userId) throw new Error('Unknown, expired or already used OAuth state');
    await slackService.completeOAuth(userId, code);
    res.redirect(dashboard('slack=connected'));
  } catch (err) {
    logger.warn('Slack OAuth callback failed', { error: errorMessage(err) });
    res.redirect(dashboard('slack=error'));
  }
}

export async function slackStatus(req: Request, res: Response): Promise<void> {
  res.json(await slackService.status(req.user!.id));
}

export async function slackDisconnect(req: Request, res: Response): Promise<void> {
  await slackService.disconnect(req.user!.id);
  res.json({ ok: true });
}

export async function slackTest(req: Request, res: Response): Promise<void> {
  await slackService.sendTestMessage(req.user!.id);
  res.json({ ok: true });
}
