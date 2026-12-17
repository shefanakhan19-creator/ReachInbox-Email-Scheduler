import { Client } from '@elastic/elasticsearch';
import { env } from '../config/env';
import * as emailModel from '../models/emailModel';
import { EmailDTO, EmailView, Paginated } from '../types';
import { logger } from '../utils/logger';
import { errorMessage } from '../utils/errors';

const client = new Client({ node: env.ELASTICSEARCH_URL, maxRetries: 1, requestTimeout: 5000 });
const index = env.ELASTICSEARCH_INDEX;
export const searchEnabled = env.ELASTICSEARCH_ENABLED;

interface EmailDoc {
  id: number;
  userId: number;
  recipient: string;
  subject: string;
  body: string;
  status: string;
  scheduledAt: string;
  sentAt: string | null;
  error: string | null;
  previewUrl: string | null;
  senderEmail: string;
}

export async function ensureIndex(): Promise<void> {
  if (!searchEnabled) return;
  const exists = await client.indices.exists({ index });
  if (exists) return;
  await client.indices.create({
    index,
    mappings: {
      properties: {
        id: { type: 'long' },
        userId: { type: 'long' },
        recipient: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 320 } } },
        subject: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 512 } } },
        body: { type: 'text' },
        status: { type: 'keyword' },
        scheduledAt: { type: 'date' },
        sentAt: { type: 'date' },
        senderEmail: { type: 'keyword' },
        previewUrl: { type: 'keyword', index: false },
        error: { type: 'text' },
      },
    },
  });
  logger.info('Created Elasticsearch index', { index });
}

const toDoc = (r: emailModel.IndexRow): EmailDoc => ({
  id: r.id,
  userId: r.user_id,
  recipient: r.recipient,
  subject: r.subject,
  body: r.body.slice(0, 5000),
  status: r.status,
  scheduledAt: r.scheduled_at.toISOString(),
  sentAt: r.processed_at ? r.processed_at.toISOString() : null,
  error: r.error,
  previewUrl: r.preview_url,
  senderEmail: r.from_email,
});

/** (Re)index emails from MySQL. Document _id = email id, so repeating the call is idempotent. */
export async function indexEmails(ids: number[]): Promise<void> {
  if (!searchEnabled || ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = await emailModel.findForIndex(ids.slice(i, i + 500));
    const operations = chunk.flatMap((r) => [{ index: { _index: index, _id: String(r.id) } }, toDoc(r)]);
    if (operations.length === 0) continue;
    const res = await client.bulk({ operations, refresh: false });
    if (res.errors) logger.warn('Some documents failed to index', { index });
  }
}

/** Search must never break scheduling: callers use this wrapper for fire-and-forget syncing. */
export async function syncEmails(ids: number[]): Promise<void> {
  try {
    await indexEmails(ids);
  } catch (err) {
    logger.warn('Elasticsearch sync failed (MySQL stays the source of truth)', { error: errorMessage(err) });
  }
}

const escapeWildcard = (q: string) => q.replace(/[\\*?]/g, '\\$&');

export async function searchEmails(userId: number, view: EmailView, q: string, page: number, pageSize: number): Promise<Paginated<EmailDTO>> {
  const statuses = emailModel.statusesForView(view);
  const term = q.trim().slice(0, 200);
  const res = await client.search<EmailDoc>({
    index,
    from: (page - 1) * pageSize,
    size: pageSize,
    track_total_hits: true,
    sort: view === 'scheduled' ? [{ scheduledAt: 'asc' }] : [{ sentAt: { order: 'desc', unmapped_type: 'date', missing: '_last' } }],
    query: {
      bool: {
        // Per-user isolation is enforced in the query, never by the client.
        filter: [{ term: { userId } }, { terms: { status: statuses } }],
        must: [
          {
            bool: {
              minimum_should_match: 1,
              should: [
                { multi_match: { query: term, type: 'bool_prefix', fields: ['subject^2', 'body', 'recipient', 'error'] } },
                { wildcard: { 'recipient.keyword': { value: `*${escapeWildcard(term)}*`, case_insensitive: true } } },
                { wildcard: { 'subject.keyword': { value: `*${escapeWildcard(term)}*`, case_insensitive: true } } },
              ],
            },
          },
        ],
      },
    },
  });

  const total = typeof res.hits.total === 'number' ? res.hits.total : res.hits.total?.value ?? 0;
  const items = res.hits.hits
    .map((h) => h._source)
    .filter((d): d is EmailDoc => !!d)
    .map((d) => ({
      id: d.id,
      recipient: d.recipient,
      subject: d.subject,
      status: d.status as EmailDTO['status'],
      scheduledAt: d.scheduledAt,
      sentAt: d.sentAt,
      error: d.error,
      previewUrl: d.previewUrl,
      senderEmail: d.senderEmail,
    }));
  return { items, total, page, pageSize };
}

export async function reindexAll(): Promise<number> {
  if (!searchEnabled) return 0;
  await ensureIndex();
  let after = 0;
  let total = 0;
  for (;;) {
    const ids = await emailModel.idsAfter(after, 500);
    if (ids.length === 0) break;
    await indexEmails(ids);
    total += ids.length;
    after = ids[ids.length - 1];
  }
  await client.indices.refresh({ index });
  return total;
}

/** On boot: if Elasticsearch has fewer documents than MySQL (e.g. it was down or wiped), rebuild it. */
export async function reconcileIndex(): Promise<void> {
  if (!searchEnabled) return;
  try {
    await ensureIndex();
    const [{ count }, dbCount] = await Promise.all([client.count({ index }), emailModel.countAll()]);
    if (count !== dbCount) {
      logger.info('Elasticsearch out of sync with MySQL, reindexing', { es: count, db: dbCount });
      const n = await reindexAll();
      logger.info('Reindex complete', { documents: n });
    }
  } catch (err) {
    logger.warn('Elasticsearch unavailable at startup; search disabled until it is reachable', { error: errorMessage(err) });
  }
}
