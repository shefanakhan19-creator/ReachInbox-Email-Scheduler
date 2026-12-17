import { NextFunction, Request, RequestHandler, Response } from 'express';
import { env } from '../config/env';
import * as userModel from '../models/userModel';
import { AuthUser } from '../types';
import { AppError } from '../utils/errors';
import { SESSION_COOKIE, verifySession } from '../utils/session';

async function loadUser(req: Request): Promise<AuthUser | null> {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (!token) return null;
  const userId = verifySession(token);
  return userId ? userModel.findById(userId) : null;
}

/** API guard: responds 401 JSON when the session is missing/invalid. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  try {
    const user = await loadUser(req);
    if (!user) return next(new AppError(401, 'Authentication required', 'UNAUTHENTICATED'));
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

/** Browser-navigation guard (OAuth start/callback, Bull Board): redirects to the login page instead. */
export const requireAuthPage: RequestHandler = async (req, res, next) => {
  try {
    const user = await loadUser(req);
    if (!user) return res.redirect(`${env.FRONTEND_URL}/login`);
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

export function isAdmin(user: AuthUser): boolean {
  if (env.ADMIN_EMAILS.length > 0) return env.ADMIN_EMAILS.includes(user.email.toLowerCase());
  return env.NODE_ENV !== 'production';
}

export const requireAdmin = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.user || !isAdmin(req.user)) return next(new AppError(403, 'Admin access required', 'FORBIDDEN'));
  next();
};
