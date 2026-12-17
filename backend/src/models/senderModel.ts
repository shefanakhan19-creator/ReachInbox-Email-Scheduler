import { exec, rows } from '../config/db';
import { SenderDTO, SenderRow } from '../types';

export const toSenderDTO = (s: SenderRow): SenderDTO => ({
  id: s.id,
  name: s.name,
  fromEmail: s.from_email,
  smtpHost: s.smtp_host,
  smtpPort: s.smtp_port,
  smtpSecure: !!s.smtp_secure,
  isEthereal: !!s.is_ethereal,
});

export async function create(p: {
  userId: number;
  name: string;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string | null;
  smtpPassEnc: string | null;
  isEthereal: boolean;
}): Promise<SenderRow> {
  const res = await exec(
    `INSERT INTO senders (user_id, name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, is_ethereal)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.userId, p.name, p.fromEmail, p.smtpHost, p.smtpPort, p.smtpSecure ? 1 : 0, p.smtpUser, p.smtpPassEnc, p.isEthereal ? 1 : 0],
  );
  const r = await rows<SenderRow>('SELECT * FROM senders WHERE id = ?', [res.insertId]);
  return r[0];
}

export async function listByUser(userId: number): Promise<SenderRow[]> {
  return rows<SenderRow>('SELECT * FROM senders WHERE user_id = ? ORDER BY created_at DESC, id DESC', [userId]);
}

/** Always scoped by user_id so one user can never touch another user's sender. */
export async function findForUser(id: number, userId: number): Promise<SenderRow | null> {
  const r = await rows<SenderRow>('SELECT * FROM senders WHERE id = ? AND user_id = ?', [id, userId]);
  return r[0] ?? null;
}

export async function countPendingEmails(senderId: number): Promise<number> {
  const r = await rows<{ c: number }>(
    "SELECT COUNT(*) AS c FROM emails WHERE sender_id = ? AND status IN ('scheduled','sending')",
    [senderId],
  );
  return Number(r[0].c);
}

export async function countBatches(senderId: number): Promise<number> {
  const r = await rows<{ c: number }>('SELECT COUNT(*) AS c FROM batches WHERE sender_id = ?', [senderId]);
  return Number(r[0].c);
}

export async function removeForUser(id: number, userId: number): Promise<boolean> {
  const res = await exec('DELETE FROM senders WHERE id = ? AND user_id = ?', [id, userId]);
  return res.affectedRows > 0;
}
