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

const { default: AlbumPage } = await import('./page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const album = {
  id: 'a-1', collectionId: 'c1', title: 'Kind of Blue', format: 'LP', year: 1959, genre: 'Jazz', notes: null, coverImageUrl: null,
  artists: [], collection: { id: 'c1', name: 'Vinyl', kind: 'physical' },
  copies: [{
    id: 'cp-1', albumId: 'a-1', locationId: 'l-1',
    location: { id: 'l-1', name: 'Shelf 3', kind: 'physical', collectionId: 'c1', parentLocationId: null, parent: null },
    ownerId: 'o-1', owner: { id: 'o-1', name: 'Kevin' }, sourceId: null, source: null, dateAcquired: null, price: null, condition: null, notes: null,
  }],
};

describe('/album/[id]', () => {
  beforeEach(() => {
    stubAppEnv();
    auth.mockResolvedValue({ user: { id: 'u-1' } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/me')) return reply(200, me);
      if (path.endsWith('/album/a-1')) return reply(200, album);
      return reply(404);
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('links to editing this album', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({}) }));
    expect(out).toContain('href="/album/a-1/edit"');
  });

  // The album's own data is one card, apart from its copies (#18).
  it('puts the title and Edit in the album card, and the copies outside it', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({}) }));
    const card = out.match(/<article[^>]*bg-surface[^>]*>[\s\S]*?<\/article>/)?.[0] ?? '';
    expect(card).toContain('Kind of Blue');
    expect(card).toContain('href="/album/a-1/edit"');
    expect(card).not.toContain('href="/copy/cp-1/edit"');
  });

  it('links to adding a copy, and to editing each one', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({}) }));
    expect(out).toContain('href="/album/a-1/copy/new"');
    expect(out).toContain('href="/copy/cp-1/edit"');
  });

  // #8: wanting a record you're looking at shouldn't mean finding it again in a picker.
  it('links to wanting this album, preselected', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({}) }));
    expect(out).toContain('href="/wants/new?collectionId=c1&amp;albumId=a-1"');
  });

  // #8 task 3: after Found it, say what just happened, naming the new copy.
  it('confirms a found want, naming where the new copy went', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({ found: 'cp-1' }) }));
    expect(out).toMatch(/role="status"[^>]*>[^<]*Found it/);
    expect(out).toContain('added Kevin’s copy: Shelf 3');
  });

  it('says nothing for a found id that is not one of its copies', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({ found: 'other' }) }));
    expect(out).not.toContain('Found it');
  });

  // #123: after Add copy from the collection page, the same kind of notice.
  it('confirms an added copy, naming where it went', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({ added: 'cp-1' }) }));
    expect(out).toMatch(/role="status"[^>]*>[^<]*Added Kevin’s copy: Shelf 3/);
    expect(out).not.toContain('off the want list');
  });

  it('says nothing for an added id that is not one of its copies', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({ added: 'other' }) }));
    expect(out).not.toContain('Added');
  });

  it('confirms a MusicBrainz lookup was applied (#16)', async () => {
    const out = renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({ 'looked-up': '1' }) }));
    expect(out).toMatch(/role="status"[^>]*>[^<]*Updated from MusicBrainz/);
  });
});

// #164: label and catalog number, two separate fields, shown together when set.
describe('/album/[id] — label and catalog number', () => {
  const page = async (fields: Record<string, unknown>) => {
    stubAppEnv();
    auth.mockResolvedValue({ user: { id: 'u-1' } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/me')) return reply(200, me);
      if (path.endsWith('/album/a-1')) return reply(200, { ...album, ...fields });
      return reply(404);
    });
    return renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({}) }));
  };
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it.each([
    ['both', { label: { id: 'l-1', name: 'Columbia' }, catalogNumber: 'CL 1355' }, 'Columbia · CL 1355'],
    ['the label alone', { label: { id: 'l-1', name: 'Columbia' }, catalogNumber: null }, 'Columbia'],
    ['the catalog number alone', { label: null, catalogNumber: '84003' }, '84003'],
  ])('shows %s', async (_case, fields, text) => {
    expect(await page(fields)).toContain(`>${text}<`);
  });

  it('shows no label line for neither', async () => {
    expect(await page({ label: null, catalogNumber: null })).not.toContain('data-label-line');
  });
});

// #167: the album's track list, grouped by side, hidden when there is none.
describe('/album/[id] — tracks', () => {
  const tr = (id: string, side: string | null, position: string | null, title: string, lengthMs: number | null, disc = 1) =>
    ({ id, disc, side, position, title, lengthMs, notes: null });
  const render = async (tracks: unknown[]) => {
    stubAppEnv();
    auth.mockResolvedValue({ user: { id: 'u-1' } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/me')) return reply(200, me);
      if (path.endsWith('/album/a-1')) return reply(200, { ...album, tracks });
      return reply(404);
    });
    return renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({}) }));
  };
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('lists the tracks by side, each with its position and length', async () => {
    const out = await render([
      tr('t1', 'A', 'A1', 'So What', 562000),
      tr('t2', 'B', 'B1', 'All Blues', null),
    ]);
    expect(out).toMatch(/>6 tracks<|>2 tracks</);
    expect(out).toContain('Side A');
    expect(out).toContain('Side B');
    expect(out).toMatch(/A1<\/span><span[^>]*>So What<\/span><span[^>]*>9:22</);
    expect(out).toMatch(/B1<\/span><span[^>]*>All Blues<\/span><span[^>]*><\/span>/);
    expect(out.indexOf('Side A')).toBeLessThan(out.indexOf('Side B'));
  });

  it('shows one track as “1 track”', async () => {
    expect(await render([tr('t1', null, '1', 'Solo', 1000)])).toContain('>1 track<');
  });

  it('shows no Tracks section without tracks', async () => {
    expect(await render([])).not.toMatch(/\btracks?</);
  });
});

describe('/album/[id] — personnel (#168)', () => {
  const tr = (id: string, position: string, title: string) => ({ id, disc: 1, side: position[0], position, title, lengthMs: null, notes: null });
  const tracks = [tr('t1', 'A1', 'Moanin’'), tr('t2', 'A2', 'Are You Real?'), tr('t3', 'B1', 'Blues March')];
  let n = 0;
  const cr = (name: string, role: string, detail: string | null, trackId: string | null) =>
    ({ id: `c${n++}`, trackId, role, detail, creditedAs: null, source: 'musicbrainz', artist: { id: `ar-${name.replace(/\W/g, '')}`, name } });
  const render = async (credits: unknown[]) => {
    stubAppEnv();
    auth.mockResolvedValue({ user: { id: 'u-1' } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/me')) return reply(200, me);
      if (path.endsWith('/album/a-1')) return reply(200, { ...album, tracks, credits });
      return reply(404);
    });
    return renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve({}) }));
  };
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('shows the line-up once, each name linking its artist page', async () => {
    const out = await render([
      ...tracks.map((t) => cr('Lee Morgan', 'performer', 'trumpet', t.id)),
      ...tracks.map((t) => cr('Art Blakey', 'performer', 'drums', t.id)),
    ]);
    expect(out).toContain('>Personnel<');
    expect(out.match(/Lee Morgan</g)).toHaveLength(1);
    expect(out).toMatch(/href="\/artist\/ar-LeeMorgan"[^>]*>Lee Morgan<\/a> — trumpet/);
    expect(out.indexOf('Lee Morgan')).toBeLessThan(out.indexOf('Art Blakey'));
  });

  it('names what a track adds, and who sits it out', async () => {
    const out = await render([
      ...tracks.map((t) => cr('Lee Morgan', 'performer', 'trumpet', t.id)),
      cr('Bobby Timmons', 'performer', 'piano', 't1'), cr('Bobby Timmons', 'performer', 'piano', 't2'),
      cr('Curtis Fuller', 'performer', 'trombone', 't3'),
    ]);
    expect(out).toMatch(/B1:.*\+ .*Curtis Fuller<\/a> — trombone.*without .*Bobby Timmons/);
  });

  it('lists producer and engineer under the line-up, with their detail', async () => {
    const out = await render([
      cr('Lee Morgan', 'performer', 'trumpet', null),
      cr('Alfred Lion', 'producer', null, null),
      cr('Rudy Van Gelder', 'engineer', 'recording', null),
    ]);
    expect(out).toMatch(/Producer.*Alfred Lion/);
    expect(out).toMatch(/Engineer.*Rudy Van Gelder<\/a> — recording/);
    expect(out.indexOf('Lee Morgan')).toBeLessThan(out.indexOf('Alfred Lion'));
  });

  it('puts a track’s writers on its row', async () => {
    const out = await render([cr('Bobby Timmons', 'composer', null, 't1'), cr('Johnny Mercer', 'lyricist', null, 't1')]);
    expect(out.replace(/<[^>]+>/g, '')).toContain('Moanin’ (Bobby Timmons, Johnny Mercer)');
    expect(out).toMatch(/href="\/artist\/ar-BobbyTimmons"[^>]*>Bobby Timmons<\/a>/);
    expect(out).not.toContain('>Personnel<');
  });

  it('shows no Personnel section without credits', async () => {
    expect(await render([])).not.toContain('>Personnel<');
  });
});

// #169: Discogs' terms ask for the credit wherever its data shows; and the
// etching is a copy's, so it sits on the copy.
describe('/album/[id] with a Discogs release', () => {
  const page = async (over: object, query: Record<string, string> = {}) => {
    stubAppEnv();
    auth.mockResolvedValue({ user: { id: 'u-1' } });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      (new URL(String(input)).pathname.endsWith('/auth/me') ? reply(200, me) : reply(200, { ...album, ...over })));
    return renderToStaticMarkup(await AlbumPage({ params: Promise.resolve({ albumId: 'a-1' }), searchParams: Promise.resolve(query) }));
  };
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('credits Discogs with a link to the release, and only then', async () => {
    expect(await page({ discogsReleaseId: '1234567' }, { 'looked-up': 'both' })).toContain('Updated from MusicBrainz and Discogs.');
    const out = await page({ discogsReleaseId: '1234567' }, { 'looked-up': 'discogs' });
    expect(out).toMatch(/<a href="https:\/\/www\.discogs\.com\/release\/1234567"[^>]*>Data provided by Discogs\.<\/a>/);
    expect(out).toContain('Updated from Discogs.');
    expect(await page({})).not.toContain('Discogs');
  });

  it('shows a copy’s matrix / runout', async () => {
    expect(await page({ copies: [{ ...album.copies[0], matrixRunout: 'A: XY-1' }] })).toContain('A: XY-1');
  });
});
