// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

// The confirm screen for a new album from add-copy (#16): what MusicBrainz
// has, and a ticked box for each label or artist we'd have to add.

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
  notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }),
}));

const { default: ConfirmNewAlbumPage } = await import('./page');

const MB = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const collection = { id: 'c1', name: 'Vinyl', kind: 'physical', notes: null, owner: { id: 'u-1', name: 'Kevin' } };
const release = {
  musicbrainzReleaseId: MB, title: 'Moanin’', artistCredit: 'Art Blakey and The Jazz Messengers',
  year: 1958, format: 'LP', genre: 'Jazz', barcode: '0777', catalogNumber: 'BLP 4003',
  label: { name: 'Blue Note', match: null },
  artists: [
    { name: 'Art Blakey & The Jazz Messengers', creditedAs: 'Art Blakey and The Jazz Messengers', musicbrainzId: 'mb-a', match: { id: 'ar-1', name: 'Art Blakey & The Jazz Messengers' } },
    { name: 'Lee Morgan', creditedAs: 'Lee Morgan', musicbrainzId: 'mb-l', match: null },
  ],
  coverImageUrl: `https://coverartarchive.org/release/${MB}/front-500`,
};

const signedIn = (releaseReply: () => Response = () => reply(200, release)) => {
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/me')) return reply(200, me);
    if (path.endsWith('/collection/c1')) return reply(200, collection);
    if (path.endsWith(`/lookup/musicbrainz/release/${MB}`)) return releaseReply();
    return reply(404);
  });
};
const html = async (query: Record<string, string> = {}) => renderToStaticMarkup(await ConfirmNewAlbumPage({
  params: Promise.resolve({ collectionId: 'c1', releaseId: MB }),
  searchParams: Promise.resolve(query),
}));

describe('/collection/[id]/lookup/[releaseId]', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('shows what MusicBrainz has for the new album, cover included', async () => {
    signedIn();
    const out = await html();
    expect(out).toContain('Moanin’');
    expect(out).toContain('LP · 1958 · Jazz');
    expect(out).toContain('Blue Note · BLP 4003');
    expect(out).toContain('0777');
    expect(out).toContain(`src="https://coverartarchive.org/release/${MB}/front-500"`);
  });

  it('ticks adding a label or artist we don’t have, and only says “matches” for ones we do', async () => {
    signedIn();
    const out = await html();
    expect(out).toMatch(/<input type="checkbox" name="addLabel" checked="" value="1"\/>/);
    expect(out).toMatch(/<input type="checkbox" name="addArtist" checked="" value="Lee Morgan"\/>/);
    expect(out).not.toContain('value="Art Blakey &amp; The Jazz Messengers"');
    expect(out).toContain('matches Art Blakey &amp; The Jazz Messengers');
    expect(out).toContain('name="labelName" value="Blue Note"');
  });

  it('carries the collection and release for the action', async () => {
    signedIn();
    const out = await html();
    expect(out).toContain('name="collectionId" value="c1"');
    expect(out).toContain(`name="musicbrainzReleaseId" value="${MB}"`);
    expect(out).toContain('Use this release');
  });

  it('explains a refusal', async () => {
    signedIn();
    expect(await html({ error: 'invalid' })).toMatch(/couldn’t be added/);
  });

  it('404s a release MusicBrainz doesn’t have', async () => {
    signedIn(() => reply(404));
    await expect(html()).rejects.toThrow('NOT_FOUND');
  });

  it('says MusicBrainz is busy on a 503', async () => {
    signedIn(() => reply(503));
    expect(await html()).toMatch(/MusicBrainz is busy/);
  });
});

describe('/collection/[id]/lookup/[releaseId] when MusicBrainz links Discogs (#169)', () => {
  const { musicbrainzReleaseId: _mb, ...rest } = release;
  const linked = { ...release, source: 'musicbrainz', barcode: null, linkedDiscogsId: '1234567', tracks: [], people: [], credits: [] };
  const theirs = {
    ...rest, source: 'discogs', discogsReleaseId: '1234567', genre: 'Jazz / Hard Bop', barcode: '0888', coverImageUrl: null, tracks: [], people: [], credits: [],
    label: { name: 'Blue Note Records', match: null },
  };
  const page = async (discogs: () => Response = () => reply(200, theirs)) => {
    signedIn(() => reply(200, linked));
    const one = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => (String(input).endsWith('/lookup/discogs/release/1234567') ? discogs() : one(input, init)));
    return html();
  };
  beforeEach(() => { stubAppEnv(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('asks only about what differs, starting on MusicBrainz, and fills its gaps from Discogs', async () => {
    const out = await page();
    expect(out).toMatch(/<input type="radio" name="from_genre" checked="" value="musicbrainz"\/>/);
    expect(out).toMatch(/<input type="radio" name="from_genre" value="discogs"\/>/);
    expect(out).not.toContain('from_year');
    expect(out).toContain('Barcode 0888');
    expect(out).toContain('Data provided by Discogs.');
  });

  it('lets the label go with the pick, adding whichever we lack', async () => {
    const out = await page();
    expect(out).toMatch(/<input type="radio" name="from_label" value="discogs"\/>/);
    expect(out).toContain('will add Blue Note Records');
    expect(out).toMatch(/<input type="hidden" name="dc_addLabel" value="1"\/>/);
    expect(out).toContain('name="dc_labelName" value="Blue Note Records"');
    // The artists agree, so they keep their ordinary boxes.
    expect(out).toMatch(/<input type="checkbox" name="addArtist" checked="" value="Lee Morgan"\/>/);
  });

  it('lists both sets of tracks, since a count alone can’t be chosen between', async () => {
    const t = (title: string) => [{ disc: 1, side: 'A', position: 'A1', title, lengthMs: 575000 }];
    linked.tracks = t('Moanin’') as never[];
    try {
      const out = await page(() => reply(200, { ...theirs, tracks: t('Moanin (Take 2)') }));
      expect(out).toContain('A1 Moanin’ 9:35');
      expect(out).toContain('A1 Moanin (Take 2) 9:35');
    } finally { linked.tracks = []; }
  });

  it('goes on with MusicBrainz alone when Discogs can’t answer', async () => {
    const out = await page(() => reply(503));
    expect(out).toContain('Discogs is busy right now');
    expect(out).not.toContain('from_genre');
    expect(out).not.toContain('name="discogsReleaseId"');
  });
});
