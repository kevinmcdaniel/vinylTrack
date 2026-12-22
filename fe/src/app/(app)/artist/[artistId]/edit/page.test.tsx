// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }), redirect: vi.fn() }));

const { default: EditArtistPage } = await import('./page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const group = {
  id: 'ar-1', name: 'The Jazz Messengers', sortName: 'Jazz Messengers, The', notes: 'Blakey’s band', musicbrainzId: null, kind: 'group',
  albums: [], appearances: [], memberOf: [],
  members: [{ artist: null, memberName: 'Bobby Timmons', memberMusicbrainzId: null, beginYear: 1958, endYear: 1961, detail: 'piano', source: 'manual' }],
};
const render = async (data: unknown, search: Record<string, string> = {}) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/me')) return reply(200, me);
    if (path.endsWith('/artist/ar-1') && data) return reply(200, data);
    return reply(404);
  });
  return renderToStaticMarkup(await EditArtistPage({ params: Promise.resolve({ artistId: 'ar-1' }), searchParams: Promise.resolve(search) }));
};

describe('/artist/[id]/edit (#170)', () => {
  beforeEach(() => { stubAppEnv(); auth.mockResolvedValue({ user: { id: 'u-1' } }); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

  it('fills in the fields and the members box, with the text it started with', async () => {
    const out = await render(group);
    expect(out).toContain('value="The Jazz Messengers"');
    expect(out).toContain('value="Jazz Messengers, The"');
    expect(out).toMatch(/<option value="group" selected="">/);
    expect(out).toContain('Blakey’s band</textarea>');
    expect(out).toContain('Bobby Timmons | 1958–1961 | piano</textarea>');
    expect(out).toContain('name="membersOriginal" value="Bobby Timmons | 1958–1961 | piano"');
    expect(out).toContain('href="/artist/ar-1"');
  });

  it('has no members box for a person, and says how to get one', async () => {
    const out = await render({ ...group, kind: 'person', members: [] });
    expect(out).not.toContain('name="members"');
    expect(out).toContain('set the kind to Group');
  });

  it('explains a refused line, reading the number back only as digits', async () => {
    expect(await render(group, { error: 'members-bad-years', line: '2' })).toContain('Member line 2');
    expect(await render(group, { error: 'members-bad-years', line: '<x>' })).toContain('A member line');
    expect(await render(group, { error: 'name' })).toContain('needs a name');
  });

  it('404s an artist that isn’t there', async () => {
    await expect(render(null)).rejects.toThrow('NOT_FOUND');
  });
});
