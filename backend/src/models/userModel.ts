import { exec, rows } from '../config/db';
import { AuthUser } from '../types';

interface UserRow {
  id: number;
  google_id: string;
  email: string;
  name: string;
  picture: string | null;
}

const toUser = (r: UserRow): AuthUser => ({
  id: r.id,
  googleId: r.google_id,
  email: r.email,
  name: r.name,
  picture: r.picture,
});

export async function findById(id: number): Promise<AuthUser | null> {
  const r = await rows<UserRow>('SELECT id, google_id, email, name, picture FROM users WHERE id = ?', [id]);
  return r[0] ? toUser(r[0]) : null;
}

export async function upsertGoogleUser(p: {
  googleId: string;
  email: string;
  name: string;
  picture: string | null;
}): Promise<AuthUser> {
  await exec(
    `INSERT INTO users (google_id, email, name, picture) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE email = VALUES(email), name = VALUES(name), picture = VALUES(picture)`,
    [p.googleId, p.email, p.name, p.picture],
  );
  const r = await rows<UserRow>('SELECT id, google_id, email, name, picture FROM users WHERE google_id = ?', [p.googleId]);
  return toUser(r[0]);
}
