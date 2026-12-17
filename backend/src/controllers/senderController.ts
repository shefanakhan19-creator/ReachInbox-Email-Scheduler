import { Request, Response } from 'express';
import { z } from 'zod';
import * as senderModel from '../models/senderModel';
import * as senderService from '../services/senderService';
import { AppError, errorMessage } from '../utils/errors';
import { isValidEmail } from '../utils/recipients';

const HOST_RE = /^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const customSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    fromEmail: z.string().trim().toLowerCase().refine(isValidEmail, 'must be a valid email address'),
    smtpHost: z.string().trim().regex(HOST_RE, 'must be a valid host name'),
    smtpPort: z.coerce.number().int().min(1).max(65535),
    smtpSecure: z.boolean().default(false),
    smtpUser: z.string().trim().max(255).optional().nullable(),
    smtpPass: z.string().max(500).optional().nullable(),
  })
  .refine((v) => !v.smtpUser || !!v.smtpPass, { message: 'smtpPass is required when smtpUser is set', path: ['smtpPass'] });

export async function list(req: Request, res: Response): Promise<void> {
  const senders = await senderModel.listByUser(req.user!.id);
  res.json(senders.map(senderModel.toSenderDTO));
}

export async function createCustom(req: Request, res: Response): Promise<void> {
  const input = customSchema.parse(req.body);
  try {
    const sender = await senderService.createCustomSender(req.user!.id, input);
    res.status(201).json(senderModel.toSenderDTO(sender));
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new AppError(409, 'A sender with this email already exists');
    throw err;
  }
}

export async function createEthereal(req: Request, res: Response): Promise<void> {
  try {
    const sender = await senderService.createEtherealSender(req.user!.id);
    res.status(201).json(senderModel.toSenderDTO(sender));
  } catch (err) {
    throw new AppError(502, `Could not create an Ethereal account (is the server online?): ${errorMessage(err)}`);
  }
}

export async function remove(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'Invalid sender id');
  const sender = await senderModel.findForUser(id, req.user!.id);
  if (!sender) throw new AppError(404, 'Sender not found');
  if ((await senderModel.countPendingEmails(id)) > 0) throw new AppError(409, 'This sender still has scheduled emails');
  if ((await senderModel.countBatches(id)) > 0) throw new AppError(409, 'This sender is used by past batches and cannot be deleted');
  await senderModel.removeForUser(id, req.user!.id);
  res.json({ ok: true });
}
