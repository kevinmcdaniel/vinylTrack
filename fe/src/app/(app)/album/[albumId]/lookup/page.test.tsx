// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

// The MusicBrainz search for one album (#16): a plain GET form, prefilled from
// the album, and its candidates as links to the confirm screen.

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
  notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }),
}));

const { default: LookupPage } = await import('./page');

const MB = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const album = {
  id: 'a-1', collectionId: 'c1', title: 'Moanin', format: 'LP', year: null, genre: null, notes: null, coverImageUrl: null,
  artists: [{ id: 'ar-1', name: 'Art Blakey', sortName: null, notes: null }],
  collection: { id: 'c1', name: 'Vinyl', kind: 'physical' }, copies: [],
  labelId: 'l-bn', label: { id: 'l-bn', name: 'Blue Note' }, catalogNumber: 'BLP 4003', musicbrainzReleaseId: null, barcode: null,
};
const labels = [{ id: 'l-bn', name: 'Blue Note', abbreviations: [] }, { id: 'l-col', name: 'Columbia', abbreviations: [] }];
const candidate = {
  musicbrainzReleaseId: MB, title: 'Art Blakey and The Jazz Messengers', artistCredit: 'Art Blakey and The Jazz Messengers',
  date: '1958', country: 'US', format: '12" Vinyl', labels: [{ name: 'Blue Note', catalogNumber: 'BLP 4003' }],
  barcode: null, trackCount: 6, coverThumbUrl: `https://coverartarchive.org/release/${MB}/front-250`,
};

let searchUrl: URL | undefined;
let discogs: boolean | undefined;
const signedIn = (search: () => Response = () => reply(200, { searchedBy: 'catalog-number', candidates: [candidate] })) => {
  searchUrl = undefined;
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/auth/me')) return reply(200, me);
    if (url.pathname.endsWith('/album/a-1')) return reply(200, album);
    if (url.pathname.endsWith('/label')) return reply(200, labels);
    if (url.pathname.endsWith('/lookup/sources') && discogs !== undefined) return reply(200, { musicbrainz: true, discogs });
    if (url.pathname.endsWith('/lookup/discogs/search')) { searchUrl = url; return search(); }
    if (url.pathname.endsWith('/lookup/musicbrainz/search')) { searchUrl = url; return search(); }
    return reply(404);
  });
};
const html = async (query: Record<string, string> = {}) => renderToStaticMarkup(await LookupPage({
  params: Promise.resolve({ albumId: 'a-1' }),
  searchParams: Promise.resolve(query),
}));

describe('/album/[id]/lookup', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('searches with the album’s own label, catalog number, artist and title on first open', async () => {
    signedIn();
    const out = await html();
    expect(Object.fromEntries(searchUrl!.searchParams)).toEqual({
      labelId: 'l-bn', catalogNumber: 'BLP 4003', artist: 'Art Blakey', title: 'Moanin',
    });
    expect(out).toMatch(/<form[^>]* method="get"/);
    expect(out).toContain('name="searched" value="1"');
    expect(out).toContain('name="catalogNumber" value="BLP 4003"');
    expect(out).toMatch(/<option value="l-bn" selected="">Blue Note<\/option>/);
  });

  it('lists each candidate as a link to its confirm screen, with its pressing details', async () => {
    signedIn();
    const out = await html();
    expect(out).toContain(`href="/album/a-1/lookup/${MB}"`);
    expect(out).toContain('Art Blakey and The Jazz Messengers');
    expect(out).toContain('1958 · US · 12&quot; Vinyl · 6 tracks');
    expect(out).toContain('Blue Note · BLP 4003');
    expect(out).toContain(`src="https://coverartarchive.org/release/${MB}/front-250"`);
    expect(out).toContain('Found by catalog number');
  });

  it('searches what was sent once the form is used, blanks included', async () => {
    signedIn();
    await html({ searched: '1', title: 'Moanin', catalogNumber: '' });
    expect(Object.fromEntries(searchUrl!.searchParams)).toEqual({ title: 'Moanin' });
  });

  it('doesn’t call out with nothing to search on', async () => {
    signedIn();
    const out = await html({ searched: '1', artist: 'Art Blakey' });
    expect(searchUrl).toBeUndefined();
    expect(out).toMatch(/catalog number, a barcode or a title/);
  });

  it('says so when nothing matches', async () => {
    signedIn(() => reply(200, { searchedBy: null, candidates: [] }));
    expect(await html()).toMatch(/Nothing on MusicBrainz matches/);
  });

  it('says MusicBrainz is busy on a 503, without failing the page', async () => {
    signedIn(() => reply(503));
    expect(await html()).toMatch(/MusicBrainz is busy/);
  });

  it('404s an album the caller can’t see', async () => {
    signedIn();
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      const url = new URL(String(input));
      return url.pathname.endsWith('/auth/me') ? reply(200, me) : reply(404);
    });
    await expect(html()).rejects.toThrow('NOT_FOUND');
  });
});

// #169: the second source, there only when the server has a token.
describe('/album/[id]/lookup with Discogs', () => {
  const found = {
    source: 'discogs', discogsReleaseId: '1234567', title: 'Moanin’', artistCredit: 'Art Blakey', date: '1958', country: 'US',
    format: 'Vinyl, LP', labels: [], barcode: null, trackCount: null, coverThumbUrl: null,
  };
  beforeEach(() => { stubAppEnv(); discogs = true; });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); discogs = undefined; });

  it('offers no Discogs without a token', async () => {
    discogs = false;
    signedIn();
    expect(await html({ searched: '1', title: 'x', source: 'both' })).not.toContain('Discogs');
    expect(await html({ searched: '1', title: 'x', source: 'discogs' })).not.toContain('Discogs');
    expect(searchUrl!.pathname).toContain('/musicbrainz/');
  });

  it('starts on MusicBrainz with a button for each', async () => {
    signedIn();
    const out = await html();
    expect(searchUrl!.pathname).toContain('/musicbrainz/');
    expect(out).toMatch(/<button(?=[^>]*name="source")[^>]*value="musicbrainz"/);
    expect(out).toMatch(/<button(?=[^>]*name="source")[^>]*value="discogs"/);
    expect(out).not.toContain('Data provided by Discogs');
  });

  it('searches Discogs and credits it: a link per release, the notice, and no image', async () => {
    signedIn(() => reply(200, { searchedBy: 'artist-title', candidates: [found] }));
    const out = await html({ searched: '1', title: 'Moanin', source: 'discogs' });
    expect(searchUrl!.pathname).toContain('/discogs/search');
    expect(out).toContain('href="/album/a-1/lookup/1234567"');
    expect(out).toContain('href="https://www.discogs.com/release/1234567"');
    expect(out).toContain('Data provided by Discogs.');
    expect(out).toContain('not affiliated with, sponsored or endorsed by Discogs');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('null tracks');
  });

  it('names Discogs when nothing matches or it is busy', async () => {
    signedIn(() => reply(200, { searchedBy: null, candidates: [] }));
    const none = await html({ searched: '1', title: 'x', source: 'discogs' });
    expect(none).toContain('Nothing on Discogs matches');
    expect(none).not.toContain('Data provided by');
    vi.restoreAllMocks();
    signedIn(() => reply(503));
    expect(await html({ searched: '1', title: 'x', source: 'discogs' })).toContain('Discogs is busy right now');
  });

  it('searches both at once, each with its own results and its own trouble', async () => {
    signedIn();
    const one = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      if (new URL(String(input)).pathname.endsWith('/lookup/discogs/search')) return reply(200, { searchedBy: 'artist-title', candidates: [found] });
      return one(input, init);
    });
    const out = await html({ searched: '1', title: 'Moanin', source: 'both' });
    expect(out).toContain(`href="/album/a-1/lookup/${MB}"`);
    expect(out).toContain('href="/album/a-1/lookup/1234567"');
    expect(out).toContain('Found by catalog number on MusicBrainz');
    expect(out).toContain('Found by artist and title on Discogs');
    // Ten MusicBrainz results would otherwise hide Discogs' on a phone.
    expect(out).toContain('href="#on-discogs"');
    expect(out).toContain('id="on-discogs"');
    expect(out).toMatch(/<button(?=[^>]*name="source")[^>]*value="both"/);

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => (
      new URL(String(input)).pathname.endsWith('/lookup/discogs/search') ? reply(503) : one(input, init)));
    const half = await html({ searched: '1', title: 'Moanin', source: 'both' });
    expect(half).toContain('Discogs is busy right now');
    expect(half).toContain(`href="/album/a-1/lookup/${MB}"`);
  });

  it('says a refused token is an admin’s to fix, not a wait', async () => {
    signedIn(() => new Response(JSON.stringify({ data: null, message: 'Discogs refused our token; an admin needs to replace it.', status: 503 }), { status: 503 }));
    expect(await html({ searched: '1', title: 'x', source: 'discogs' })).toContain('an admin needs to replace it');
  });
});
