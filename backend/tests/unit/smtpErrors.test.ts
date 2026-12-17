import { describe, expect, it } from 'vitest';
import { classifySmtpError } from '../../src/utils/smtpErrors';

describe('classifySmtpError (delivery ambiguity policy)', () => {
  it('5xx is a permanent failure', () => expect(classifySmtpError({ responseCode: 550 })).toBe('permanent'));
  it('4xx is a transient failure (server explicitly deferred)', () => expect(classifySmtpError({ responseCode: 451 })).toBe('transient'));
  it('bad credentials are permanent', () => expect(classifySmtpError({ code: 'EAUTH', command: 'AUTH PLAIN' })).toBe('permanent'));
  it('connection refused before DATA is safe to retry', () => expect(classifySmtpError({ code: 'ECONNECTION', command: 'CONN' })).toBe('transient'));
  it('a timeout during DATA is ambiguous and must NOT be retried', () => expect(classifySmtpError({ code: 'ETIMEDOUT', command: 'DATA' })).toBe('ambiguous'));
  it('an error with no phase information is treated as ambiguous', () => expect(classifySmtpError(new Error('boom'))).toBe('ambiguous'));
});
