// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }), redirect: vi.fn() }));

const { default: MemberLookupPage } = await import('./page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const JM = '209ddf15-ee0a-41a1-a1f5-6f4c0409d2ee';
const group = { id: 'ar-1', name: 'The Jazz Messengers', sortName: null, notes: null, musicbrainzId: JM, kind: 'group', albums: [], appearances: [], members: [], memberOf: [] };
const member = (over: object) => ({ musicbrainzId: 'mb-1', name: 'Someone', kind: 'person', beginYear: null, endYear: null, detail: null, match: null, ...over });
const found = { musicbrainzId: JM, name: 'Art Blakey & The Jazz Messengers', members: [
  member({ musicbrainzId: 'mb-bt', name: 'Bobby Timmons', beginYear: 1958, endYear: 1961, detail: 'piano', match: { id: 'ar-bt', name: 'Robert Timmons', kind: 'person', by: 'musicbrainz' } }),
  member({ musicbrainzId: 'mb-lm', name: 'Lee Morgan', beginYear: 1958, endYear: 1961, match: { id: 'ar-lm', name: 'lee morgan', kind: 'unknown', by: 'name' } }),
  member({ musicbrainzId: 'mb-lm', name: 'Lee Morgan', beginYear: 1964, endYear: 1965, match: { id: 'ar-lm', name: 'lee morgan', kind: 'unknown', by: 'name' } }),
  member({ musicbrainzId: 'mb-ws', name: 'Wayne Shorter' }),
] };

const render = async ({ artist = group as unknown, lookup = reply(200, found), search = {} as Record<string, string> } = {}) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/me')) return reply(200, me);
    if (path.endsWith(`/lookup/musicbrainz/artist/${JM}`)) return lookup;
    if (path.endsWith('/artist/ar-1') && artist) return reply(200, artist);
    return reply(404);
  });
  return renderToStaticMarkup(await MemberLookupPage({ params: Promise.resolve({ artistId: 'ar-1' }), searchParams: Promise.resolve(search) }));
};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('/artist/[id]/lookup (#170)', () => {
  beforeEach(() => { stubAppEnv(); auth.mockResolvedValue({ user: { id: 'u-1' } }); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('says for each member whether they’re ours, maybe ours, or a name only', async () => {
    const out = await render();
    expect(text(out)).toContain('Bobby Timmons 1958–1961 · piano is our Robert Timmons');
    expect(out).toContain('href="/artist/ar-bt"');
    expect(text(out)).toContain('Wayne Shorter name only');
    expect(text(out)).toContain('Art Blakey &amp; The Jazz Messengers');
  });

  it('offers a same-name artist once, ticked, however many stints they had', async () => {
    const out = await render();
    expect(out.match(/<input[^>]*name="samePerson"[^>]*>/g)).toEqual([expect.stringContaining('value="mb-lm"')]);
    expect(out).toMatch(/<input[^>]*name="samePerson"[^>]*checked=""/);
    expect(text(out)).toContain('1964–1965');
  });

  it('shows what it replaces only when members are listed now', async () => {
    expect(await render()).not.toContain('Listed now');
    const out = await render({ artist: { ...group, members: [
      { artist: null, memberName: 'Jymie Merritt', memberMusicbrainzId: null, beginYear: 1957, endYear: 1962, detail: 'bass', source: 'manual' },
    ] } });
    expect(text(out)).toContain('Listed now');
    expect(text(out)).toContain('Jymie Merritt | 1957–1962 | bass');
  });

  it.each([
    ['lists no members', reply(200, { ...found, members: [] }), 'lists no members'],
    ['no longer has the artist', reply(404), 'no longer has this artist'],
  ])('has nothing to use when MusicBrainz %s, and says which', async (_case, lookup, message) => {
    const out = await render({ lookup });
    expect(out).toContain(message);
    expect(out).not.toContain('<form');
  });

  it('says so when MusicBrainz is busy', async () => {
    const out = await render({ lookup: reply(503) });
    expect(out).toContain('MusicBrainz is busy');
    expect(out).not.toContain('<form');
  });

  it('explains a refusal from its own table', async () => {
    expect(await render({ search: { error: 'busy' } })).toContain('nothing was saved');
    expect(await render({ search: { error: '<x>' } })).not.toContain('&lt;x&gt;');
  });

  it('404s an artist that isn’t there, a person, or one with no MusicBrainz id', async () => {
    for (const artist of [null, { ...group, kind: 'person' }, { ...group, musicbrainzId: null }]) {
      await expect(render({ artist })).rejects.toThrow('NOT_FOUND');
    }
  });
});
