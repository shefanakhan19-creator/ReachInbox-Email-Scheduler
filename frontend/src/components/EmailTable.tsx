import type { Email, EmailView } from '../api/types';
import { formatDateTime } from '../lib/format';
import { StatusBadge } from './StatusBadge';

interface Props {
  items: Email[];
  view: EmailView;
  loading: boolean;
}

function SkeletonRows() {
  return (
    <>
      {Array.from({ length: 6 }, (_, i) => (
        <tr key={i} className="border-t border-chalk-line">
          {[0, 1, 2, 3].map((c) => (
            <td key={c} className="px-4 py-3.5">
              <div className="h-4 animate-pulse rounded bg-chalk-line" style={{ width: `${55 + ((i * 7 + c * 13) % 40)}%` }} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export function EmailTable({ items, view, loading }: Props) {
  const timeHeading = view === 'scheduled' ? 'Scheduled time' : 'Sent time';
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead>
          <tr className="text-xs font-semibold text-ink-faint">
            <th className="px-4 py-3 font-semibold">Recipient</th>
            <th className="px-4 py-3 font-semibold">Subject</th>
            <th className="px-4 py-3 font-semibold">{timeHeading}</th>
            <th className="px-4 py-3 font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <SkeletonRows />
          ) : (
            items.map((e) => (
              <tr key={e.id} className="border-t border-chalk-line align-top hover:bg-chalk/60">
                <td className="px-4 py-3.5 font-medium">{e.recipient}</td>
                <td className="max-w-[18rem] truncate px-4 py-3.5 text-ink-soft" title={e.subject}>
                  {e.subject}
                </td>
                <td className="whitespace-nowrap px-4 py-3.5 text-ink-soft">{formatDateTime(view === 'scheduled' ? e.scheduledAt : e.sentAt)}</td>
                <td className="px-4 py-3.5">
                  <StatusBadge status={e.status} />
                  {e.status === 'sent' && e.previewUrl && (
                    <a href={e.previewUrl} target="_blank" rel="noreferrer" className="ml-2 text-xs font-medium text-signal hover:underline">
                      Preview
                    </a>
                  )}
                  {view === 'scheduled' && e.error && <p className="mt-1 max-w-[16rem] text-xs text-warn">Will retry: {e.error}</p>}
                  {view === 'sent' && e.status !== 'sent' && e.error && <p className="mt-1 max-w-[16rem] text-xs text-ink-soft">{e.error}</p>}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
