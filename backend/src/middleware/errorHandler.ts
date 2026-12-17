import { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';

export function notFound(_req: Request, res: Response): void {
  res.status(404).json({ error: 'Route not found' });
}

/** Single place that converts every thrown error into a consistent JSON response. */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof ZodError) {
    const message = err.issues.map((i) => `${i.path.join('.') || 'request'}: ${i.message}`).join('; ');
    res.status(400).json({ error: message, code: 'VALIDATION_ERROR' });
    return;
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (max 5 MB)' : err.message;
    res.status(400).json({ error: message, code: 'UPLOAD_ERROR' });
    return;
  }
  if ((err as { code?: string })?.code === 'ER_DUP_ENTRY') {
    res.status(409).json({ error: 'Duplicate record', code: 'DUPLICATE' });
    return;
  }
  logger.error('Unhandled error', { error: err instanceof Error ? err.stack ?? err.message : String(err) });
  res.status(500).json({ error: 'Internal server error' });
}
