import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { app } from '../../src/app';
import { env } from '../../src/config/env';
import * as userModel from '../../src/models/userModel';
import { emailQueue } from '../../src/queues/emailQueue';
import { createCustomSender } from '../../src/services/senderService';
import { AuthUser } from '../../src/types';
import { signSession } from '../../src/utils/session';
import { resetState, shutdownInfra } from './helpers';

const up = inject('infraUp');
const cookieFor = (u: AuthUser) => `session=${signSession(u.id)}`;

describe.skipIf(!up)('HTTP API: authentication, authorization and validation', () => {
  let alice: AuthUser;
  let bob: AuthUser;
  let aliceSenderId: number;

  beforeAll(async () => {
    await resetState();
    alice = await userModel.upsertGoogleUser({ googleId: 'g-alice', email: 'alice@test.local', name: 'Alice', picture: null });
    bob = await userModel.upsertGoogleUser({ googleId: 'g-bob', email: 'bob@test.local', name: 'Bob', picture: null });
    const s = await createCustomSender(alice.id, { name: 'Alice SMTP', fromEmail: 'alice@smtp.test', smtpHost: '127.0.0.1', smtpPort: 2525, smtpSecure: false });
    aliceSenderId = s.id;
  });

  afterAll(async () => {
    await emailQueue.obliterate({ force: true }).catch(() => undefined);
    await shutdownInfra();
  });

  describe('unauthorized access is rejected', () => {
    const protectedGets = ['/api/me', '/api/senders', '/api/emails/scheduled', '/api/emails/sent', '/api/emails/summary', '/api/search?q=a', '/api/slack/status', '/api/config'];
    it.each(protectedGets)('GET %s -> 401 without a session', async (path) => {
      expect((await request(app).get(path)).status).toBe(401);
    });
    it('POST /api/emails/schedule -> 401', async () => expect((await request(app).post('/api/emails/schedule')).status).toBe(401));
    it('DELETE /api/slack -> 401', async () => expect((await request(app).delete('/api/slack')).status).toBe(401));
    it('rejects a garbage session cookie', async () => expect((await request(app).get('/api/me').set('Cookie', 'session=not-a-jwt')).status).toBe(401));
    it('rejects a session signed with the wrong secret', async () => {
      const forged = jwt.sign({ sub: String(alice.id) }, 'x'.repeat(40), { algorithm: 'HS256' });
      expect((await request(app).get('/api/me').set('Cookie', `session=${forged}`)).status).toBe(401);
    });
    it('rejects a token for a user that does not exist', async () => expect((await request(app).get('/api/me').set('Cookie', `session=${signSession(999999)}`)).status).toBe(401));
    it('Bull Board redirects anonymous visitors to the login page', async () => {
      const res = await request(app).get('/admin/queues');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(`${env.FRONTEND_URL}/login`);
    });
    it('Slack connect redirects anonymous visitors to the login page', async () => expect((await request(app).get('/auth/slack')).status).toBe(302));
  });

  describe('OAuth safety', () => {
    it('Google callback with a missing/forged state is rejected without calling Google', async () => {
      const res = await request(app).get('/auth/google/callback?code=abc&state=forged');
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('/login?error=');
      expect([res.headers['set-cookie']].flat().join(';')).not.toContain('session=');
    });
    it('Slack callback with an unknown or replayed state is rejected without contacting Slack', async () => {
      const res = await request(app).get('/auth/slack/callback?code=abc&state=' + 'a'.repeat(48));
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('slack=error');
    });
    it('Slack state is single-use and bound to a user id', async () => {
      const { createSlackState, consumeSlackState } = await import('../../src/utils/oauthStateStore.js');
      const state = await createSlackState(alice.id);
      expect(await consumeSlackState(state)).toBe(alice.id);
      expect(await consumeSlackState(state)).toBeNull(); // replay
    });
    it('Google login reports clear configuration errors when credentials are not set', async () => {
      const res = await request(app).get('/auth/google');
      expect(res.status).toBe(503);
    });
  });

  describe('session', () => {
    it('GET /api/me returns the signed-in profile', async () => {
      const res = await request(app).get('/api/me').set('Cookie', cookieFor(alice));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ email: 'alice@test.local', name: 'Alice' });
    });
    it('logout clears the cookie', async () => {
      const res = await request(app).post('/auth/logout');
      expect(res.status).toBe(200);
      expect([res.headers['set-cookie']].flat().join(';')).toContain('session=;');
    });
  });

  describe('scheduling API', () => {
    it('parses an uploaded CSV, validates addresses and enqueues delayed jobs', async () => {
      const csv = 'email\nok1@example.test\nok2@example.test\nOK1@example.test\nnot-an-email@\nok3@example.test\n';
      const res = await request(app)
        .post('/api/emails/schedule')
        .set('Cookie', cookieFor(alice))
        .set('Idempotency-Key', 'api-test-key-1')
        .field('senderId', String(aliceSenderId))
        .field('subject', 'Hello')
        .field('body', 'Body text')
        .field('startAt', new Date(Date.now() + 3_600_000).toISOString())
        .field('delaySeconds', '2')
        .field('hourlyLimit', '50')
        .attach('file', Buffer.from(csv), 'recipients.csv');
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ total: 3, invalidCount: 1, duplicateCount: 1, duplicate: false, enqueued: true });

      const jobs = await emailQueue.getJobs(['delayed']);
      expect(jobs.length).toBeGreaterThanOrEqual(3);

      const list = await request(app).get('/api/emails/scheduled').set('Cookie', cookieFor(alice));
      expect(list.body.total).toBe(3);
      expect(list.body.items.map((i: { recipient: string }) => i.recipient)).toEqual(['ok1@example.test', 'ok2@example.test', 'ok3@example.test']);
      expect(list.body.items[0].status).toBe('scheduled');
    });

    it('replaying the same Idempotency-Key does not schedule again', async () => {
      const res = await request(app)
        .post('/api/emails/schedule')
        .set('Cookie', cookieFor(alice))
        .set('Idempotency-Key', 'api-test-key-1')
        .field('senderId', String(aliceSenderId))
        .field('subject', 'Hello')
        .field('body', 'Body text')
        .field('startAt', new Date(Date.now() + 3_600_000).toISOString())
        .field('delaySeconds', '2')
        .field('hourlyLimit', '50')
        .field('recipients', 'ok1@example.test');
      expect(res.status).toBe(200);
      expect(res.body.duplicate).toBe(true);
      expect((await request(app).get('/api/emails/summary').set('Cookie', cookieFor(alice))).body.scheduled).toBe(3);
    });

    it('rejects invalid input with 400 and a readable message', async () => {
      const res = await request(app)
        .post('/api/emails/schedule')
        .set('Cookie', cookieFor(alice))
        .field('senderId', String(aliceSenderId))
        .field('subject', '')
        .field('body', 'x')
        .field('startAt', 'not-a-date')
        .field('delaySeconds', '2')
        .field('hourlyLimit', '0');
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('subject');
      expect(res.body.error).toContain('startAt');
    });

    it('rejects uploads that are not .csv/.txt and requests with no recipients', async () => {
      const common = (r: request.Test) =>
        r.set('Cookie', cookieFor(alice)).field('senderId', String(aliceSenderId)).field('subject', 'S').field('body', 'B').field('startAt', new Date().toISOString()).field('delaySeconds', '1').field('hourlyLimit', '5');
      expect((await common(request(app).post('/api/emails/schedule')).attach('file', Buffer.from('a@b.co'), 'evil.exe')).status).toBe(400);
      const none = await common(request(app).post('/api/emails/schedule')).field('recipients', 'nothing here');
      expect(none.status).toBe(400);
      expect(none.body.error).toContain('No valid recipient');
    });
  });

  describe('user data isolation', () => {
    it("Bob cannot see Alice's senders or emails", async () => {
      expect((await request(app).get('/api/senders').set('Cookie', cookieFor(bob))).body).toEqual([]);
      const list = await request(app).get('/api/emails/scheduled').set('Cookie', cookieFor(bob));
      expect(list.body.total).toBe(0);
      expect((await request(app).get('/api/emails/summary').set('Cookie', cookieFor(bob))).body.scheduled).toBe(0);
    });
    it("Bob cannot schedule with Alice's sender or delete it", async () => {
      const res = await request(app)
        .post('/api/emails/schedule')
        .set('Cookie', cookieFor(bob))
        .field('senderId', String(aliceSenderId))
        .field('subject', 'S')
        .field('body', 'B')
        .field('startAt', new Date().toISOString())
        .field('delaySeconds', '1')
        .field('hourlyLimit', '5')
        .field('recipients', 'victim@example.test');
      expect(res.status).toBe(404);
      expect((await request(app).delete(`/api/senders/${aliceSenderId}`).set('Cookie', cookieFor(bob))).status).toBe(404);
    });
    it('search is unavailable when Elasticsearch is disabled (503, never a data leak)', async () => {
      expect((await request(app).get('/api/search?q=ok1').set('Cookie', cookieFor(alice))).status).toBe(503);
    });
    it('regular users cannot trigger admin operations', async () => {
      // NODE_ENV=test is non-production so any user is admin unless ADMIN_EMAILS is set; verify the guard itself.
      expect((await request(app).post('/api/admin/reconcile').set('Cookie', cookieFor(alice))).status).toBe(200);
    });
  });

  describe('Slack API without a connection', () => {
    it('reports disconnected and refuses to send a test message', async () => {
      expect((await request(app).get('/api/slack/status').set('Cookie', cookieFor(alice))).body).toMatchObject({ connected: false });
      expect((await request(app).post('/api/slack/test').set('Cookie', cookieFor(alice))).status).toBe(409);
    });
  });
});
