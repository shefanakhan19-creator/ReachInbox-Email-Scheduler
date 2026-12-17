// Mirrors backend/src/utils/recipients.ts so the count shown in the form equals what the server will schedule.
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

export interface ParsedRecipients {
  valid: string[];
  invalidCount: number;
  duplicates: number;
}

export function parseRecipients(text: string): ParsedRecipients {
  const seen = new Set<string>();
  const valid: string[] = [];
  let invalidCount = 0;
  let duplicates = 0;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    for (const raw of line.split(/[,;\t ]+/)) {
      const token = raw.trim().replace(/^["'<]+|["'>]+$/g, '').toLowerCase();
      if (!token || !token.includes('@')) continue;
      if (token.length > 254 || !EMAIL_RE.test(token)) {
        invalidCount++;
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
  return { valid, invalidCount, duplicates };
}
