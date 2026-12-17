import { exec, rows } from '../config/db';

export interface SlackConnectionRow {
  id: number;
  user_id: number;
  team_id: string | null;
  team_name: string | null;
  channel: string | null;
  channel_id: string | null;
  webhook_url_enc: string;
  created_at: Date;
}

export async function upsert(p: {
  userId: number;
  teamId: string | null;
  teamName: string | null;
  channel: string | null;
  channelId: string | null;
  webhookUrlEnc: string;
}): Promise<void> {
  await exec(
    `INSERT INTO slack_connections (user_id, team_id, team_name, channel, channel_id, webhook_url_enc)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE team_id = VALUES(team_id), team_name = VALUES(team_name), channel = VALUES(channel),
                             channel_id = VALUES(channel_id), webhook_url_enc = VALUES(webhook_url_enc)`,
    [p.userId, p.teamId, p.teamName, p.channel, p.channelId, p.webhookUrlEnc],
  );
}

export async function findByUser(userId: number): Promise<SlackConnectionRow | null> {
  const r = await rows<SlackConnectionRow>('SELECT * FROM slack_connections WHERE user_id = ?', [userId]);
  return r[0] ?? null;
}

export async function removeByUser(userId: number): Promise<boolean> {
  const res = await exec('DELETE FROM slack_connections WHERE user_id = ?', [userId]);
  return res.affectedRows > 0;
}
