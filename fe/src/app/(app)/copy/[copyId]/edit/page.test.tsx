// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
  notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }),
}));

const { default: EditCopyPage } = await import('./page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const location = { id: 'l-1', name: 'Shelf 3', kind: 'physical', collectionId: 'c1', parentLocationId: null, parent: null };
const copy = {
  id: 'cp-1', albumId: 'a-1', locationId: 'l-1', location, ownerId: 'o-2', owner: { id: 'o-2', name: 'Alex' },
  sourceId: 's-1', source: { id: 's-1', type: 'store', name: 'Vinyl Vault', city: 'Austin', state: 'TX' }, dateAcquired: '2024-05-01T00:00:00.000Z', price: '24.99', condition: 'VG+', notes: null,
};
const album = {
  id: 'a-1', collectionId: 'c1', title: 'Kind of Blue', format: 'LP', year: 1959, genre: null, notes: null, coverImageUrl: null,
  artists: [], collection: { id: 'c1', name: 'Vinyl', kind: 'physical' }, copies: [copy],
};

const signedIn = (routes: Record<string, () => Response> = {}) => {
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (routes[url.pathname]) return routes[url.pathname]();
    if (url.pathname.endsWith('/auth/me')) return reply(200, me);
    if (url.pathname.endsWith('/copy/cp-1')) return reply(200, copy);
    if (url.pathname.endsWith('/album/a-1')) return reply(200, album);
    if (url.pathname.endsWith('/source')) return reply(200, [{ id: 's-1', type: 'store', name: 'Vinyl Vault', city: 'Austin', state: 'TX' }]);
    if (url.pathname.endsWith('/owner')) return reply(200, [{ id: 'o-1', name: 'Kevin', userId: 'u-1' }, { id: 'o-2', name: 'Alex', userId: null }]);
    if (url.pathname.endsWith('/location')) return reply(200, [location]);
    return reply(404);
  });
};
const html = async (error?: string) => renderToStaticMarkup(await EditCopyPage({
  params: Promise.resolve({ copyId: 'cp-1' }),
  searchParams: Promise.resolve(error ? { error } : {}),
}));

describe('/copy/[id]/edit', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('prefills the copy as it is, keeping its own owner', async () => {
    signedIn();
    const out = await html();
    expect(out).toMatch(/<option value="o-2" selected="">Alex<\/option>/);
    expect(out).toMatch(/<option value="l-1" selected="">Shelf 3<\/option>/);
    expect(out).toContain('value="2024-05-01"');
    expect(out).toContain('value="24.99"');
    expect(out).toContain('value="VG+"');
    expect(out).toMatch(/<input type="radio" name="sourceId" checked="" value="s-1"\/>Vinyl Vault, Austin, TX/);
  });

  it('keeps delete behind its own disclosure', async () => {
    signedIn();
    expect(await html()).toMatch(/<details[^>]*><summary[^>]*>Delete copy<\/summary>/);
  });

  it('404s a copy the caller can’t see', async () => {
    signedIn({ '/api/copy/cp-1': () => reply(404) });
    await expect(html()).rejects.toThrow('NOT_FOUND');
  });
});

// #169: what Discogs lists as etched, asked for by tapping a link, never filled in.
describe('/copy/[id]/edit matrix / runout', () => {
  const page = async (query: Record<string, string> = {}) => renderToStaticMarkup(await EditCopyPage({
    params: Promise.resolve({ copyId: 'cp-1' }), searchParams: Promise.resolve(query),
  }));
  const routes = (discogs: () => Response, over = {}) => ({
    '/api/copy/cp-1': () => reply(200, { ...copy, matrixRunout: 'MINE-1A' }),
    '/api/album/a-1': () => reply(200, { ...album, discogsReleaseId: '1234567', ...over }),
    '/api/lookup/sources': () => reply(200, { musicbrainz: true, discogs: true }),
    '/api/lookup/discogs/release/1234567': discogs,
  });
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('shows the copy’s own and a link to ask, without calling Discogs', async () => {
    const asked = vi.fn(() => reply(200, {}));
    signedIn(routes(asked));
    const out = await page();
    expect(out).toMatch(/<textarea name="matrixRunout"[^>]*>MINE-1A<\/textarea>/);
    expect(out).toContain('href="/copy/cp-1/edit?discogs=1"');
    expect(asked).not.toHaveBeenCalled();
  });

  it('offers what Discogs lists, credited, when asked', async () => {
    signedIn(routes(() => reply(200, { source: 'discogs', discogsReleaseId: '1234567', matrixRunout: 'Side A: THEIRS-1A\nSide B: THEIRS-1B' })));
    const out = await page({ discogs: '1' });
    expect(out).toMatch(/<textarea name="matrixRunout"[^>]*>MINE-1A<\/textarea>/);
    expect(out).toContain('THEIRS-1A');
    // A box per line: Discogs often lists several variants, and a copy is one.
    expect(out).toMatch(/name="matrixLine" value="Side A: THEIRS-1A"\/>/);
    expect(out).toMatch(/name="matrixLine" value="Side B: THEIRS-1B"\/>/);
    expect(out).toContain('Data provided by Discogs.');
  });

  it.each([
    ['none listed', () => reply(200, { matrixRunout: null }), 'Discogs lists no matrix or runout'],
    ['busy', () => reply(503), 'Discogs is busy right now'],
    ['gone', () => reply(404), 'Discogs couldn’t find that release'],
  ])('says so when it is %s, and still shows the form', async (_label, answer, message) => {
    signedIn(routes(answer));
    const out = await page({ discogs: '1' });
    expect(out).toContain(message);
    expect(out).toContain('name="matrixRunout"');
    expect(out).not.toContain('name="matrixLine"');
  });

  it('has no link for an album with no Discogs release, and no box for a digital copy', async () => {
    signedIn(routes(() => reply(404), { discogsReleaseId: null }));
    expect(await page()).not.toContain('discogs=1');
    vi.restoreAllMocks();
    signedIn(routes(() => reply(404), { collection: { id: 'c1', name: 'MP3s', kind: 'digital' } }));
    expect(await page()).not.toContain('matrixRunout');
  });
});
