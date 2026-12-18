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
