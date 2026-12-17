import { Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import * as emailModel from '../models/emailModel';
import { scheduleBatch } from '../services/schedulerService';
import { searchEmails, searchEnabled } from '../services/searchService';
import { EmailView } from '../types';
import { AppError } from '../utils/errors';
import { parseRecipients } from '../utils/recipients';

const scheduleSchema = z.object({
  senderId: z.coerce.number().int().positive(),
  subject: z
    .string()
    .trim()
    .min(1, 'is required')
    .max(500)
    .refine((s) => !/[\r\n]/.test(s), 'must be a single line'),
  body: z.string().min(1, 'is required').max(100_000),
  startAt: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), 'must be a valid ISO date-time')
    .transform((v) => new Date(v)),
  delaySeconds: z.coerce.number().min(0).max(3600),
  hourlyLimit: z.coerce.number().int().min(1).max(100_000),
  recipients: z.string().max(1_000_000).optional().default(''),
  idempotencyKey: z.string().trim().min(8).max(64).optional(),
});

/** POST /api/emails/schedule  (multipart/form-data; `file` = CSV/TXT, optional `recipients` text) */
export async function schedule(req: Request, res: Response): Promise<void> {
  const input = scheduleSchema.parse(req.body);
  const headerKey = req.header('Idempotency-Key')?.trim();

  const fileText = req.file ? req.file.buffer.toString('utf8') : '';
  const parsed = parseRecipients(`${fileText}\n${input.recipients}`);
  if (parsed.valid.length === 0) throw new AppError(400, 'No valid recipient email addresses found. Upload a CSV/TXT file or type addresses.');
  if (parsed.valid.length > env.MAX_RECIPIENTS_PER_BATCH) {
    throw new AppError(400, `Too many recipients (${parsed.valid.length}). The limit is ${env.MAX_RECIPIENTS_PER_BATCH} per batch.`);
  }

  const result = await scheduleBatch({
    userId: req.user!.id,
    senderId: input.senderId,
    subject: input.subject,
    body: input.body,
    startAt: input.startAt,
    delayMs: Math.round(input.delaySeconds * 1000),
    hourlyLimit: input.hourlyLimit,
    recipients: parsed.valid,
    idempotencyKey: headerKey || input.idempotencyKey || null,
  });

  res.status(result.duplicate ? 200 : 201).json({
    ...result,
    invalidCount: parsed.invalidCount,
    duplicateCount: parsed.duplicates,
  });
}

const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const listHandler = (view: EmailView) => async (req: Request, res: Response): Promise<void> => {
  const { page, pageSize } = listSchema.parse(req.query);
  const { items, total } = await emailModel.listForUser(req.user!.id, view, page, pageSize);
  res.json({ items, total, page, pageSize });
};

export async function summary(req: Request, res: Response): Promise<void> {
  const s = await emailModel.summaryForUser(req.user!.id);
  res.json({ scheduled: s.scheduled + s.sending, sent: s.sent, failed: s.failed, unknown: s.unknown, total: s.sent + s.failed + s.unknown });
}

const searchSchema = listSchema.extend({
  q: z.string().trim().min(1, 'is required').max(200),
  view: z.enum(['scheduled', 'sent']).default('scheduled'),
});

/** GET /api/search?q=...&view=scheduled|sent  (Elasticsearch, always scoped to the signed-in user) */
export async function search(req: Request, res: Response): Promise<void> {
  const { q, view, page, pageSize } = searchSchema.parse(req.query);
  if (!searchEnabled) throw new AppError(503, 'Search is disabled on this server');
  try {
    res.json(await searchEmails(req.user!.id, view, q, page, pageSize));
  } catch {
    throw new AppError(503, 'Search is temporarily unavailable (Elasticsearch is not reachable)');
  }
}
