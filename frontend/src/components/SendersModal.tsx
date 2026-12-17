import { FormEvent, useState } from 'react';
import { getErrorMessage } from '../api/client';
import { senderApi } from '../api/endpoints';
import type { Sender } from '../api/types';
import { useToast } from '../context/ToastContext';
import { Modal } from './Modal';
import { Spinner } from './Spinner';

interface Props {
  senders: Sender[];
  onChanged: () => void;
  onClose: () => void;
}

const emptyForm = { name: '', fromEmail: '', smtpHost: '', smtpPort: '587', smtpSecure: false, smtpUser: '', smtpPass: '' };

export function SendersModal({ senders, onChanged, onClose }: Props) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [showCustom, setShowCustom] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const set = <K extends keyof typeof emptyForm>(key: K, value: (typeof emptyForm)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const createEthereal = async () => {
    setBusy('ethereal');
    try {
      const s = await senderApi.createEthereal();
      toast.success(`Ethereal sender ${s.fromEmail} created.`);
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const createCustom = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('custom');
    try {
      await senderApi.createCustom({
        name: form.name,
        fromEmail: form.fromEmail,
        smtpHost: form.smtpHost,
        smtpPort: Number(form.smtpPort),
        smtpSecure: form.smtpSecure,
        smtpUser: form.smtpUser || undefined,
        smtpPass: form.smtpPass || undefined,
      });
      toast.success('Sender added.');
      setForm(emptyForm);
      setShowCustom(false);
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (s: Sender) => {
    setBusy(`del-${s.id}`);
    try {
      await senderApi.remove(s.id);
      toast.success('Sender removed.');
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal title="Senders" onClose={onClose}>
      <p className="mb-4 text-sm text-ink-soft">Each sender has its own SMTP account, its own hourly limit counter and its own minimum delay.</p>

      {senders.length === 0 ? (
        <p className="rounded-lg border border-dashed border-chalk-line p-4 text-sm text-ink-soft">No senders yet. Create a free Ethereal test inbox to start.</p>
      ) : (
        <ul className="divide-y divide-chalk-line rounded-lg border border-chalk-line">
          {senders.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{s.fromEmail}</p>
                <p className="truncate text-xs text-ink-faint">
                  {s.name} · {s.smtpHost}:{s.smtpPort}
                  {s.isEthereal ? ' · Ethereal' : ''}
                </p>
              </div>
              <button type="button" className="btn-danger px-3 py-1.5" disabled={busy !== null} onClick={() => remove(s)}>
                {busy === `del-${s.id}` ? <Spinner className="h-4 w-4" /> : 'Remove'}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={busy !== null} onClick={createEthereal}>
          {busy === 'ethereal' && <Spinner className="h-4 w-4 text-white" />}Create Ethereal sender
        </button>
        <button type="button" className="btn-ghost" onClick={() => setShowCustom((v) => !v)}>
          {showCustom ? 'Cancel' : 'Add your own SMTP'}
        </button>
      </div>

      {showCustom && (
        <form onSubmit={createCustom} className="mt-5 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="s-name">Display name</label>
            <input id="s-name" className="input" required value={form.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="s-from">From email</label>
            <input id="s-from" type="email" className="input" required value={form.fromEmail} onChange={(e) => set('fromEmail', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="s-host">SMTP host</label>
            <input id="s-host" className="input" required placeholder="smtp.ethereal.email" value={form.smtpHost} onChange={(e) => set('smtpHost', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="s-port">SMTP port</label>
            <input id="s-port" type="number" min={1} max={65535} className="input" required value={form.smtpPort} onChange={(e) => set('smtpPort', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="s-user">SMTP username</label>
            <input id="s-user" className="input" autoComplete="off" value={form.smtpUser} onChange={(e) => set('smtpUser', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="s-pass">SMTP password</label>
            <input id="s-pass" type="password" className="input" autoComplete="new-password" value={form.smtpPass} onChange={(e) => set('smtpPass', e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={form.smtpSecure} onChange={(e) => set('smtpSecure', e.target.checked)} />
            Use TLS from the start (port 465). Leave off for STARTTLS on 587.
          </label>
          <div className="sm:col-span-2">
            <button type="submit" className="btn-primary" disabled={busy !== null}>
              {busy === 'custom' && <Spinner className="h-4 w-4 text-white" />}Save sender
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
