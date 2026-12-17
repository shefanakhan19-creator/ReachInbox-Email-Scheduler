import { beforeEach, describe, expect, it, vi } from 'vitest';

// Elasticsearch itself is not started in unit tests: the client is mocked so we can assert on the
// exact request the service builds (per-user isolation, status filter, wildcard escaping, paging).
const search = vi.fn();
vi.mock('@elastic/elasticsearch', () => ({
  Client: class {
    search = search;
  },
}));

describe('searchEmails request construction', () => {
  beforeEach(() => {
    search.mockReset();
    search.mockResolvedValue({ hits: { total: { value: 0 }, hits: [] } });
    vi.resetModules();
    vi.stubEnv('ELASTICSEARCH_ENABLED', 'true');
  });

  it('always filters by the caller user id and the tab statuses', async () => {
    const { searchEmails } = await import('../../src/services/searchService.js');
    await searchEmails(42, 'sent', 'invoice', 2, 10);
    const req = search.mock.calls[0][0];
    expect(req.from).toBe(10);
    expect(req.size).toBe(10);
    expect(req.query.bool.filter).toEqual([{ term: { userId: 42 } }, { terms: { status: ['sent', 'failed', 'unknown'] } }]);
  });

  it('escapes wildcard characters typed by the user', async () => {
    const { searchEmails } = await import('../../src/services/searchService.js');
    await searchEmails(1, 'scheduled', 'a*b?c', 1, 20);
    const should = search.mock.calls[0][0].query.bool.must[0].bool.should;
    expect(JSON.stringify(should)).toContain('*a\\\\*b\\\\?c*');
  });

  it('maps hits to the same DTO shape the MySQL endpoints return', async () => {
    search.mockResolvedValue({
      hits: {
        total: { value: 1 },
        hits: [{ _source: { id: 7, userId: 1, recipient: 'a@b.co', subject: 'Hi', status: 'sent', scheduledAt: '2026-01-01T00:00:00.000Z', sentAt: '2026-01-01T00:01:00.000Z', error: null, previewUrl: null, senderEmail: 's@x.co', body: 'secret body' } }],
      },
    });
    const { searchEmails } = await import('../../src/services/searchService.js');
    const res = await searchEmails(1, 'sent', 'hi', 1, 20);
    expect(res.total).toBe(1);
    expect(res.items[0]).toEqual({ id: 7, recipient: 'a@b.co', subject: 'Hi', status: 'sent', scheduledAt: '2026-01-01T00:00:00.000Z', sentAt: '2026-01-01T00:01:00.000Z', error: null, previewUrl: null, senderEmail: 's@x.co' });
    expect(JSON.stringify(res)).not.toContain('secret body');
  });
});
