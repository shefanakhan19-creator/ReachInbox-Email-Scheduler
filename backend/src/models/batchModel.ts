import { PoolConnection } from 'mysql2/promise';
import { exec, rows } from '../config/db';

export interface BatchRow {
  id: number;
  user_id: number;
  sender_id: number;
  subject: string;
  total_count: number;
  start_at: Date;
}

export async function insert(
  conn: PoolConnection,
  p: {
    userId: number;
    senderId: number;
    subject: string;
    body: string;
    startAt: Date;
    delayMs: number;
    hourlyLimit: number;
    totalCount: number;
    idempotencyKey: string | null;
  },
): Promise<number> {
  const res = await exec(
    `INSERT INTO batches (user_id, sender_id, subject, body, start_at, delay_ms, hourly_limit, total_count, idempotency_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.userId, p.senderId, p.subject, p.body, p.startAt, p.delayMs, p.hourlyLimit, p.totalCount, p.idempotencyKey],
    conn,
  );
  return res.insertId;
}

export async function findByIdempotencyKey(userId: number, key: string): Promise<BatchRow | null> {
  const r = await rows<BatchRow>(
    'SELECT id, user_id, sender_id, subject, total_count, start_at FROM batches WHERE user_id = ? AND idempotency_key = ?',
    [userId, key],
  );
  return r[0] ?? null;
}
