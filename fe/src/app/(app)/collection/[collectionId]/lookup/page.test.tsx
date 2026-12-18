// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

// Look up a new album on MusicBrainz from add-copy (#16): the same search as
// an album's, starting from the URL, its candidates linking to this
// collection's confirm screen.

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
  notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }),
}));

const { default: CollectionLookupPage } = await import('./page');

const MB = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const collection = { id: 'c1', name: 'Vinyl', kind: 'physical', notes: null, owner: { id: 'u-1', name: 'Kevin' } };
const candidate = {
  musicbrainzReleaseId: MB, title: 'Art Blakey and The Jazz Messengers', artistCredit: 'Art Blakey and The Jazz Messengers',
  date: '1958', country: 'US', format: '12" Vinyl', labels: [{ name: 'Blue Note', catalogNumber: 'BLP 4003' }],
  barcode: null, trackCount: 6, coverThumbUrl: `https://coverartarchive.org/release/${MB}/front-250`,
};

let searchUrl: URL | undefined;
const signedIn = (collectionReply = () => reply(200, collection)) => {
  searchUrl = undefined;
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/auth/me')) return reply(200, me);
    if (url.pathname.endsWith('/collection/c1')) return collectionReply();
    if (url.pathname.endsWith('/label')) return reply(200, [{ id: 'l-bn', name: 'Blue Note', abbreviations: [] }]);
    if (url.pathname.endsWith('/lookup/musicbrainz/search')) {
      searchUrl = url;
      return reply(200, { searchedBy: 'catalog-number', candidates: [candidate] });
    }
    return reply(404);
  });
};
const html = async (query: Record<string, string> = {}) => renderToStaticMarkup(await CollectionLookupPage({
  params: Promise.resolve({ collectionId: 'c1' }),
  searchParams: Promise.resolve(query),
}));

describe('/collection/[id]/lookup', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('shows an empty search and calls nothing out on first open', async () => {
    signedIn();
    const out = await html();
    expect(searchUrl).toBeUndefined();
    expect(out).toMatch(/<form[^>]* method="get"/);
    expect(out).toMatch(/catalog number, a barcode or a title/);
  });

  it('searches what the URL says and links candidates to this collection’s confirm screen', async () => {
    signedIn();
    const out = await html({ searched: '1', catalogNumber: 'BLP 4003', labelId: 'l-bn' });
    expect(Object.fromEntries(searchUrl!.searchParams)).toEqual({ labelId: 'l-bn', catalogNumber: 'BLP 4003' });
    expect(out).toContain(`href="/collection/c1/lookup/${MB}"`);
    expect(out).toContain('name="catalogNumber" value="BLP 4003"');
  });

  it('links back to add-copy’s New album', async () => {
    signedIn();
    expect(await html()).toContain('href="/collection/c1/copy/new?mode=new"');
  });

  it('404s a collection the caller can’t see', async () => {
    signedIn(() => reply(404));
    await expect(html()).rejects.toThrow('NOT_FOUND');
  });
});
