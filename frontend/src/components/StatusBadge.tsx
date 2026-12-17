import type { EmailStatus } from '../api/types';

const config: Record<EmailStatus, { label: string; cls: string }> = {
  scheduled: { label: 'Scheduled', cls: 'bg-signal-tint text-signal-dark' },
  sending: { label: 'Sending', cls: 'bg-warn-tint text-warn' },
  sent: { label: 'Sent', cls: 'bg-ok-tint text-ok' },
  failed: { label: 'Failed', cls: 'bg-bad-tint text-bad' },
  unknown: { label: 'Unknown', cls: 'bg-hold-tint text-hold' },
};

export function StatusBadge({ status }: { status: EmailStatus }) {
  const { label, cls } = config[status];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>;
}
