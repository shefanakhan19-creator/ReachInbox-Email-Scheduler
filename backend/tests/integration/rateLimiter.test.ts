import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { env } from '../../src/config/env';
import { redis } from '../../src/config/redis';
import { acquireSendSlot, bucketOf, bucketPrefix, WINDOW_MS } from '../../src/services/rateLimiter';

const up = inject('infraUp');
const T = 1_800_000_000_000 + 10 * 60_000; // a fixed instant (10 minutes into some hour)
const bucket = bucketOf(T);

describe.skipIf(!up)('atomic Redis rate limiter (Lua)', () => {
  beforeAll(async () => {
    const keys = await redis.keys(`${env.REDIS_KEY_PREFIX}:*`);
    if (keys.length) await redis.del(...keys);
  });
  afterAll(async () => {
    const keys = await redis.keys(`${env.REDIS_KEY_PREFIX}:*`);
    if (keys.length) await redis.del(...keys);
    redis.disconnect();
  });

  it('never exceeds the hourly limit under 60 simultaneous callers', async () => {
    const results = await Promise.all(Array.from({ length: 60 }, () => acquireSendSlot({ senderId: 9001, limit: 10, minDelayMs: 0, now: T })));
    expect(results.filter((r) => r.kind === 'ok')).toHaveLength(10);
    const moved = results.filter((r) => r.kind === 'reschedule');
    expect(moved).toHaveLength(50);
    // Overflow is spread over the next windows, `limit` jobs per window, nothing lost.
    const perBucket = new Map<number, number>();
    for (const r of moved) if (r.kind === 'reschedule') perBucket.set(r.bucket, (perBucket.get(r.bucket) ?? 0) + 1);
    expect([...perBucket.entries()].sort((a, b) => a[0] - b[0])).toEqual([
      [bucket + 1, 10], [bucket + 2, 10], [bucket + 3, 10], [bucket + 4, 10], [bucket + 5, 10],
    ]);
    expect(Number(await redis.get(`${bucketPrefix(9001)}${bucket}`))).toBe(10);
  });

  it('enforces the minimum delay without consuming hourly quota while waiting', async () => {
    const s = 9002;
    expect((await acquireSendSlot({ senderId: s, limit: 2, minDelayMs: 1000, now: T })).kind).toBe('ok');
    const wait = await acquireSendSlot({ senderId: s, limit: 2, minDelayMs: 1000, now: T + 100 });
    expect(wait).toEqual({ kind: 'wait', until: T + 1000 });
    expect((await acquireSendSlot({ senderId: s, limit: 2, minDelayMs: 1000, now: T + 1000 })).kind).toBe('ok'); // 2nd of 2: wait did not burn quota
    expect((await acquireSendSlot({ senderId: s, limit: 2, minDelayMs: 1000, now: T + 2000 })).kind).toBe('reschedule');
  });

  it('a rescheduled job keeps its reservation and does not consume quota twice', async () => {
    const s = 9003;
    await acquireSendSlot({ senderId: s, limit: 1, minDelayMs: 0, now: T });
    const moved = await acquireSendSlot({ senderId: s, limit: 1, minDelayMs: 0, now: T + 1 });
    if (moved.kind !== 'reschedule') throw new Error('expected reschedule');
    expect(moved.at).toBe((bucket + 1) * WINDOW_MS);
    const woke = await acquireSendSlot({ senderId: s, limit: 1, minDelayMs: 0, reservedBucket: moved.bucket, now: moved.at });
    expect(woke.kind).toBe('ok');
    expect(Number(await redis.get(`${bucketPrefix(s)}${moved.bucket}`))).toBe(1);
  });

  it('keeps original order when spreading overflow inside a window', async () => {
    const s = 9004;
    const out: number[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await acquireSendSlot({ senderId: s, limit: 3, minDelayMs: 1000, now: T + i * 1000 });
      if (r.kind === 'reschedule') out.push(r.at);
    }
    expect(out).toHaveLength(4);
    expect([...out].sort((a, b) => a - b)).toEqual(out);
    expect(out[0]).toBe((bucket + 1) * WINDOW_MS);
    expect(out[1] - out[0]).toBe(1000);
  });

  it('limits are per sender', async () => {
    await acquireSendSlot({ senderId: 9005, limit: 1, minDelayMs: 0, now: T });
    expect((await acquireSendSlot({ senderId: 9005, limit: 1, minDelayMs: 0, now: T })).kind).toBe('reschedule');
    expect((await acquireSendSlot({ senderId: 9006, limit: 1, minDelayMs: 0, now: T })).kind).toBe('ok');
  });

  it('a new hour window starts with a fresh quota', async () => {
    await acquireSendSlot({ senderId: 9007, limit: 1, minDelayMs: 0, now: T });
    expect((await acquireSendSlot({ senderId: 9007, limit: 1, minDelayMs: 0, now: T + WINDOW_MS })).kind).toBe('ok');
  });
});
