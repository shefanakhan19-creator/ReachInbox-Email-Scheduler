import { exec } from '../config/db';

/** Returns true only for the first caller for this (sender, window) - the unique key de-duplicates. */
export async function tryInsert(senderId: number, windowStart: Date): Promise<boolean> {
  const res = await exec('INSERT IGNORE INTO rate_limit_alerts (sender_id, window_start) VALUES (?, ?)', [senderId, windowStart]);
  return res.affectedRows === 1;
}

export async function remove(senderId: number, windowStart: Date): Promise<void> {
  await exec('DELETE FROM rate_limit_alerts WHERE sender_id = ? AND window_start = ?', [senderId, windowStart]);
}
