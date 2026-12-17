// Pragmatic address check (not full RFC 5322): enough to reject typos and injection attempts.
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

export interface ParsedRecipients {
  valid: string[];
  invalid: string[]; // capped sample for display
  invalidCount: number;
  duplicates: number;
}

export const isValidEmail = (value: string): boolean => value.length <= 254 && EMAIL_RE.test(value);

/**
 * Extract recipient addresses from CSV or TXT content.
 * - Tokens are split on commas, semicolons, tabs, spaces and new lines, so "email" columns,
 *   one-address-per-line files and "name,email" files all work.
 * - Tokens without "@" (header cells, names) are ignored; tokens with "@" must be valid.
 * - Addresses are lower-cased and de-duplicated (first occurrence wins, order preserved).
 */
export function parseRecipients(text: string): ParsedRecipients {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  let invalidCount = 0;
  let duplicates = 0;

  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    for (const raw of line.split(/[,;\t ]+/)) {
      const token = raw.trim().replace(/^["'<]+|["'>]+$/g, '').toLowerCase();
      if (!token || !token.includes('@')) continue;
      if (!isValidEmail(token)) {
        invalidCount++;
        if (invalid.length < 20) invalid.push(token);
        continue;
      }
      if (seen.has(token)) {
        duplicates++;
        continue;
      }
      seen.add(token);
      valid.push(token);
    }
  }
  return { valid, invalid, invalidCount, duplicates };
}
