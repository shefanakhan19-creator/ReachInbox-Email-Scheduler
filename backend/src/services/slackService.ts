import * as slackModel from '../models/slackModel';
import * as alertModel from '../models/alertModel';
import { env } from '../config/env';
import { redis } from '../config/redis';
import { decrypt, encrypt } from '../utils/crypto';
import { AppError, errorMessage } from '../utils/errors';
import { logger } from '../utils/logger';
import { WINDOW_MS } from './rateLimiter';

export const slackConfigured = () => !!(env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET);

export function buildAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: env.SLACK_CLIENT_ID,
    scope: 'incoming-webhook',
    redirect_uri: env.SLACK_REDIRECT_URI,
    state,
  });
  return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
}

/** Only Slack's own webhook host is accepted (prevents using the feature as an SSRF proxy). */
function isAllowedWebhook(url: string): boolean {
  if (url.startsWith('https://hooks.slack.com/')) return true;
  return env.NODE_ENV === 'test' && url.startsWith('http://127.0.0.1');
}

interface SlackAccessResponse {
  ok: boolean;
  error?: string;
  team?: { id?: string; name?: string };
  incoming_webhook?: { url: string; channel?: string; channel_id?: string };
}

/** Exchange the OAuth `code` for an incoming webhook and store it encrypted for this user. */
export async function completeOAuth(userId: number, code: string): Promise<void> {
  const res = await fetch('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      client_secret: env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: env.SLACK_REDIRECT_URI,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json()) as SlackAccessResponse;
  if (!data.ok || !data.incoming_webhook?.url) throw new Error(`Slack OAuth failed: ${data.error ?? 'no incoming webhook returned'}`);
  if (!isAllowedWebhook(data.incoming_webhook.url)) throw new Error('Slack returned an unexpected webhook host');

  await slackModel.upsert({
    userId,
    teamId: data.team?.id ?? null,
    teamName: data.team?.name ?? null,
    channel: data.incoming_webhook.channel ?? null,
    channelId: data.incoming_webhook.channel_id ?? null,
    webhookUrlEnc: encrypt(data.incoming_webhook.url),
  });
}

export async function status(userId: number) {
  const conn = await slackModel.findByUser(userId);
  return {
    configured: slackConfigured(),
    connected: !!conn,
    teamName: conn?.team_name ?? null,
    channel: conn?.channel ?? null,
    connectedAt: conn ? conn.created_at.toISOString() : null,
  };
}

export const disconnect = (userId: number) => slackModel.removeByUser(userId);

/** POST a message to the user's webhook. Throws on failure; removes dead (revoked) webhooks. */
async function postToWebhook(userId: number, webhookUrl: string, text: string): Promise<void> {
  if (!isAllowedWebhook(webhookUrl)) throw new Error('Refusing to post to a non-Slack webhook host');
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 404 || res.status === 410) {
    await slackModel.removeByUser(userId);
    throw new Error('Slack webhook was revoked; connection removed. Please reconnect Slack.');
  }
  if (!res.ok) throw new Error(`Slack responded with HTTP ${res.status}`);
}

export async function sendTestMessage(userId: number): Promise<void> {
  const conn = await slackModel.findByUser(userId);
  if (!conn) throw new AppError(409, 'Slack is not connected');
  try {
    await postToWebhook(userId, decrypt(conn.webhook_url_enc), ':white_check_mark: ReachInbox Scheduler is connected to this channel.');
  } catch (err) {
    throw new AppError(502, errorMessage(err));
  }
}

/**
 * Notify the sender's owner that the hourly limit was reached. Safe to call for every deferred job:
 *  1. Redis SET NX gives a cheap, atomic "first caller wins" per sender+window.
 *  2. A MySQL unique row makes the de-duplication durable (survives Redis loss / restarts).
 *  3. If Slack is not connected, or the send fails, the claim is released so a later
 *     overflow in the same window can retry (e.g. the user connects Slack mid-window).
 * Never throws: the scheduler must keep working whatever happens to Slack.
 */
export async function notifyHourlyLimit(p: {
  senderId: number;
  userId: number;
  senderLabel: string;
  limit: number;
  windowStartMs: number;
  nextSendAtMs: number;
}): Promise<void> {
  const redisKey = `${env.REDIS_KEY_PREFIX}:alert:${p.senderId}:${p.windowStartMs}`;
  let claimedRedis = false;
  let claimedDb = false;
  const windowStart = new Date(p.windowStartMs);
  try {
    claimedRedis = (await redis.set(redisKey, '1', 'PX', WINDOW_MS * 2, 'NX')) === 'OK';
    if (!claimedRedis) return;

    const conn = await slackModel.findByUser(p.userId);
    if (!conn) {
      await redis.del(redisKey);
      return;
    }

    claimedDb = await alertModel.tryInsert(p.senderId, windowStart);
    if (!claimedDb) return;

    const when = new Date(p.nextSendAtMs).toISOString().replace('T', ' ').slice(0, 16);
    await postToWebhook(
      p.userId,
      decrypt(conn.webhook_url_enc),
      `:warning: *Hourly email limit reached* for sender \`${p.senderLabel}\` (limit: ${p.limit}/hour). ` +
        `Remaining emails were automatically rescheduled; sending resumes around ${when} UTC.`,
    );
    logger.info('Slack hourly-limit notification sent', { senderId: p.senderId });
  } catch (err) {
    logger.warn('Slack notification failed', { senderId: p.senderId, error: errorMessage(err) });
    if (claimedDb) await alertModel.remove(p.senderId, windowStart).catch(() => undefined);
    if (claimedRedis) await redis.del(redisKey).catch(() => undefined);
  }
}
