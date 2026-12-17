import nodemailer, { Transporter } from 'nodemailer';
import * as senderModel from '../models/senderModel';
import { SenderRow } from '../types';
import { decrypt, encrypt } from '../utils/crypto';

interface SmtpConfig {
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  smtp_user: string | null;
  smtp_pass_enc: string | null;
}

// One pooled SMTP transport per sender; rebuilt automatically when the stored settings change.
const transports = new Map<number, { signature: string; transport: Transporter }>();

export function getTransport(senderId: number, cfg: SmtpConfig): Transporter {
  const signature = [cfg.smtp_host, cfg.smtp_port, cfg.smtp_secure, cfg.smtp_user, cfg.smtp_pass_enc].join('|');
  const cached = transports.get(senderId);
  if (cached && cached.signature === signature) return cached.transport;
  cached?.transport.close();

  const transport = nodemailer.createTransport({
    host: cfg.smtp_host,
    port: cfg.smtp_port,
    secure: !!cfg.smtp_secure,
    auth: cfg.smtp_user ? { user: cfg.smtp_user, pass: cfg.smtp_pass_enc ? decrypt(cfg.smtp_pass_enc) : '' } : undefined,
    pool: true,
    maxConnections: 2,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  transports.set(senderId, { signature, transport });
  return transport;
}

export function closeAllTransports(): void {
  for (const { transport } of transports.values()) transport.close();
  transports.clear();
}

export interface CustomSenderInput {
  name: string;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string | null;
  smtpPass?: string | null;
}

export function createCustomSender(userId: number, input: CustomSenderInput): Promise<SenderRow> {
  return senderModel.create({
    userId,
    name: input.name,
    fromEmail: input.fromEmail,
    smtpHost: input.smtpHost,
    smtpPort: input.smtpPort,
    smtpSecure: input.smtpSecure,
    smtpUser: input.smtpUser || null,
    smtpPassEnc: input.smtpPass ? encrypt(input.smtpPass) : null,
    isEthereal: /(^|\.)ethereal\.email$/i.test(input.smtpHost),
  });
}

/** Ask ethereal.email for a brand-new disposable inbox (needs outbound internet access). */
export async function createEtherealSender(userId: number): Promise<SenderRow> {
  const account = await nodemailer.createTestAccount();
  return senderModel.create({
    userId,
    name: `Ethereal ${account.user.split('@')[0]}`,
    fromEmail: account.user,
    smtpHost: account.smtp.host,
    smtpPort: account.smtp.port,
    smtpSecure: account.smtp.secure,
    smtpUser: account.user,
    smtpPassEnc: encrypt(account.pass),
    isEthereal: true,
  });
}
