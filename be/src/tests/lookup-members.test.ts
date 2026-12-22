import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { T, cleanupTestData, authHeader } from './setup.js';
import { UpstreamError } from '../common/errorHandler.js';
import type * as Musicbrainz from '../common/musicbrainz.js';
import type { MbArtist } from '../service/lookup.js';

// GET /api/lookup/musicbrainz/artist/:id (#170): a group's members as
// MusicBrainz has them, each with ours it matches. Reads only; the client is a
// fake, as in lookup.test.ts.

const get = vi.fn<(path: string, params?: Record<string, string>) => Promise<unknown>>();
vi.mock('../common/musicbrainz.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Musicbrainz>()),
  musicbrainz: () => ({ get }),
}));

const { default: app } = await import('../app.js');
const { prisma } = await import('../database.js');
const { toGroupMembers } = await import('../service/lookup.js');

const MESSENGERS: MbArtist = JSON.parse(
  readFileSync(new URL('./fixtures/musicbrainz/artist-jazz-messengers.json', import.meta.url), 'utf8'),
);
const JM = '209ddf15-ee0a-41a1-a1f5-6f4c0409d2ee';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const relation = (over: Record<string, unknown> = {}, artist: Record<string, unknown> = {}) => ({
  type: 'member of band', 'target-type': 'artist', direction: 'backward', begin: null, end: null, attributes: [],
  artist: { id: id(1), name: 'Someone', type: 'Person', ...artist }, ...over,
});
const group = (...relations: ReturnType<typeof relation>[]): MbArtist => ({ id: JM, name: 'A Band', relations });

describe('toGroupMembers', () => {
  it('maps the Messengers: 19 stints, dated ones first by year', () => {
    const { musicbrainzId, name, members } = toGroupMembers(MESSENGERS, []);
    expect({ musicbrainzId, name }).toEqual({ musicbrainzId: JM, name: 'Art Blakey & The Jazz Messengers' });
    expect(members).toHaveLength(19);
    expect(members[0]).toEqual({
      musicbrainzId: 'ef05197e-aacb-4dbf-9cc4-2a9abee82f03', name: 'Bobby Timmons', kind: 'person',
      beginYear: 1958, endYear: 1961, detail: null, match: null,
    });
    expect(members.find((m) => m.name === 'Art Blakey')).toMatchObject({ beginYear: null, endYear: null, detail: 'drums (drum set)' });
  });

  it('keeps only its members, not the bands it is in or other relationships', () => {
    const { members } = toGroupMembers(group(
      relation({ direction: 'forward' }), relation({ type: 'collaboration' }), relation({}, { id: id(2), name: 'In' }),
    ), []);
    expect(members.map((m) => m.name)).toEqual(['In']);
  });

  it('takes the year from a full date, and drops one an artist write would refuse', () => {
    const { members } = toGroupMembers(group(
      relation({ begin: '1958-10-30', end: '1959-02' }),
      relation({ begin: '1970', end: '1965' }),
      relation({ begin: '????-05', end: '0000' }),
    ), []);
    expect(members.map((m) => [m.beginYear, m.endYear])).toEqual([[1958, 1959], [1970, null], [null, null]]);
  });

  it('keeps someone who left and came back as two stints', () => {
    const { members } = toGroupMembers(group(relation({ begin: '1980', end: '1982' }), relation({ begin: '1961', end: '1964' })), []);
    expect(members.map((m) => m.beginYear)).toEqual([1961, 1980]);
  });

  it('matches by MusicBrainz id first, then offers a same-name artist with no id', () => {
    const ours = [
      { id: 'a', name: 'Robert Timmons', musicbrainzId: id(1), kind: 'person' },
      { id: 'b', name: 'lee morgan', musicbrainzId: null, kind: 'unknown' },
      { id: 'c', name: 'Benny Golson', musicbrainzId: id(9), kind: 'person' },
    ];
    const { members } = toGroupMembers(group(
      relation({}, { name: 'Bobby Timmons' }), relation({}, { id: id(2), name: 'Lee Morgan' }), relation({}, { id: id(3), name: 'Benny Golson' }),
    ), ours);
    expect(members.map((m) => m.match)).toEqual([
      { id: 'a', name: 'Robert Timmons', kind: 'person', by: 'musicbrainz' },
      { id: 'b', name: 'lee morgan', kind: 'unknown', by: 'name' },
      null,
    ]);
  });

  // Ticking both would give one artist two people's ids.
  it('offers nobody when two different people share the matching name', () => {
    const ours = [{ id: 'a', name: 'Bill Evans', musicbrainzId: null, kind: 'person' }];
    const two = toGroupMembers(group(relation({}, { name: 'Bill Evans' }), relation({}, { id: id(2), name: 'Bill Evans' })), ours);
    expect(two.members.map((m) => m.match)).toEqual([null, null]);
    const twice = toGroupMembers(group(relation({ begin: '1961' }, { name: 'Bill Evans' }), relation({ begin: '1980' }, { name: 'Bill Evans' })), ours);
    expect(twice.members.map((m) => m.match?.id)).toEqual(['a', 'a']);
  });
});

describe('GET /api/lookup/musicbrainz/artist/:id', () => {
  let active: { email: string };
  let pending: { email: string };
  const url = `/api/lookup/musicbrainz/artist/${JM}`;
  const read = (path = url) => request(app).get(path).set(authHeader(active.email));

  beforeAll(async () => {
    await cleanupTestData();
    active = await prisma.user.create({ data: { email: `${T}members-active@example.com`, status: 'active' } });
    pending = await prisma.user.create({ data: { email: `${T}members-pending@example.com`, status: 'pending' } });
  });
  afterAll(async () => { await cleanupTestData(); });
  beforeEach(() => { get.mockReset(); });

  it('401s with nobody signed in or a pending user, before calling out', async () => {
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set(authHeader(pending.email))).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
  });

  it('reads the artist with its relationships, matches ours, and writes nothing', async () => {
    const byId = await prisma.artist.create({ data: { name: `${T}Timmons`, musicbrainzId: id(71) } });
    const byName = await prisma.artist.create({ data: { name: `${T}Lee Morgan` } });
    get.mockResolvedValueOnce(group(
      relation({ begin: '1958' }, { id: id(71), name: 'Bobby Timmons' }),
      relation({ begin: '1959' }, { id: id(72), name: `${T}LEE MORGAN` }),
      relation({ begin: '1960' }, { id: id(73), name: `${T}Nobody` }),
    ));
    const before = await prisma.artist.count();
    const res = await read(`/api/lookup/musicbrainz/artist/${JM.toUpperCase()}`);
    expect(res.status).toBe(200);
    expect(get).toHaveBeenCalledExactlyOnceWith(`artist/${JM}`, { inc: 'artist-rels' });
    expect(res.body.data.members.map((m: { match: unknown }) => m.match)).toEqual([
      { id: byId.id, name: byId.name, kind: 'unknown', by: 'musicbrainz' },
      { id: byName.id, name: byName.name, kind: 'unknown', by: 'name' },
      null,
    ]);
    expect(await prisma.artist.count()).toBe(before);
  });

  it('answers an empty list for an artist with no members', async () => {
    get.mockResolvedValueOnce({ id: JM, name: 'Solo' });
    const res = await read();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ musicbrainzId: JM, name: 'Solo', members: [] });
  });

  it('404s when MusicBrainz has no such artist, 503s when it is unavailable', async () => {
    get.mockResolvedValueOnce(null);
    expect((await read()).body).toMatchObject({ data: null, status: 404 });
    get.mockRejectedValueOnce(new UpstreamError('MusicBrainz lookup is busy; try again in a moment.'));
    expect((await read()).body).toMatchObject({ data: null, status: 503 });
  });

  it('406s an id that is not a MusicBrainz id, before calling out', async () => {
    expect((await read('/api/lookup/musicbrainz/artist/not-an-id')).status).toBe(406);
    expect(get).not.toHaveBeenCalled();
  });
});
