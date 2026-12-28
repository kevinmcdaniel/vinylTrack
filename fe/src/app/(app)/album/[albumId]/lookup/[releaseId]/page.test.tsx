// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

// The confirm screen for one MusicBrainz match (#16): each differing field
// beside the album's own, with a checkbox; blanks start ticked.

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
  notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }),
}));

const { default: ConfirmLookupPage } = await import('./page');

const MB = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const album = {
  id: 'a-1', collectionId: 'c1', title: 'Moanin', format: 'LP', year: null, genre: null, notes: null, coverImageUrl: null,
  artists: [], collection: { id: 'c1', name: 'Vinyl', kind: 'physical' }, copies: [],
  labelId: null, label: null, catalogNumber: null, musicbrainzReleaseId: null, barcode: null,
};
const release = {
  musicbrainzReleaseId: MB, title: 'Art Blakey and The Jazz Messengers', artistCredit: 'Art Blakey and The Jazz Messengers',
  year: 1958, format: 'LP', genre: 'Jazz', barcode: null, catalogNumber: 'BLP 4003',
  label: { name: 'Blue Note', match: null },
  artists: [{ name: 'Art Blakey & The Jazz Messengers', creditedAs: 'Art Blakey and The Jazz Messengers', musicbrainzId: 'mb-a', match: { id: 'ar-1', name: 'Art Blakey & The Jazz Messengers' } }],
  coverImageUrl: `https://coverartarchive.org/release/${MB}/front-500`,
  tracks: [
    { disc: 1, side: 'A', position: 'A1', title: 'Moanin’', lengthMs: 575000 },
    { disc: 1, side: 'B', position: 'B1', title: 'Blues March', lengthMs: 377000 },
  ],
  people: [] as unknown[],
  credits: [] as unknown[],
};

const signedIn = (releaseReply: () => Response = () => reply(200, release)) => {
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/me')) return reply(200, me);
    if (path.endsWith('/album/a-1')) return reply(200, album);
    if (path.endsWith(`/lookup/musicbrainz/release/${MB}`)) return releaseReply();
    return reply(404);
  });
};
const html = async (query: Record<string, string> = {}) => renderToStaticMarkup(await ConfirmLookupPage({
  params: Promise.resolve({ albumId: 'a-1', releaseId: MB }),
  searchParams: Promise.resolve(query),
}));

describe('/album/[id]/lookup/[releaseId]', () => {
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('ticks fields the album has blank and leaves the ones it has unticked', async () => {
    signedIn();
    const out = await html();
    expect(out).toMatch(/<input type="checkbox" name="apply" checked="" value="year"\/>/);
    expect(out).toMatch(/<input type="checkbox" name="apply" value="title"\/>/);
    // Same format on both sides: nothing to offer.
    expect(out).not.toContain('value="format"');
  });

  it('says what the label and artists would do', async () => {
    signedIn();
    const out = await html();
    expect(out).toContain('will add Blue Note');
    expect(out).toContain('matches Art Blakey &amp; The Jazz Messengers');
  });

  it('carries the incoming values for the action, artists in order', async () => {
    signedIn();
    const out = await html();
    expect(out).toContain('name="albumId" value="a-1"');
    expect(out).toContain(`name="musicbrainzReleaseId" value="${MB}"`);
    expect(out).toContain('name="in_year" value="1958"');
    expect(out).toContain('name="in_labelName" value="Blue Note"');
    expect(out).toContain('name="in_labelId" value=""');
    expect(out).toContain('name="in_artistName" value="Art Blakey &amp; The Jazz Messengers"');
    expect(out).toContain('name="in_artistId" value="ar-1"');
  });

  it('shows the incoming cover', async () => {
    signedIn();
    expect(await html()).toContain(`src="https://coverartarchive.org/release/${MB}/front-500"`);
  });

  it('explains a refusal from the last try', async () => {
    signedIn();
    expect(await html({ error: 'nothing' })).toMatch(/Tick at least one field/);
  });

  it('404s a release MusicBrainz doesn’t have', async () => {
    signedIn(() => reply(404));
    await expect(html()).rejects.toThrow('NOT_FOUND');
  });

  it('says MusicBrainz is busy on a 503', async () => {
    signedIn(() => reply(503));
    expect(await html()).toMatch(/MusicBrainz is busy/);
  });

  it('offers the release’s tracks, carrying them as one-per-line text (#167)', async () => {
    signedIn();
    const out = await html();
    expect(out).toMatch(/<input type="checkbox" name="apply" checked="" value="tracks"\/>/);
    expect(out).toContain('2 tracks');
    expect(out).toContain('name="in_tracks" value="A1 Moanin’ 9:35\nB1 Blues March 6:17"');
    expect(out).toContain('A1 Moanin’ 9:35');
  });

  it('offers the personnel, with a ticked “same person” box for a name-only match (#168)', async () => {
    signedIn(() => reply(200, {
      ...release,
      people: [
        { musicbrainzId: 'mb-g', name: 'Benny Golson', kind: 'person', match: { id: 'ar-g', name: 'benny golson', by: 'name' } },
        { musicbrainzId: 'mb-m', name: 'Lee Morgan', kind: 'person', match: { id: 'ar-m', name: 'Lee Morgan', by: 'musicbrainz' } },
        { musicbrainzId: 'mb-j', name: 'Jymie Merritt', kind: 'person', match: null },
      ],
      credits: [
        { musicbrainzId: 'mb-g', role: 'composer', detail: null, creditedAs: null, track: 1 },
        { musicbrainzId: 'mb-m', role: 'performer', detail: 'trumpet', creditedAs: null, track: 0 },
        { musicbrainzId: 'mb-j', role: 'performer', detail: 'double bass', creditedAs: null, track: 0 },
      ],
    }));
    const out = await html();
    expect(out).toMatch(/name="apply" checked="" value="credits"/);
    expect(out).toContain('Personnel');
    expect(out).toContain('will add 1: Jymie Merritt');
    expect(out).toMatch(/<input type="checkbox" name="samePerson" checked="" value="mb-g"\/>/);
    expect(out.replace(/<[^>]+>/g, '')).toContain('Benny Golson is our benny golson');
    expect(out).not.toMatch(/name="samePerson" value="mb-m"/);
  });

  it('explains personnel on tracks the album lacks', async () => {
    signedIn();
    expect(await html({ error: 'credits-tracks' })).toContain('tick Tracks too');
    expect(await html({ error: 'credits-skipped' })).toContain('didn’t send the personnel');
  });

  it('says when MusicBrainz couldn’t send the personnel', async () => {
    signedIn(() => reply(200, { ...release, personnelSkipped: true }));
    expect(await html()).toContain('MusicBrainz didn’t send the personnel this time');
  });
});

describe('/album/[id]/lookup/[releaseId] from Discogs (#169)', () => {
  const { musicbrainzReleaseId: _mb, ...rest } = release;
  const theirs = {
    ...rest, source: 'discogs', discogsReleaseId: '1234567', genre: 'Jazz / Hard Bop', coverImageUrl: null,
    artists: [{ name: 'Art Blakey', creditedAs: 'Art Blakey', match: null }], matrixRunout: 'BLP-4003-A',
  };
  const page = async (over: object = {}) => {
    auth.mockResolvedValue({ user: { id: 'u-1' } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/me')) return reply(200, me);
      if (path.endsWith('/album/a-1')) return reply(200, album);
      if (path.endsWith('/lookup/discogs/release/1234567')) return reply(200, { ...theirs, ...over });
      return reply(404);
    });
    return renderToStaticMarkup(await ConfirmLookupPage({
      params: Promise.resolve({ albumId: 'a-1', releaseId: '1234567' }), searchParams: Promise.resolve({}),
    }));
  };
  beforeEach(() => stubAppEnv());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('names Discogs, carries its id and credits it', async () => {
    const out = await page();
    expect(out).toMatch(/<input type="hidden" name="discogsReleaseId" value="1234567"\/>/);
    expect(out).not.toContain('name="musicbrainzReleaseId"');
    expect(out).not.toContain('>MusicBrainz<');
    expect(out).toContain('Jazz / Hard Bop');
    expect(out).toContain('Data provided by Discogs.');
    expect(out).toContain('href="/album/a-1/lookup?source=discogs"');
  });

  const credited = {
    people: [{ discogsId: '12', name: 'Benny Golson', kind: 'unknown', match: { id: 'ar-g', name: 'benny golson', kind: 'unknown', by: 'name' } }],
    credits: [{ discogsId: '12', role: 'performer', detail: 'tenor saxophone', creditedAs: null, track: null }],
  };
  it('offers its personnel, asking about a name-only match', async () => {
    const out = await page({ ...credited, creditsLeftOut: 0 });
    expect(out).toContain('1 credit · 1 person');
    expect(out).toMatch(/<input type="checkbox" name="samePerson" checked="" value="12"\/>/);
    expect(out).not.toContain('left out');
  });

  it('says when some credits named tracks the release doesn’t list', async () => {
    expect(await page({ ...credited, creditsLeftOut: 2 })).toContain('2 credits name tracks Discogs doesn’t list here, so those tracks were left out.');
  });
});

describe('/album/[id]/lookup/[releaseId] when MusicBrainz links Discogs (#169)', () => {
  const { musicbrainzReleaseId: _mb, ...rest } = release;
  const theirs = { ...rest, source: 'discogs', discogsReleaseId: '1234567', genre: 'Jazz / Hard Bop', barcode: '0777', coverImageUrl: null };
  const page = async (discogs: () => Response = () => reply(200, theirs)) => {
    auth.mockResolvedValue({ user: { id: 'u-1' } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/me')) return reply(200, me);
      if (path.endsWith('/album/a-1')) return reply(200, album);
      if (path.endsWith(`/lookup/musicbrainz/release/${MB}`)) return reply(200, { ...release, source: 'musicbrainz', linkedDiscogsId: '1234567' });
      if (path.endsWith('/lookup/discogs/release/1234567')) return discogs();
      return reply(404);
    });
    return html();
  };
  beforeEach(() => { stubAppEnv(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('shows both values with a radio where they differ, starting on neither', async () => {
    const out = await page();
    expect(out).toMatch(/<input type="radio" name="from_genre" checked="" value=""\/>/);
    expect(out).toMatch(/<input type="radio" name="from_genre" value="musicbrainz"\/>/);
    expect(out).toMatch(/<input type="radio" name="from_genre" value="discogs"\/>/);
    expect(out).toContain('Leave blank');
  });

  it('keeps a tick box where there is one value, naming where it is from', async () => {
    const out = await page();
    expect(out).toMatch(/<input type="checkbox" name="from_barcode" checked="" value="discogs"\/>/);
    expect(out).toMatch(/<input type="checkbox" name="from_year" checked="" value="musicbrainz"\/>/);
    expect(out).toMatch(/<input type="checkbox" name="from_title" value="musicbrainz"\/>/);
  });

  it('says when both sources have the same', async () => {
    expect((await page()).replace(/<[^>]+>/g, '|')).toMatch(/Both\|+1958/);
  });

  it('carries both ids and both sets of values, and credits Discogs', async () => {
    const out = await page();
    expect(out).toContain(`name="musicbrainzReleaseId" value="${MB}"`);
    expect(out).toContain('name="discogsReleaseId" value="1234567"');
    expect(out).toContain('name="in_genre" value="Jazz"');
    expect(out).toContain('name="dc_genre" value="Jazz / Hard Bop"');
    expect(out).toContain('Data provided by Discogs.');
  });

  it.each([[503, 'Discogs is busy right now'], [404, 'Discogs no longer has']])('goes on with MusicBrainz alone on a %i from Discogs, saying so', async (status, line) => {
    const out = await page(() => reply(status));
    expect(out).toContain(line);
    expect(out).toMatch(/name="apply" checked="" value="year"/);
    expect(out).not.toContain('name="discogsReleaseId"');
    expect(console.warn).toHaveBeenCalled();
  });
});
