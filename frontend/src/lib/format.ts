const dateTime = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export const formatDateTime = (iso: string | null): string => (iso ? dateTime.format(new Date(iso)) : '-');

/** Value for <input type="datetime-local"> in the user's local time zone. */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return Array.from({ length: 4 }, () => Math.random().toString(16).slice(2, 10)).join('');
}

/** Human summary of how long a batch will take, including the effect of the hourly limit. */
export function estimateDuration(count: number, delaySeconds: number, hourlyLimit: number): string {
  if (count <= 0) return '';
  const windows = Math.ceil(count / Math.max(1, hourlyLimit));
  const spanSeconds = windows > 1 ? (windows - 1) * 3600 + Math.min(count, hourlyLimit) * delaySeconds : (count - 1) * delaySeconds;
  if (spanSeconds < 90) return 'Sends in about a minute.';
  if (spanSeconds < 5400) return `Sends over about ${Math.round(spanSeconds / 60)} minutes.`;
  const hours = Math.round(spanSeconds / 3600);
  const reason = windows > 1 ? ` The hourly limit pushes the rest into the next ${windows - 1} hour${windows > 2 ? 's' : ''}.` : '';
  return `Sends over about ${hours} hour${hours === 1 ? '' : 's'}.${reason}`;
}
