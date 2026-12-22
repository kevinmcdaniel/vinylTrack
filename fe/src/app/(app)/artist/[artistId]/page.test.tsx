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
  members: [],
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

  it('lists groups they’re in, with the years and instrument (#170)', async () => {
    const group = { id: 'ar-jm', name: 'The Jazz Messengers' };
    const out = await render({ ...artist, memberOf: [
      { artist: group, beginYear: 1958, endYear: 1961, detail: 'trumpet' },
      { artist: group, beginYear: 1964, endYear: null, detail: null },
    ] });
    expect(out).toContain('>Member of<');
    expect(out).toContain('href="/artist/ar-jm"');
    expect(text(out)).toContain('The Jazz Messengers 1958–1961 · trumpet');
    expect(text(out)).toContain('The Jazz Messengers 1964–');
    expect(out).not.toContain('>Members<');
  });

  it('lists a group’s members, linking only those who are artists of ours', async () => {
    const out = await render({ ...artist, kind: 'group', members: [
      { artist: { id: 'ar-lm', name: 'Lee Morgan' }, memberName: 'Lee Morgan', memberMusicbrainzId: null, beginYear: 1958, endYear: 1961, detail: 'trumpet', source: 'manual' },
      { artist: null, memberName: 'Jymie Merritt', memberMusicbrainzId: null, beginYear: null, endYear: null, detail: null, source: 'manual' },
    ] });
    expect(out).toContain('>Members<');
    expect(out).toContain('href="/artist/ar-lm"');
    expect(text(out)).toContain('Lee Morgan 1958–1961 · trumpet');
    expect(out).toContain('Jymie Merritt');
    expect(out.match(/href="\/artist\/ar-[a-z]+"/g)).toHaveLength(1);
  });

  it('links the member lookup only for a group MusicBrainz knows', async () => {
    const link = 'href="/artist/ar-1/lookup"';
    const mbid = '209ddf15-ee0a-41a1-a1f5-6f4c0409d2ee';
    expect(await render({ ...artist, kind: 'group', musicbrainzId: mbid })).toContain(link);
    // The album lookup adds a band without a kind, so not set counts.
    expect(await render({ ...artist, kind: 'unknown', musicbrainzId: mbid })).toContain(link);
    expect(await render({ ...artist, kind: 'person', musicbrainzId: mbid })).not.toContain(link);
    expect(await render({ ...artist, kind: 'group', musicbrainzId: null })).not.toContain(link);
  });

  it('links its edit page', async () => {
    expect(await render(artist)).toContain('href="/artist/ar-1/edit"');
  });
});
