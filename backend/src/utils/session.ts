import crypto from 'crypto';
import { CookieOptions, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';

export const SESSION_COOKIE = 'session';
const SESSION_TTL_SECONDS = 7 * 24 * 3600;

const baseCookie = (): CookieOptions => ({
  httpOnly: true, // not readable from JavaScript (XSS cannot steal it)
  sameSite: 'lax', // not sent on cross-site POSTs (CSRF protection)
  secure: env.NODE_ENV === 'production',
  path: '/',
});

export function signSession(userId: number): string {
  return jwt.sign({ sub: String(userId) }, env.SESSION_SECRET, { algorithm: 'HS256', expiresIn: SESSION_TTL_SECONDS });
}

export function verifySession(token: string): number | null {
  try {
    const payload = jwt.verify(token, env.SESSION_SECRET, { algorithms: ['HS256'] });
    const id = Number(typeof payload === 'object' ? payload.sub : NaN);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: Response, userId: number): void {
  res.cookie(SESSION_COOKIE, signSession(userId), { ...baseCookie(), maxAge: SESSION_TTL_SECONDS * 1000 });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, baseCookie());
}

// ---------- OAuth `state` (CSRF protection for the OAuth redirect flow) ----------

const STATE_TTL_SECONDS = 600;
const stateCookieName = (provider: string) => `oauth_state_${provider}`;

/** Create a random state, remember it in a short-lived signed httpOnly cookie and return it. */
export function createOAuthState(res: Response, provider: 'google' | 'slack', extra: Record<string, unknown> = {}): string {
  const state = crypto.randomBytes(24).toString('hex');
  const token = jwt.sign({ state, ...extra }, env.SESSION_SECRET, { algorithm: 'HS256', expiresIn: STATE_TTL_SECONDS });
  res.cookie(stateCookieName(provider), token, { ...baseCookie(), maxAge: STATE_TTL_SECONDS * 1000 });
  return state;
}

/** Validate the `state` query param against the cookie (constant-time) and consume the cookie. */
export function consumeOAuthState(req: Request, res: Response, provider: 'google' | 'slack', received: string): Record<string, unknown> {
  const name = stateCookieName(provider);
  const token = req.cookies?.[name] as string | undefined;
  res.clearCookie(name, baseCookie());
  if (!token) throw new Error('Missing OAuth state cookie');
  const payload = jwt.verify(token, env.SESSION_SECRET, { algorithms: ['HS256'] }) as Record<string, unknown>;
  const expected = Buffer.from(String(payload.state));
  const actual = Buffer.from(received);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) throw new Error('OAuth state mismatch');
  return payload;
}
