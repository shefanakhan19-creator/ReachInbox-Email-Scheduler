import { describe, expect, it } from 'vitest';
import { isValidEmail, parseRecipients } from '../../src/utils/recipients';

describe('parseRecipients', () => {
  it('parses a one-per-line TXT file', () => {
    const r = parseRecipients('a@example.com\nb@example.com\r\nc@example.com\n');
    expect(r.valid).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
    expect(r.invalidCount).toBe(0);
  });

  it('parses a CSV with header and extra columns, ignoring names', () => {
    const csv = 'name,email,company\nAnn Lee,ann@acme.io,Acme\n"Bob",bob@acme.io,Acme\n';
    expect(parseRecipients(csv).valid).toEqual(['ann@acme.io', 'bob@acme.io']);
  });

  it('lower-cases, de-duplicates and keeps first-seen order', () => {
    const r = parseRecipients('B@x.io,a@x.io,b@X.io,A@x.io');
    expect(r.valid).toEqual(['b@x.io', 'a@x.io']);
    expect(r.duplicates).toBe(2);
  });

  it('reports malformed addresses instead of silently accepting them', () => {
    const r = parseRecipients('ok@x.io,bad@,@nope.com,no-tld@host,two@@x.io');
    expect(r.valid).toEqual(['ok@x.io']);
    expect(r.invalidCount).toBe(4);
  });

  it('handles a UTF-8 BOM and semicolon separators', () => {
    expect(parseRecipients('\uFEFFemail\na@x.io;b@x.io').valid).toEqual(['a@x.io', 'b@x.io']);
  });

  it('rejects header-injection style input', () => {
    expect(isValidEmail('a@x.io\r\nBcc: evil@x.io')).toBe(false);
  });
});
