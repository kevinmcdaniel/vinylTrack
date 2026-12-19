// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }), redirect: vi.fn() }));

const { default: ArtistPage } = await import('./page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const vinyl = { id: 'c1', name: 'Vinyl' };
const artist = {
  id: 'ar-1', name: 'Lee Morgan', sortName: null, notes: null, musicbrainzId: null, kind: 'person',
  albums: [{ id: 'a-side', title: 'The Sidewinder', format: 'LP', year: 1964, collection: vinyl, artists: [] }],
  appearances: [{
    album: { id: 'a-moan', title: 'Moanin’', format: 'LP', year: 1958, collection: vinyl },
    roles: [
      { role: 'performer', detail: 'trumpet', tracks: [] },
      { role: 'composer', detail: null, tracks: ['A2'] },
      { role: 'engineer', detail: 'mixing', tracks: ['B1', 'B2'] },
    ],
  }],
  memberOf: [],
};

const render = async (data: unknown) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/me')) return reply(200, me);
    if (path.endsWith('/artist/ar-1')) return reply(200, data);
    return reply(404);
  });
  return renderToStaticMarkup(await ArtistPage({ params: Promise.resolve({ artistId: 'ar-1' }) }));
};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('/artist/[id] (#168)', () => {
  beforeEach(() => { stubAppEnv(); auth.mockResolvedValue({ user: { id: 'u-1' } }); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('lists what they led, then what they appear on, each album linking its page', async () => {
    const out = await render(artist);
    expect(out).toContain('>Leader<');
    expect(out).toContain('>Appears on<');
    expect(out.indexOf('The Sidewinder')).toBeLessThan(out.indexOf('Moanin’'));
    expect(out).toContain('href="/album/a-moan"');
    expect(out).toContain('href="/album/a-side"');
  });

  it('says each role, its detail and its tracks', async () => {
    expect(text(await render(artist))).toContain('trumpet · Composer (A2) · Engineer — mixing (B1, B2)');
  });

  it('shows only Appears on for a sideman who led nothing', async () => {
    const out = await render({ ...artist, albums: [] });
    expect(out).not.toContain('>Leader<');
    expect(out).toContain('>Appears on<');
    expect(out).not.toContain('Nothing by');
  });

  it('says so when there is nothing at all, and shows no Member of until there are groups', async () => {
    const out = await render({ ...artist, albums: [], appearances: [] });
    expect(out).toContain('Nothing by Lee Morgan');
    expect(out).not.toContain('Member of');
  });

  it('lists groups they’re in when there are some (#170)', async () => {
    const out = await render({ ...artist, memberOf: [{ id: 'ar-jm', name: 'The Jazz Messengers' }] });
    expect(out).toContain('>Member of<');
    expect(out).toContain('href="/artist/ar-jm"');
  });
});
