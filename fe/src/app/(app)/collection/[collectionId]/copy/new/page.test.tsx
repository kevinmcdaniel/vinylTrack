// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
  notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }),
  usePathname: () => '/',
}));

const { default: AddCopyPage } = await import('./page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const collection = { id: 'c1', name: 'Vinyl', kind: 'physical', albumCount: 3 };
const owners = [{ id: 'o-2', name: 'Alex', userId: 'u-2' }, { id: 'o-1', name: 'Kevin', userId: 'u-1' }];
const locations = [{ id: 'l-0', name: 'Basement', kind: 'physical', collectionId: 'c1', parentLocationId: null, parent: null }];
const MB = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
const release = {
  musicbrainzReleaseId: MB, title: 'Moanin’', artistCredit: 'Art Blakey and The Jazz Messengers',
  year: 1958, format: 'LP', genre: 'Jazz', barcode: '0777', catalogNumber: 'BLP 4003',
  label: { name: 'Columbia', match: { id: 'l-col', name: 'Columbia' } },
  artists: [{ name: 'Miles Davis', creditedAs: 'Miles Davis', musicbrainzId: 'mb-m', match: { id: 'ar-1', name: 'Miles Davis' } }],
  coverImageUrl: `https://coverartarchive.org/release/${MB}/front-500`,
  tracks: [{ disc: 1, side: 'A', position: 'A1', title: 'Moanin’', lengthMs: 575000 }],
};
const albums = [{ id: 'a-1', title: 'Kind of Blue', year: 1959, artists: [{ id: 'ar-1', name: 'Miles Davis' }] }];

let releaseReply = () => reply(200, release);
const signedIn = () => {
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/auth/me')) return reply(200, me);
    if (url.pathname.endsWith('/collection/c1')) return reply(200, collection);
    if (url.pathname.endsWith('/source')) return reply(200, [{ id: 's-1', type: 'store', name: 'Vinyl Vault', city: 'Austin', state: 'TX' }]);
    if (url.pathname.endsWith('/owner')) return reply(200, owners);
    if (url.pathname.endsWith('/artist')) return reply(200, [{ id: 'ar-1', name: 'Miles Davis' }]);
    if (url.pathname.endsWith('/label')) return reply(200, [{ id: 'l-col', name: 'Columbia', abbreviations: [] }]);
    if (url.pathname.endsWith('/location') && url.searchParams.get('collectionId') === 'c1') return reply(200, locations);
    if (url.pathname.endsWith('/album') && url.searchParams.get('collectionId') === 'c1') return reply(200, albums);
    if (url.pathname.endsWith(`/lookup/musicbrainz/release/${MB}`)) return releaseReply();
    return reply(404);
  });
};
const html = async (collectionId: string, query: Record<string, string> = {}) => renderToStaticMarkup(await AddCopyPage({
  params: Promise.resolve({ collectionId }),
  searchParams: Promise.resolve(query),
}));

// #123: add a copy from the collection page, picking or creating its album.
describe('/collection/[id]/copy/new', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('renders one form: album choice, then this collection’s copy fields, owner defaulting to yours', async () => {
    signedIn();
    const out = await html('c1');
    expect(out).toContain('Add a copy to Vinyl');
    expect(out).toMatch(/<input type="hidden" name="collectionId" value="c1"\/>/);
    expect(out).toContain('name="albumMode"');
    expect(out).toContain('Basement');
    expect(out).toContain('Vinyl Vault, Austin, TX');
    expect(out).toMatch(/<option value="o-1" selected="">Kevin<\/option>/);
  });

  it('gives a new album a catalog number and a label picker with the family’s labels (#164)', async () => {
    signedIn();
    const out = await html('c1');
    expect(out).toContain('name="catalogNumber"');
    expect(out).toMatch(/name="labelId" value="l-col"/);
    expect(out).toContain('Columbia');
  });

  it('has a separate GET form for searching without JS, and asks for nothing until you search', async () => {
    const fetch = signedIn();
    const out = await html('c1');
    expect(out).toMatch(/<form id="album-search" method="get"/);
    expect(fetch.mock.calls.map(([u]) => new URL(String(u)).pathname)).not.toContain('/api/album');
  });

  it('lists matches for ?q= as album choices', async () => {
    const fetch = signedIn();
    const out = await html('c1', { q: 'kind' });
    expect(out).toContain('Kind of Blue · Miles Davis · 1959');
    const search = fetch.mock.calls.map(([u]) => new URL(String(u))).find((u) => u.pathname === '/api/album')!;
    expect(search.searchParams.get('q')).toBe('kind');
  });

  it('reopens on New album after a refused new album', async () => {
    signedIn();
    const out = await html('c1', { error: 'title', mode: 'new' });
    expect(out).toMatch(/name="albumMode" checked="" value="new"/);
    expect(out).toContain('Give the new album a title.');
  });

  it('shows a fixed message for a known error and never echoes an unknown one', async () => {
    signedIn();
    expect(await html('c1', { error: 'pick-album' })).toContain('Pick an album, or switch to New album.');
    const out = await html('c1', { error: '<b>x</b>' });
    expect(out).not.toContain('<b>x</b>');
    expect(out).toContain('Something went wrong');
  });

  it('404s for a collection you cannot see', async () => {
    signedIn();
    await expect(html('nope')).rejects.toThrow('NOT_FOUND');
  });
});

// #16: New album filled in from a release picked on this collection's lookup.
describe('/collection/[id]/copy/new?mbid=', () => {
  beforeEach(() => { stubAppEnv(); releaseReply = () => reply(200, release); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('opens New album filled in from the release', async () => {
    signedIn();
    const out = await html('c1', { mode: 'new', mbid: MB });
    expect(out).toContain('name="albumTitle" value="Moanin’"');
    expect(out).toContain(`name="musicbrainzReleaseId" value="${MB}"`);
    expect(out).toContain('name="catalogNumber" value="BLP 4003"');
    expect(out).toMatch(/<input type="checkbox" name="artistIds" checked="" value="ar-1"\/>/);
    expect(out).toContain('Filled in from MusicBrainz');
  });

  it('names a self-titled release once', async () => {
    releaseReply = () => reply(200, { ...release, title: release.artistCredit });
    signedIn();
    const out = await html('c1', { mode: 'new', mbid: MB });
    expect(out).toContain('Filled in from MusicBrainz: Art Blakey and The Jazz Messengers.');
  });

  it('links New album to this collection’s lookup', async () => {
    signedIn();
    expect(await html('c1', { mode: 'new' })).toContain('href="/collection/c1/lookup"');
  });

  it.each([
    ['MusicBrainz has no such release', () => reply(404), /couldn’t find that release/],
    ['MusicBrainz is busy', () => reply(503), /MusicBrainz is busy/],
  ])('opens an empty New album, saying so, when %s', async (_label, answer, message) => {
    releaseReply = answer;
    signedIn();
    const out = await html('c1', { mode: 'new', mbid: MB });
    expect(out).toMatch(message);
    expect(out).not.toContain('name="musicbrainzReleaseId"');
  });

  it('ignores an mbid that is not a MusicBrainz id, without calling out', async () => {
    const fetch = signedIn();
    await html('c1', { mode: 'new', mbid: 'nope' });
    expect(fetch.mock.calls.some(([u]) => String(u).includes('/lookup/'))).toBe(false);
  });
});

// #167: a new album's tracks, filled in from the release or typed.
describe('/collection/[id]/copy/new — tracks', () => {
  beforeEach(() => { stubAppEnv(); releaseReply = () => reply(200, release); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('fills the Tracks box from the release', async () => {
    signedIn();
    expect(await html('c1', { mode: 'new', mbid: MB })).toMatch(/<textarea name="tracks"[^>]*>A1 Moanin’ 9:35<\/textarea>/);
  });

  it('names a track line with no title', async () => {
    signedIn();
    expect(await html('c1', { mode: 'new', error: 'tracks-no-title', line: '3' })).toContain('Track line 3 has no title');
  });
});

describe('/collection/[id]/copy/new from a Discogs release (#169)', () => {
  const { musicbrainzReleaseId: _mb, ...rest } = release;
  const theirs = { ...rest, source: 'discogs', discogsReleaseId: '1234567', coverImageUrl: null, matrixRunout: 'BLP-4003-A' };
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('fills in the album and only offers the etching', async () => {
    const fetch = signedIn();
    const others = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (input, init) =>
      (String(input).endsWith('/lookup/discogs/release/1234567') ? reply(200, theirs) : others(input, init)));
    const out = await html('c1', { mode: 'new', discogs: '1234567' });
    expect(out).toContain('Filled in from Discogs');
    expect(out).toMatch(/<input type="hidden" name="discogsReleaseId" value="1234567"\/>/);
    expect(out).not.toContain('name="musicbrainzReleaseId"');
    expect(out).toMatch(/<textarea name="matrixRunout"[^>]*><\/textarea>/);
    expect(out).toMatch(/<input type="checkbox"[^>]* name="matrixLine" value="BLP-4003-A"\/>/);
    expect(out).toContain('BLP-4003-A');
    expect(out).toContain('Data provided by Discogs.');
  });

  // Picked on a confirm screen that had both (#169).
  const fromBoth = async (query: Record<string, string>, discogs: () => Response = () => reply(200, { ...theirs, title: 'Moanin (Mono)', genre: 'Jazz / Hard Bop' })) => {
    releaseReply = () => reply(200, release);
    const fetch = signedIn();
    const others = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (input, init) => (String(input).endsWith('/lookup/discogs/release/1234567') ? discogs() : others(input, init)));
    return html('c1', { mode: 'new', mbid: MB, discogs: '1234567', ...query });
  };

  it('fills in from both, taking only the named fields from Discogs, and keeps both ids', async () => {
    const out = await fromBoth({ from: 'genre,nonsense' });
    expect(out).toContain('Filled in from MusicBrainz and Discogs');
    expect(out).toContain('name="genre" value="Jazz / Hard Bop"');
    expect(out).toContain('name="albumTitle" value="Moanin’"');
    expect(out).toContain(`name="musicbrainzReleaseId" value="${MB}"`);
    expect(out).toContain('name="discogsReleaseId" value="1234567"');
    expect(out).toContain('name="lookupFrom" value="genre"');
    expect(out).toContain('Data provided by Discogs.');
    expect(out).toMatch(/name="matrixLine" value="BLP-4003-A"/);
  });

  it('fills in from MusicBrainz alone when Discogs can’t answer, saying so', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = await fromBoth({ from: 'genre' }, () => reply(503));
    expect(out).toContain('name="albumTitle" value="Moanin’"');
    expect(out).toContain('Discogs is busy right now');
    expect(out).not.toContain('name="discogsReleaseId"');
  });

  it('ignores an id that is not a release number', async () => {
    const fetch = signedIn();
    await html('c1', { mode: 'new', discogs: '../x' });
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/lookup/'))).toBe(false);
  });
});
