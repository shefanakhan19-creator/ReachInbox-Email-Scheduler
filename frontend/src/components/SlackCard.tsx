import { useState } from 'react';
import { getErrorMessage } from '../api/client';
import { slackApi } from '../api/endpoints';
import type { SlackStatus } from '../api/types';
import { useToast } from '../context/ToastContext';
import { Spinner } from './Spinner';

interface Props {
  status: SlackStatus | null;
  onChanged: () => void;
}

export function SlackCard({ status, onChanged }: Props) {
  const toast = useToast();
  const [busy, setBusy] = useState<'test' | 'disconnect' | null>(null);

  const run = async (kind: 'test' | 'disconnect') => {
    setBusy(kind);
    try {
      if (kind === 'test') {
        await slackApi.test();
        toast.success('Test message sent to Slack.');
      } else {
        await slackApi.disconnect();
        toast.success('Slack disconnected. Scheduling keeps working without alerts.');
        onChanged();
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card flex flex-col justify-between gap-4 p-5" aria-label="Slack alerts">
      <div>
        <h2 className="text-base font-bold">Slack alerts</h2>
        {!status ? (
          <div className="mt-3">
            <Spinner label="Loading Slack status" />
          </div>
        ) : status.connected ? (
          <p className="mt-1 text-sm text-ink-soft">
            Connected to <span className="font-semibold text-ink">{status.channel ?? 'a channel'}</span>
            {status.teamName ? ` in ${status.teamName}` : ''}. You get a message when a sender reaches its hourly limit.
          </p>
        ) : (
          <p className="mt-1 text-sm text-ink-soft">Get a Slack message when a sender reaches its hourly limit and the rest of its emails move to the next hour.</p>
        )}
        {status && !status.configured && !status.connected && <p className="mt-2 text-xs text-warn">Slack credentials are not set on the server yet (see README).</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {status?.connected ? (
          <>
            <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => run('test')}>
              {busy === 'test' && <Spinner className="h-4 w-4" />}Send test message
            </button>
            <button type="button" className="btn-danger" disabled={busy !== null} onClick={() => run('disconnect')}>
              {busy === 'disconnect' && <Spinner className="h-4 w-4" />}Disconnect
            </button>
          </>
        ) : (
          <a href={slackApi.connectUrl} className={`btn-primary ${!status || !status.configured ? 'pointer-events-none opacity-60' : ''}`} aria-disabled={!status || !status.configured}>
            Connect Slack
          </a>
        )}
      </div>
    </section>
  );
}
