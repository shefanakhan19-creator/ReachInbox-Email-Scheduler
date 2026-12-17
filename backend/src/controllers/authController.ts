import { Request, Response } from 'express';
import { env } from '../config/env';
import * as userModel from '../models/userModel';
import { AppError, errorMessage } from '../utils/errors';
import { logger } from '../utils/logger';
import { clearSessionCookie, consumeOAuthState, createOAuthState, setSessionCookie } from '../utils/session';

const loginRedirect = (res: Response, error: string) => res.redirect(`${env.FRONTEND_URL}/login?error=${encodeURIComponent(error)}`);

export const googleConfigured = () => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export function startGoogle(_req: Request, res: Response): void {
  if (!googleConfigured()) throw new AppError(503, 'Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in backend/.env');
  const state = createOAuthState(res, 'google');
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

interface GoogleProfile {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export async function googleCallback(req: Request, res: Response): Promise<void> {
  const { code, state, error } = req.query as Record<string, string | undefined>;
  if (error) return loginRedirect(res, error === 'access_denied' ? 'Google sign-in was cancelled' : 'Google sign-in failed');
  if (!code || !state) return loginRedirect(res, 'Invalid Google callback');

  try {
    consumeOAuthState(req, res, 'google', state); // rejects forged / replayed callbacks

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const tokens = (await tokenRes.json()) as { access_token?: string; error?: string; error_description?: string };
    if (!tokenRes.ok || !tokens.access_token) throw new Error(`Google token exchange failed: ${tokens.error_description ?? tokens.error ?? tokenRes.status}`);

    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!profileRes.ok) throw new Error(`Google userinfo failed: HTTP ${profileRes.status}`);
    const profile = (await profileRes.json()) as GoogleProfile;
    if (!profile.sub || !profile.email) throw new Error('Google profile is missing sub/email');
    if (profile.email_verified === false) return loginRedirect(res, 'Your Google email address is not verified');

    const user = await userModel.upsertGoogleUser({
      googleId: profile.sub,
      email: profile.email,
      name: profile.name || profile.email,
      picture: profile.picture ?? null,
    });
    setSessionCookie(res, user.id);
    res.redirect(`${env.FRONTEND_URL}/dashboard`);
  } catch (err) {
    logger.warn('Google OAuth callback failed', { error: errorMessage(err) });
    loginRedirect(res, 'Google sign-in failed. Please try again.');
  }
}

export function logout(_req: Request, res: Response): void {
  clearSessionCookie(res);
  res.json({ ok: true });
}

export function me(req: Request, res: Response): void {
  const { id, email, name, picture } = req.user!;
  res.json({ id, email, name, picture });
}
