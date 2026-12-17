import crypto from 'crypto';
import { env } from '../config/env';
import { redis } from '../config/redis';

const key = (state: string) => `${env.REDIS_KEY_PREFIX}:oauth:slack:${state}`;
const TTL_SECONDS = 600;

/** Create an unguessable, single-use OAuth state bound to a user id. */
export async function createSlackState(userId: number): Promise<string> {
  const state = crypto.randomBytes(24).toString('hex');
  await redis.set(key(state), String(userId), 'EX', TTL_SECONDS);
  return state;
}

/** Atomically read and delete the state (GETDEL) so a callback can never be replayed. */
export async function consumeSlackState(state: string): Promise<number | null> {
  if (!/^[0-9a-f]{48}$/.test(state)) return null;
  const value = await redis.getdel(key(state));
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}
