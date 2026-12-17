import { PoolConnection } from 'mysql2/promise';
import { exec, rows } from '../config/db';
import { EmailDTO, EmailStatus, EmailView, SendableEmail } from '../types';

const VIEW_STATUSES: Record<EmailView, EmailStatus[]> = {
  scheduled: ['scheduled', 'sending'],
  sent: ['sent', 'failed', 'unknown'],
};
export const statusesForView = (view: EmailView): EmailStatus[] => VIEW_STATUSES[view];

interface ListRow {
  id: number;
  recipient: string;
  subject: string;
  status: EmailStatus;
  scheduled_at: Date;
  processed_at: Date | null;
  error: string | null;
  preview_url: string | null;
  from_email: string;
}

const toDTO = (r: ListRow): EmailDTO => ({
  id: r.id,
  recipient: r.recipient,
  subject: r.subject,
  status: r.status,
  scheduledAt: r.scheduled_at.toISOString(),
  sentAt: r.processed_at ? r.processed_at.toISOString() : null,
  error: r.error,
  previewUrl: r.preview_url,
  senderEmail: r.from_email,
});

export interface NewEmailRow {
  batchId: number;
  userId: number;
  senderId: number;
  seq: number;
  recipient: string;
  subject: string;
  scheduledAt: Date;
}

/** Multi-row insert. The UNIQUE(batch_id, recipient) key rejects duplicates at the database level. */
export async function bulkInsert(conn: PoolConnection, items: NewEmailRow[]): Promise<void> {
  if (items.length === 0) return;
  const values = items.map((i) => [i.batchId, i.userId, i.senderId, i.seq, i.recipient, i.subject, i.scheduledAt]);
  await exec(
    'INSERT INTO emails (batch_id, user_id, sender_id, seq, recipient, subject, scheduled_at) VALUES ?',
    [values],
    conn,
  );
}

export async function listByBatch(batchId: number): Promise<{ id: number; scheduled_at: Date }[]> {
  return rows('SELECT id, scheduled_at FROM emails WHERE batch_id = ? ORDER BY seq ASC', [batchId]);
}

export async function findForSending(id: number): Promise<SendableEmail | null> {
  const r = await rows<SendableEmail>(
    `SELECT e.id, e.batch_id, e.user_id, e.sender_id, e.recipient, e.subject, e.status, e.scheduled_at, e.sending_at, e.attempts,
            b.body, b.delay_ms, b.hourly_limit,
            s.name AS sender_name, s.from_email, s.smtp_host, s.smtp_port, s.smtp_secure, s.smtp_user, s.smtp_pass_enc
       FROM emails e
       JOIN batches b ON b.id = e.batch_id
       JOIN senders s ON s.id = e.sender_id
      WHERE e.id = ?`,
    [id],
  );
  return r[0] ?? null;
}

/**
 * Atomic claim: only ONE worker can flip scheduled -> sending. This is the last line of defence
 * against duplicate sends (duplicate jobs, stalled-job replays, double reconciliation...).
 */
export async function claim(id: number, at: Date): Promise<boolean> {
  const res = await exec(
    "UPDATE emails SET status = 'sending', sending_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'scheduled'",
    [at, id],
  );
  return res.affectedRows === 1;
}

export async function markSent(id: number, at: Date, messageId: string, previewUrl: string | null): Promise<boolean> {
  const res = await exec(
    "UPDATE emails SET status = 'sent', processed_at = ?, message_id = ?, preview_url = ?, error = NULL WHERE id = ? AND status = 'sending'",
    [at, messageId, previewUrl, id],
  );
  return res.affectedRows === 1;
}

export async function markFinished(id: number, status: 'failed' | 'unknown', at: Date, error: string): Promise<void> {
  await exec(
    "UPDATE emails SET status = ?, processed_at = ?, error = ? WHERE id = ? AND status IN ('sending','scheduled')",
    [status, at, error.slice(0, 1000), id],
  );
}

/** Put a claimed email back to "scheduled" for a retry at `retryAt`. */
export async function requeue(id: number, retryAt: Date, error: string): Promise<void> {
  await exec(
    "UPDATE emails SET status = 'scheduled', sending_at = NULL, scheduled_at = ?, error = ? WHERE id = ? AND status = 'sending'",
    [retryAt, error.slice(0, 1000), id],
  );
}

export async function reschedule(id: number, at: Date): Promise<void> {
  await exec("UPDATE emails SET scheduled_at = ? WHERE id = ? AND status = 'scheduled'", [at, id]);
}

export async function listForUser(userId: number, view: EmailView, page: number, pageSize: number) {
  const statuses = statusesForView(view);
  const order = view === 'scheduled' ? 'e.scheduled_at ASC, e.id ASC' : 'e.processed_at DESC, e.id DESC';
  const items = await rows<ListRow>(
    `SELECT e.id, e.recipient, e.subject, e.status, e.scheduled_at, e.processed_at, e.error, e.preview_url, s.from_email
       FROM emails e JOIN senders s ON s.id = e.sender_id
      WHERE e.user_id = ? AND e.status IN (?)
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
    [userId, statuses, pageSize, (page - 1) * pageSize],
  );
  const total = await rows<{ c: number }>('SELECT COUNT(*) AS c FROM emails WHERE user_id = ? AND status IN (?)', [userId, statuses]);
  return { items: items.map(toDTO), total: Number(total[0].c) };
}

export async function summaryForUser(userId: number): Promise<Record<EmailStatus, number>> {
  const r = await rows<{ status: EmailStatus; c: number }>(
    'SELECT status, COUNT(*) AS c FROM emails WHERE user_id = ? GROUP BY status',
    [userId],
  );
  const out: Record<EmailStatus, number> = { scheduled: 0, sending: 0, sent: 0, failed: 0, unknown: 0 };
  for (const row of r) out[row.status] = Number(row.c);
  return out;
}

export async function findScheduledForRecovery(): Promise<{ id: number; scheduled_at: Date }[]> {
  return rows("SELECT id, scheduled_at FROM emails WHERE status = 'scheduled' ORDER BY scheduled_at ASC, id ASC");
}

export async function findStaleSending(olderThan: Date): Promise<number[]> {
  const r = await rows<{ id: number }>("SELECT id FROM emails WHERE status = 'sending' AND sending_at < ?", [olderThan]);
  return r.map((x) => x.id);
}

export interface IndexRow extends ListRow {
  user_id: number;
  body: string;
}

export async function findForIndex(ids: number[]): Promise<IndexRow[]> {
  if (ids.length === 0) return [];
  return rows<IndexRow>(
    `SELECT e.id, e.user_id, e.recipient, e.subject, e.status, e.scheduled_at, e.processed_at, e.error, e.preview_url,
            s.from_email, b.body
       FROM emails e JOIN senders s ON s.id = e.sender_id JOIN batches b ON b.id = e.batch_id
      WHERE e.id IN (?)`,
    [ids],
  );
}

export async function idsAfter(afterId: number, limit: number): Promise<number[]> {
  const r = await rows<{ id: number }>('SELECT id FROM emails WHERE id > ? ORDER BY id ASC LIMIT ?', [afterId, limit]);
  return r.map((x) => x.id);
}

export async function countAll(): Promise<number> {
  const r = await rows<{ c: number }>('SELECT COUNT(*) AS c FROM emails');
  return Number(r[0].c);
}

export { toDTO };
