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

const { default: EditAlbumPage } = await import('./page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const album = {
  id: 'a-1', collectionId: 'c1', title: 'Kind of Blue', format: 'LP', year: 1959, genre: 'Jazz', notes: null, coverImageUrl: null,
  artists: [{ id: 'ar-1', name: 'Miles Davis', sortName: null, notes: null }],
  collection: { id: 'c1', name: 'Vinyl', kind: 'physical' }, copies: [],
  labelId: 'l-col', label: { id: 'l-col', name: 'Columbia' }, catalogNumber: 'CL 1355',
};
const labels = [{ id: 'l-col', name: 'Columbia', abbreviations: [{ id: 'ab-1', abbreviation: 'CL' }] }];
const artists = [{ id: 'ar-1', name: 'Miles Davis', sortName: null, notes: null }, { id: 'ar-2', name: 'Bill Evans', sortName: null, notes: null }];

const signedIn = (routes: Record<string, () => Response> = {}) => {
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (routes[path]) return routes[path]();
    if (path.endsWith('/auth/me')) return reply(200, me);
    if (path.endsWith('/album/a-1')) return reply(200, album);
    if (path.endsWith('/artist')) return reply(200, artists);
    if (path.endsWith('/label')) return reply(200, labels);
    return reply(404);
  });
};
const html = async (error?: string, extra: Record<string, string> = {}) => renderToStaticMarkup(await EditAlbumPage({
  params: Promise.resolve({ albumId: 'a-1' }),
  searchParams: Promise.resolve(error ? { error, ...extra } : extra),
}));

describe('/album/[id]/edit', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('prefills every field and checks the album’s artists', async () => {
    signedIn();
    const out = await html();
    expect(out).toContain('value="Kind of Blue"');
    expect(out).toContain('value="1959"');
    expect(out).toMatch(/<input type="checkbox" name="artistIds" checked="" value="ar-1"\/>/);
    expect(out).toMatch(/<input type="checkbox" name="artistIds" value="ar-2"\/>/);
  });

  it('links to looking the album up on MusicBrainz (#16)', async () => {
    signedIn();
    expect(await html()).toMatch(/<a[^>]*href="\/album\/a-1\/lookup"[^>]*>Look up on MusicBrainz<\/a>/);
  });

  it('keeps delete behind its own disclosure', async () => {
    signedIn();
    expect(await html()).toMatch(/<details[^>]*><summary[^>]*>Delete album<\/summary>/);
  });

  it('404s an album the caller can’t see', async () => {
    signedIn({ '/api/album/a-1': () => reply(404) });
    await expect(html()).rejects.toThrow('NOT_FOUND');
  });

  it('explains why delete was refused', async () => {
    signedIn();
    expect(await html('in-use')).toMatch(/still has copies or want items/);
  });
});

describe('/album/[id]/edit — label and catalog number (#164)', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('prefills the catalog number and checks the album’s label, as two fields', async () => {
    signedIn();
    const out = await html();
    expect(out).toContain('name="catalogNumber" value="CL 1355"');
    expect(out).toContain('name="labelId" checked="" value="l-col"');
  });
});

// #167: the track list as one-per-line text.
describe('/album/[id]/edit — tracks', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('fills the Tracks box with the album’s tracks, one per line', async () => {
    signedIn({ '/api/album/a-1': () => reply(200, { ...album, tracks: [
      { id: 't1', disc: 1, side: 'A', position: 'A1', title: 'So What', lengthMs: 562000, notes: null },
      { id: 't2', disc: 1, side: 'B', position: 'B1', title: 'All Blues', lengthMs: null, notes: 'take 1' },
    ] }) });
    const out = await html();
    expect(out).toMatch(/<textarea name="tracks"[^>]*>A1 So What 9:22\nB1 All Blues \| take 1<\/textarea>/);
  });

  it('carries the text it started with, so an unchanged list is not sent back', async () => {
    signedIn({ '/api/album/a-1': () => reply(200, { ...album, tracks: [
      { id: 't1', disc: 1, side: 'A', position: 'A1', title: 'So What', lengthMs: 562123, notes: null },
    ] }) });
    expect(await html()).toContain('<input type="hidden" name="tracksOriginal" value="A1 So What 9:22"/>');
  });

  it('shows an empty Tracks box for an album with none', async () => {
    signedIn();
    expect(await html()).toMatch(/<textarea name="tracks"[^>]*><\/textarea>/);
  });

  it('names the track line that has no title', async () => {
    signedIn();
    expect(await html('tracks-no-title', { line: '2' })).toContain('Track line 2 has no title');
  });

  it('says how many tracks fit', async () => {
    signedIn();
    expect(await html('tracks-too-many', { line: '201' })).toContain('at most 200 tracks');
  });

  it('ignores a line that is not a number', async () => {
    signedIn();
    const out = await html('tracks-no-title', { line: '<b>x</b>' });
    expect(out).toContain('A track line has no title');
    expect(out).not.toContain('<b>x</b>');
  });
});

describe('/album/[id]/edit — credits (#168)', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });
  const withCredits = {
    ...album,
    tracks: [{ id: 't1', disc: 1, side: 'A', position: 'A1', title: 'So What', lengthMs: null, notes: null }],
    credits: [
      { id: 'c1', trackId: 't1', role: 'performer', detail: 'trumpet', creditedAs: null, source: 'manual', artist: { id: 'ar-1', name: 'Miles Davis' } },
      { id: 'c2', trackId: null, role: 'producer', detail: null, creditedAs: null, source: 'manual', artist: { id: 'ar-2', name: 'Teo Macero' } },
    ],
  };

  it('fills the Credits box, one line each, and carries the text it started with', async () => {
    signedIn({ '/api/album/a-1': () => reply(200, withCredits) });
    const out = await html();
    expect(out).toMatch(/<textarea name="credits"[^>]*>Miles Davis \| performer \| trumpet \| A1\nTeo Macero \| producer<\/textarea>/);
    expect(out).toContain('<input type="hidden" name="creditsOriginal" value="Miles Davis | performer | trumpet | A1\nTeo Macero | producer"/>');
  });

  it('shows an empty Credits box for an album with none', async () => {
    signedIn();
    expect(await html()).toMatch(/<textarea name="credits"[^>]*><\/textarea>/);
  });

  it('names the credit line it could not read', async () => {
    signedIn();
    expect(await html('credits-unknown-artist', { line: '3' })).toContain('Credit line 3 names someone we don’t have');
    expect(await html('credits-bad-role', { line: '<i>' })).toContain('A credit line needs a role');
  });
});
