import { env } from '../config/env';
import { redis } from '../config/redis';

export const WINDOW_MS = 3_600_000; // hourly windows aligned to the UTC clock hour

/**
 * ONE atomic Lua script performs both checks, so concurrent workers (or several server
 * instances) can never over-spend a sender's quota and never "burn" quota on a job that must
 * wait for the minimum delay.
 *
 *   1. Min delay    : last send time for the sender is stored in Redis (`lastsend:<sender>`).
 *                     If now < last + minDelay -> return WAIT(nextAllowed). No counter is touched.
 *   2. Hourly limit : counter per sender per hour-bucket (`rl:<sender>:<bucket>`).
 *                     If the current bucket is full, the script walks forward to the first FUTURE
 *                     bucket with capacity, reserves a slot there (INCR) and returns
 *                     RESCHEDULE(timestamp, bucket). The reservation means the job does not have to
 *                     compete again when it wakes up, so every job is rescheduled at most once
 *                     (O(N) work, not O(N^2) thrashing) and original order is preserved: positions
 *                     inside the window are handed out in the order jobs hit the limit.
 *
 * A job that already holds a reservation for the current bucket (`reserved === bucket`) skips the
 * counter and only has to respect the minimum delay.
 *
 * Note: the key prefix for hour buckets is passed as an argument because the bucket number is only
 * known inside the script. This is fine on a single Redis (or Sentinel) deployment; Redis Cluster
 * would need hash tags.
 */
const LUA = `
local now      = tonumber(ARGV[1])
local limit    = tonumber(ARGV[2])
local minDelay = tonumber(ARGV[3])
local reserved = tonumber(ARGV[4])
local W        = tonumber(ARGV[5])
local prefix   = ARGV[6]

local bucket = math.floor(now / W)

local last = tonumber(redis.call('GET', KEYS[1]) or '0')
local nextAllowed = last + minDelay
if minDelay > 0 and now < nextAllowed then
  return {1, nextAllowed, bucket}
end

if reserved ~= bucket then
  local key = prefix .. bucket
  local count = tonumber(redis.call('GET', key) or '0')
  if count >= limit then
    local spacing = math.min(minDelay, math.floor(W / limit))
    local b = bucket + 1
    for _ = 1, 10000 do
      local k = prefix .. b
      local c = tonumber(redis.call('GET', k) or '0')
      if c < limit then
        c = redis.call('INCR', k)
        redis.call('PEXPIRE', k, (b + 1) * W - now + W)
        return {2, b * W + (c - 1) * spacing, b}
      end
      b = b + 1
    end
    return {3, 0, bucket}
  end
  redis.call('INCR', key)
  redis.call('PEXPIRE', key, W * 2)
end

redis.call('SET', KEYS[1], now, 'PX', math.max(minDelay * 2, 60000))
return {0, 0, bucket}
`;

interface SlotRedis {
  acquireSendSlot(
    lastSendKey: string,
    now: number,
    limit: number,
    minDelayMs: number,
    reservedBucket: number,
    windowMs: number,
    bucketPrefix: string,
  ): Promise<number[]>;
}

redis.defineCommand('acquireSendSlot', { numberOfKeys: 1, lua: LUA });
const scripted = redis as unknown as SlotRedis;

export type SlotResult =
  | { kind: 'ok'; bucket: number }
  | { kind: 'wait'; until: number }
  | { kind: 'reschedule'; at: number; bucket: number }
  | { kind: 'exhausted' };

export interface AcquireParams {
  senderId: number;
  limit: number;
  minDelayMs: number;
  reservedBucket?: number;
  now?: number;
}

export const lastSendKey = (senderId: number) => `${env.REDIS_KEY_PREFIX}:lastsend:${senderId}`;
export const bucketPrefix = (senderId: number) => `${env.REDIS_KEY_PREFIX}:rl:${senderId}:`;
export const bucketOf = (ms: number) => Math.floor(ms / WINDOW_MS);

export async function acquireSendSlot(p: AcquireParams): Promise<SlotResult> {
  const now = p.now ?? Date.now();
  const [code, value, bucket] = await scripted.acquireSendSlot(
    lastSendKey(p.senderId),
    now,
    p.limit,
    p.minDelayMs,
    p.reservedBucket ?? -1,
    WINDOW_MS,
    bucketPrefix(p.senderId),
  );
  switch (code) {
    case 0:
      return { kind: 'ok', bucket };
    case 1:
      return { kind: 'wait', until: value };
    case 2:
      return { kind: 'reschedule', at: value, bucket };
    default:
      return { kind: 'exhausted' };
  }
}
