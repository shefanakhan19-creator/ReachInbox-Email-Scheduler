import { ChangeEvent, FormEvent, useMemo, useRef, useState } from 'react';
import { getErrorMessage } from '../api/client';
import { emailApi } from '../api/endpoints';
import type { AppConfig, Sender } from '../api/types';
import { useToast } from '../context/ToastContext';
import { estimateDuration, newIdempotencyKey, toLocalInputValue } from '../lib/format';
import { parseRecipients } from '../lib/parseRecipients';
import { Modal } from './Modal';
import { Spinner } from './Spinner';

interface Props {
  senders: Sender[];
  config: AppConfig | null;
  onClose: () => void;
  onScheduled: () => void;
  onManageSenders: () => void;
}

export function ComposeModal({ senders, config, onClose, onScheduled, onManageSenders }: Props) {
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  // One key per modal session: a double-click or a retried request can never schedule the batch twice.
  const idempotencyKey = useRef(newIdempotencyKey());

  const [senderId, setSenderId] = useState<string>(senders[0] ? String(senders[0].id) : '');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [typed, setTyped] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileText, setFileText] = useState('');
  const [startAt, setStartAt] = useState(() => toLocalInputValue(new Date(Date.now() + 5 * 60_000)));
  const [delaySeconds, setDelaySeconds] = useState(String(config?.defaults.delaySeconds ?? 2));
  const [hourlyLimit, setHourlyLimit] = useState(String(config?.defaults.hourlyLimit ?? 50));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileParsed = useMemo(() => parseRecipients(fileText), [fileText]);
  const combined = useMemo(() => parseRecipients(`${fileText}\n${typed}`), [fileText, typed]);
  const max = config?.maxRecipients ?? 10000;

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!/\.(csv|txt)$/i.test(f.name)) {
      setError('Choose a .csv or .txt file.');
      e.target.value = '';
      return;
    }
    setError(null);
    setFile(f);
    setFileText(await f.text());
  };

  const clearFile = () => {
    setFile(null);
    setFileText('');
    if (fileInput.current) fileInput.current.value = '';
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const delay = Number(delaySeconds);
    const limit = Number(hourlyLimit);
    if (!senderId) return setError('Choose a sender first.');
    if (combined.valid.length === 0) return setError('Add at least one valid recipient address.');
    if (combined.valid.length > max) return setError(`This batch has ${combined.valid.length} recipients. The limit is ${max}.`);
    if (Number.isNaN(Date.parse(startAt))) return setError('Pick a valid start date and time.');
    if (!(delay >= 0)) return setError('Delay between emails must be 0 or more seconds.');
    if (!Number.isInteger(limit) || limit < 1) return setError('Hourly limit must be a whole number of at least 1.');

    const form = new FormData();
    form.append('senderId', senderId);
    form.append('subject', subject);
    form.append('body', body);
    form.append('startAt', new Date(startAt).toISOString());
    form.append('delaySeconds', String(delay));
    form.append('hourlyLimit', String(limit));
    if (typed.trim()) form.append('recipients', typed);
    if (file) form.append('file', file);

    setSubmitting(true);
    try {
      const result = await emailApi.schedule(form, idempotencyKey.current);
      toast.success(`Scheduled ${result.total.toLocaleString()} email${result.total === 1 ? '' : 's'}.`);
      if (!result.enqueued) toast.info('Saved. The queue was unreachable, so jobs will be recovered automatically on the next server start.');
      onScheduled();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const noSenders = senders.length === 0;
  const count = combined.valid.length;

  return (
    <Modal title="Compose New Email" onClose={onClose} wide>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {noSenders && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-warn-tint px-4 py-3 text-sm text-warn">
            <span>You need a sender before you can schedule emails.</span>
            <button type="button" className="btn-ghost px-3 py-1.5" onClick={onManageSenders}>
              Add sender
            </button>
          </div>
        )}

        <div>
          <label className="label" htmlFor="c-sender">Sender</label>
          <select id="c-sender" className="input" value={senderId} onChange={(e) => setSenderId(e.target.value)} disabled={noSenders}>
            {noSenders && <option value="">No senders available</option>}
            {senders.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.fromEmail})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="c-subject">Subject</label>
          <input id="c-subject" className="input" maxLength={500} required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="A quick question about your onboarding" />
        </div>

        <div>
          <label className="label" htmlFor="c-body">Body</label>
          <textarea id="c-body" className="input min-h-[8rem] resize-y" required value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your message in plain text." />
        </div>

        <div>
          <span className="label">Recipients</span>
          <div className="rounded-lg border border-dashed border-chalk-line p-4">
            <div className="flex flex-wrap items-center gap-3">
              <input ref={fileInput} id="c-file" type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={onFile} />
              <label htmlFor="c-file" className="btn-ghost cursor-pointer">
                Upload CSV or TXT
              </label>
              {file && (
                <span className="flex items-center gap-2 text-sm text-ink-soft">
                  {file.name}
                  <button type="button" className="text-signal hover:underline" onClick={clearFile}>
                    Remove
                  </button>
                </span>
              )}
            </div>
            {file && (
              <p className="mt-2 text-sm text-ink-soft">
                {fileParsed.valid.length.toLocaleString()} valid address{fileParsed.valid.length === 1 ? '' : 'es'} in the file
                {fileParsed.invalidCount > 0 && `, ${fileParsed.invalidCount} invalid skipped`}
                {fileParsed.duplicates > 0 && `, ${fileParsed.duplicates} duplicate${fileParsed.duplicates === 1 ? '' : 's'} removed`}.
              </p>
            )}
            <label className="label mt-4" htmlFor="c-typed">Or type addresses (commas or new lines)</label>
            <textarea id="c-typed" className="input min-h-[4rem] resize-y" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="ana@example.com, ben@example.com" />
          </div>
          <p className={`mt-2 text-sm font-semibold ${count > 0 ? 'text-ok' : 'text-ink-faint'}`} aria-live="polite">
            {count.toLocaleString()} recipient{count === 1 ? '' : 's'} detected
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="c-start">Start date and time</label>
            <input id="c-start" type="datetime-local" className="input" required value={startAt} onChange={(e) => setStartAt(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="c-delay">Delay between emails (seconds)</label>
            <input id="c-delay" type="number" min={0} max={3600} step="0.5" className="input" required value={delaySeconds} onChange={(e) => setDelaySeconds(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="c-limit">Hourly email limit</label>
            <input id="c-limit" type="number" min={1} step={1} className="input" required value={hourlyLimit} onChange={(e) => setHourlyLimit(e.target.value)} />
          </div>
        </div>
        {count > 0 && <p className="text-sm text-ink-soft">{estimateDuration(count, Number(delaySeconds) || 0, Number(hourlyLimit) || 1)}</p>}

        {error && (
          <p role="alert" className="rounded-lg bg-bad-tint px-4 py-3 text-sm font-medium text-bad">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={submitting || noSenders}>
            {submitting && <Spinner className="h-4 w-4 text-white" label="Scheduling" />}
            {submitting ? 'Scheduling' : `Schedule${count > 1 ? ` ${count.toLocaleString()} emails` : ''}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
