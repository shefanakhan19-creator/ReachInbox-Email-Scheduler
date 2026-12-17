import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getErrorMessage } from '../api/client';
import { configApi, emailApi, senderApi, slackApi } from '../api/endpoints';
import type { AppConfig, Email, EmailView, Page, Sender, SlackStatus, Summary } from '../api/types';
import { ComposeModal } from '../components/ComposeModal';
import { EmailTable } from '../components/EmailTable';
import { Header } from '../components/Header';
import { Pagination } from '../components/Pagination';
import { SendersModal } from '../components/SendersModal';
import { SlackCard } from '../components/SlackCard';
import { Spinner } from '../components/Spinner';
import { useToast } from '../context/ToastContext';
import { useDebounce } from '../hooks/useDebounce';

const PAGE_SIZE = 15;
const POLL_MS = 5000; // live-ish updates while emails are being sent

export function DashboardPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();

  const [view, setView] = useState<EmailView>('scheduled');
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounce(query.trim(), 350);

  const [data, setData] = useState<Page<Email> | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [senders, setSenders] = useState<Sender[]>([]);
  const [slack, setSlack] = useState<SlackStatus | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);

  const [composeOpen, setComposeOpen] = useState(false);
  const [sendersOpen, setSendersOpen] = useState(false);
  const lastErrorAt = useRef(0);

  const loadList = useCallback(
    async (silent: boolean) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = debouncedQuery ? await emailApi.search(debouncedQuery, view, page, PAGE_SIZE) : await emailApi.list(view, page, PAGE_SIZE);
        setData(res);
      } catch (err) {
        // Avoid a toast every poll when the server is down.
        if (!silent || Date.now() - lastErrorAt.current > 30_000) toast.error(getErrorMessage(err));
        lastErrorAt.current = Date.now();
        if (!silent) setData({ items: [], total: 0, page, pageSize: PAGE_SIZE });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [debouncedQuery, view, page, toast],
  );

  const loadSummary = useCallback(() => emailApi.summary().then(setSummary).catch(() => undefined), []);
  const loadSenders = useCallback(() => senderApi.list().then(setSenders).catch((e) => toast.error(getErrorMessage(e))), [toast]);
  const loadSlack = useCallback(() => slackApi.status().then(setSlack).catch(() => setSlack({ configured: false, connected: false, teamName: null, channel: null, connectedAt: null })), []);

  // Initial data
  useEffect(() => {
    void loadSenders();
    void loadSlack();
    void loadSummary();
    configApi.get().then(setConfig).catch(() => undefined);
  }, [loadSenders, loadSlack, loadSummary]);

  // List (re)loads whenever tab, page or search changes
  useEffect(() => {
    void loadList(false);
  }, [loadList]);

  // Poll while no dialog is open
  useEffect(() => {
    if (composeOpen || sendersOpen) return;
    const id = setInterval(() => {
      void loadList(true);
      void loadSummary();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [loadList, loadSummary, composeOpen, sendersOpen]);

  // Result of the Slack OAuth round trip (?slack=connected|denied|error)
  useEffect(() => {
    const result = params.get('slack');
    if (!result) return;
    if (result === 'connected') toast.success('Slack connected. Hourly-limit alerts are now active.');
    else if (result === 'denied') toast.info('Slack connection was cancelled.');
    else toast.error('Slack connection failed. Please try again.');
    void loadSlack();
    setParams({}, { replace: true });
  }, [params, setParams, toast, loadSlack]);

  const switchView = (v: EmailView) => {
    setView(v);
    setPage(1);
    setData(null);
    setLoading(true);
  };

  const onScheduled = () => {
    setView('scheduled');
    setPage(1);
    void loadList(false);
    void loadSummary();
  };

  const items = data?.items ?? [];
  const searching = debouncedQuery.length > 0;
  const tabs: { id: EmailView; label: string; count?: number }[] = [
    { id: 'scheduled', label: 'Scheduled Emails', count: summary?.scheduled },
    { id: 'sent', label: 'Sent Emails', count: summary ? summary.total : undefined },
  ];

  return (
    <div className="min-h-screen">
      <Header bullBoardUrl={config?.bullBoardUrl} />

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold sm:text-3xl">Email scheduler</h1>
            <p className="mt-1 text-sm text-ink-soft">Plan sends, watch them go out, and see what failed.</p>
          </div>
          <button type="button" className="btn-primary px-5 py-2.5" onClick={() => setComposeOpen(true)}>
            + Compose New Email
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <SlackCard status={slack} onChanged={loadSlack} />
          <section className="card flex flex-col justify-between gap-4 p-5" aria-label="Senders">
            <div>
              <h2 className="text-base font-bold">Senders</h2>
              <p className="mt-1 text-sm text-ink-soft">
                {senders.length === 0
                  ? 'Add a sender (an SMTP account) before scheduling. Ethereal gives you a free test inbox.'
                  : `${senders.length} sender${senders.length === 1 ? '' : 's'}: ${senders.slice(0, 2).map((s) => s.fromEmail).join(', ')}${senders.length > 2 ? '…' : ''}`}
              </p>
            </div>
            <div>
              <button type="button" className="btn-ghost" onClick={() => setSendersOpen(true)}>
                Manage senders
              </button>
            </div>
          </section>
        </div>

        <section className="card overflow-hidden" aria-label="Emails">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-chalk-line px-4 pt-3">
            <div role="tablist" aria-label="Email lists" className="flex gap-1">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  aria-selected={view === t.id}
                  onClick={() => switchView(t.id)}
                  className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors ${view === t.id ? 'border-signal text-signal' : 'border-transparent text-ink-soft hover:text-ink'}`}
                >
                  {t.label}
                  {t.count !== undefined && <span className="ml-2 rounded-full bg-chalk px-2 py-0.5 text-xs text-ink-soft">{t.count.toLocaleString()}</span>}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 pb-3">
              {refreshing && <Spinner className="h-4 w-4" label="Refreshing" />}
              <div className="relative">
                <label htmlFor="search" className="sr-only">Search emails</label>
                <input
                  id="search"
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search recipient or subject"
                  className="input w-56 sm:w-72"
                />
              </div>
            </div>
          </div>

          {searching && (
            <p className="border-b border-chalk-line bg-signal-tint/50 px-4 py-2 text-sm text-ink-soft">
              {loading ? 'Searching' : `${(data?.total ?? 0).toLocaleString()} result${data?.total === 1 ? '' : 's'}`} for “{debouncedQuery}” in {view === 'scheduled' ? 'scheduled' : 'sent'} emails.{' '}
              <button type="button" className="font-semibold text-signal hover:underline" onClick={() => setQuery('')}>
                Clear search
              </button>
            </p>
          )}

          {!loading && items.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="font-display text-lg font-bold">
                {searching ? 'No matches' : view === 'scheduled' ? 'Nothing scheduled' : 'No emails sent yet'}
              </p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-ink-soft">
                {searching
                  ? 'Try a different word, or part of an email address.'
                  : view === 'scheduled'
                    ? 'Compose an email and upload a recipient list to see it queue up here.'
                    : 'Emails move here once the scheduler has processed them.'}
              </p>
              {!searching && view === 'scheduled' && (
                <button type="button" className="btn-primary mt-5" onClick={() => setComposeOpen(true)}>
                  Compose New Email
                </button>
              )}
            </div>
          ) : (
            <EmailTable items={items} view={view} loading={loading} />
          )}

          {data && <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />}
        </section>
      </main>

      {composeOpen && (
        <ComposeModal
          senders={senders}
          config={config}
          onClose={() => setComposeOpen(false)}
          onScheduled={onScheduled}
          onManageSenders={() => {
            setComposeOpen(false);
            setSendersOpen(true);
          }}
        />
      )}
      {sendersOpen && <SendersModal senders={senders} onChanged={loadSenders} onClose={() => setSendersOpen(false)} />}
    </div>
  );
}
