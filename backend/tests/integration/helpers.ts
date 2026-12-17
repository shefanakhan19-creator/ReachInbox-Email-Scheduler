import http from 'http';
import { AddressInfo } from 'net';
import { SMTPServer } from 'smtp-server';
import { env } from '../../src/config/env';
import { exec, pool } from '../../src/config/db';
import { redis } from '../../src/config/redis';
import { runMigrations } from '../../src/db/migrate';
import { emailQueue } from '../../src/queues/emailQueue';
import { WINDOW_MS } from '../../src/services/rateLimiter';
import { closeAllTransports } from '../../src/services/senderService';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function resetState(): Promise<void> {
  await runMigrations();
  await emailQueue.obliterate({ force: true }).catch(() => undefined);
  const keys = await redis.keys(`${env.REDIS_KEY_PREFIX}:*`);
  if (keys.length) await redis.del(...keys);
  for (const t of ['emails', 'rate_limit_alerts', 'batches', 'slack_connections', 'senders', 'users']) await exec(`DELETE FROM ${t}`);
}

export async function shutdownInfra(): Promise<void> {
  await emailQueue.close();
  closeAllTransports();
  await pool.end();
  redis.disconnect();
}

export async function waitFor(check: () => Promise<boolean>, timeoutMs = 30_000, stepMs = 100): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor timed out after ${timeoutMs}ms`);
    await sleep(stepMs);
  }
}

/** Avoid flaky assertions when the test would straddle an hourly-window boundary. */
export async function ensureSafeWindow(neededMs: number): Promise<void> {
  const remaining = WINDOW_MS - (Date.now() % WINDOW_MS);
  if (remaining < neededMs) await sleep(remaining + 100);
}

export interface SinkMessage {
  to: string;
  subject: string;
  messageId: string;
  at: number;
}

/** Local SMTP server that records every accepted message. `rejectRecipients` simulates a 550. */
export async function startSmtpSink(rejectRecipients: string[] = []) {
  const messages: SinkMessage[] = [];
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS', 'AUTH'],
    logger: false,
    onRcptTo(address, _session, cb) {
      if (rejectRecipients.includes(address.address)) {
        return cb(Object.assign(new Error('550 5.1.1 Mailbox unavailable'), { responseCode: 550 }));
      }
      cb();
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        messages.push({
          to: session.envelope.rcptTo[0].address,
          subject: /^Subject: (.*)$/im.exec(raw)?.[1]?.trim() ?? '',
          messageId: /^Message-ID: (.*)$/im.exec(raw)?.[1]?.trim() ?? '',
          at: Date.now(),
        });
        cb();
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.server.address() as AddressInfo).port;
  return {
    port,
    messages,
    to: (prefix: string) => messages.filter((m) => m.to.startsWith(prefix)),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Local HTTP endpoint that plays the role of a Slack incoming webhook. */
export async function startFakeSlack() {
  const posts: { text: string }[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      posts.push(JSON.parse(body));
      res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}/hook`, posts, close: () => new Promise<void>((r) => server.close(() => r())) };
}
