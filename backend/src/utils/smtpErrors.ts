/**
 * SMTP delivery is inherently ambiguous: if a connection dies AFTER the message body was sent
 * (DATA phase) we cannot know whether the server accepted it. Blindly retrying could send a
 * duplicate, so we classify every failure:
 *
 *  - permanent : server explicitly rejected (5xx) or credentials/envelope invalid -> mark FAILED
 *  - transient : server said "try later" (4xx) or we never got past the pre-DATA phase -> retry
 *  - ambiguous : timeout/socket loss during or after DATA -> mark UNKNOWN, never auto-retry
 */
export type SmtpVerdict = 'transient' | 'permanent' | 'ambiguous';

// Commands issued before any message content is transmitted. Failing here means nothing was sent.
const PRE_DATA_COMMANDS = new Set([
  'CONN', 'EHLO', 'HELO', 'STARTTLS', 'AUTH PLAIN', 'AUTH LOGIN', 'AUTH XOAUTH2', 'AUTH CRAM-MD5', 'MAIL FROM', 'RCPT TO',
]);

interface MaybeSmtpError {
  code?: string;
  responseCode?: number;
  command?: string;
}

export function classifySmtpError(err: unknown): SmtpVerdict {
  const e = (err ?? {}) as MaybeSmtpError;

  if (typeof e.responseCode === 'number') {
    if (e.responseCode >= 500) return 'permanent';
    if (e.responseCode >= 400) return 'transient';
  }
  if (e.code === 'EAUTH' || e.code === 'ENOAUTH' || e.code === 'EENVELOPE') return 'permanent';
  if (e.command && PRE_DATA_COMMANDS.has(e.command)) return 'transient';
  return 'ambiguous';
}
