import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// Album and track credits (#168). Like tracks, the list rides on the album
// writes, always whole. A credit names a track by its index in the album's
// track list as read (disc, then order); none means the whole album. Editing
// the track list updates tracks in place, so their credits survive.

let owner: { id: string; email: string };
let admin: { id: string; email: string };
let outsider: { id: string; email: string };
let collectionId: string;
let morgan: string;
let golson: string;
let lion: string;

const as = (u = owner) => authHeader(u.email);
const newAlbum = (title: string, extra: Record<string, unknown> = {}) =>
  request(app).post('/api/album').set(as()).send({ collectionId, title: `${T}${title}`, ...extra });
const patch = (id: string, body: Record<string, unknown>, u = owner) =>
  request(app).patch(`/api/album/${id}`).set(as(u)).send(body);
const get = (id: string) => request(app).get(`/api/album/${id}`).set(as());

const tracks = [
  { side: 'A', position: 'A1', title: 'Moanin’' },
  { side: 'A', position: 'A2', title: 'Are You Real?' },
  { side: 'B', position: 'B1', title: 'Blues March' },
];

beforeAll(async () => {
  await cleanupTestData();
  owner = await prisma.user.create({ data: { email: `${T}credits-owner@example.com`, status: 'active' } });
  admin = await prisma.user.create({ data: { email: `${T}credits-admin@example.com`, status: 'active', isAdmin: true } });
  outsider = await prisma.user.create({ data: { email: `${T}credits-outsider@example.com`, status: 'active' } });
  collectionId = (await prisma.collection.create({ data: { name: `${T}CreditsColl`, kind: 'physical', ownerId: owner.id } })).id;
  morgan = (await prisma.artist.create({ data: { name: `${T}Lee Morgan` } })).id;
  golson = (await prisma.artist.create({ data: { name: `${T}Benny Golson` } })).id;
  lion = (await prisma.artist.create({ data: { name: `${T}Alfred Lion` } })).id;
});
afterAll(async () => { await cleanupTestData(); });

describe('album credits', () => {
  it('POST takes credits with tracks; GET returns them in order, with the artist and track', async () => {
    const res = await newAlbum('Moanin', { tracks, credits: [
      { artistId: morgan, role: 'performer', detail: 'trumpet', track: 0 },
      { artistId: morgan, role: 'performer', detail: 'trumpet', track: 2 },
      { artistId: golson, role: 'composer', track: 1, creditedAs: 'B. Golson', source: 'musicbrainz' },
      { artistId: lion, role: 'producer' },
    ] });
    expect(res.status).toBe(201);
    const album = (await get(res.body.data.id)).body.data;
    const [a1, a2, b1] = album.tracks.map((t: { id: string }) => t.id);
    expect(album.credits).toEqual([
      { id: expect.any(String), trackId: a1, role: 'performer', detail: 'trumpet', creditedAs: null, source: 'manual', artist: { id: morgan, name: `${T}Lee Morgan` } },
      { id: expect.any(String), trackId: b1, role: 'performer', detail: 'trumpet', creditedAs: null, source: 'manual', artist: { id: morgan, name: `${T}Lee Morgan` } },
      { id: expect.any(String), trackId: a2, role: 'composer', detail: null, creditedAs: 'B. Golson', source: 'musicbrainz', artist: { id: golson, name: `${T}Benny Golson` } },
      { id: expect.any(String), trackId: null, role: 'producer', detail: null, creditedAs: null, source: 'manual', artist: { id: lion, name: `${T}Alfred Lion` } },
    ]);
  });

  it('an album with none reads as []', async () => {
    const { id } = (await newAlbum('None')).body.data;
    expect((await get(id)).body.data.credits).toEqual([]);
  });

  it('a track index counts in read order, disc first', async () => {
    const { id } = (await newAlbum('Discs', {
      tracks: [{ disc: 2, title: 'Second disc' }, { disc: 1, title: 'First disc' }],
      credits: [{ artistId: morgan, role: 'performer', track: 0 }],
    })).body.data;
    const album = (await get(id)).body.data;
    expect(album.tracks[0].title).toBe('First disc');
    expect(album.credits[0].trackId).toBe(album.tracks[0].id);
  });

  it('PATCH with credits replaces them; without leaves them; [] clears', async () => {
    const { id } = (await newAlbum('Replace', { tracks, credits: [{ artistId: lion, role: 'producer' }] })).body.data;
    expect((await patch(id, { genre: 'Jazz' })).status).toBe(200);
    expect((await get(id)).body.data.credits).toHaveLength(1);
    expect((await patch(id, { credits: [{ artistId: golson, role: 'arranger', track: 1 }] })).status).toBe(200);
    expect((await get(id)).body.data.credits).toMatchObject([{ role: 'arranger', artist: { id: golson } }]);
    expect((await patch(id, { credits: [] })).status).toBe(200);
    expect((await get(id)).body.data.credits).toEqual([]);
  });

  it('editing the tracks keeps their ids and credits; a removed track takes its credits', async () => {
    const { id } = (await newAlbum('InPlace', { tracks, credits: [
      { artistId: morgan, role: 'performer', track: 0 },
      { artistId: morgan, role: 'performer', track: 2 },
      { artistId: lion, role: 'producer' },
    ] })).body.data;
    const before = (await get(id)).body.data;
    const res = await patch(id, { tracks: [{ ...tracks[0], title: 'Moanin’ (fixed)' }, tracks[1]] });
    expect(res.status).toBe(200);
    const after = (await get(id)).body.data;
    expect(after.tracks.map((t: { id: string }) => t.id)).toEqual(before.tracks.slice(0, 2).map((t: { id: string }) => t.id));
    expect(after.tracks[0].title).toBe('Moanin’ (fixed)');
    expect(after.credits.map((c: { trackId: string | null }) => c.trackId)).toEqual([after.tracks[0].id, null]);
  });

  // A credit stays on its track, not its slot: tracks match by disc +
  // position, then disc + title, then the same slot when both are unmatched.
  const writersOf = async (id: string) => {
    const album = (await get(id)).body.data;
    const title = new Map(album.tracks.map((t: { id: string; title: string }) => [t.id, t.title]));
    return album.credits.map((c: { trackId: string }) => title.get(c.trackId));
  };

  it('inserting a track at the top leaves each credit on its own track', async () => {
    const { id } = (await newAlbum('InsertTop', { tracks, credits: [{ artistId: golson, role: 'composer', track: 1 }] })).body.data;
    const shifted = [{ side: 'A', position: 'A1', title: 'Intro' }, ...tracks.map((t, i) => ({ ...t, position: ['A2', 'A3', 'B1'][i] }))];
    expect((await patch(id, { tracks: shifted })).status).toBe(200);
    // Positions all moved, so the titles carry it.
    expect(await writersOf(id)).toEqual(['Are You Real?']);
  });

  it('removing a track keeps the later tracks’ credits where they were', async () => {
    const { id } = (await newAlbum('RemoveMid', { tracks, credits: [{ artistId: morgan, role: 'performer', track: 2 }] })).body.data;
    expect((await patch(id, { tracks: [tracks[0], tracks[2]] })).status).toBe(200);
    expect(await writersOf(id)).toEqual(['Blues March']);
  });

  it('renaming a track with no position keeps its credits by slot', async () => {
    const plain = [{ title: 'One' }, { title: 'Two' }];
    const { id } = (await newAlbum('RenamePlain', { tracks: plain, credits: [{ artistId: morgan, role: 'performer', track: 1 }] })).body.data;
    expect((await patch(id, { tracks: [{ title: 'One' }, { title: 'Two (live)' }] })).status).toBe(200);
    expect(await writersOf(id)).toEqual(['Two (live)']);
  });

  it('a track that matches nothing is new, and the one it replaced takes its credits', async () => {
    const { id } = (await newAlbum('Replaced', { tracks: [{ title: 'One' }, { title: 'Two' }], credits: [{ artistId: morgan, role: 'performer', track: 0 }] })).body.data;
    expect((await patch(id, { tracks: [{ title: 'Two' }, { title: 'Three' }] })).status).toBe(200);
    expect(await writersOf(id)).toEqual([]);
  });

  it('adding tracks keeps the existing ones', async () => {
    const { id } = (await newAlbum('Grow', { tracks: tracks.slice(0, 1) })).body.data;
    const first = (await get(id)).body.data.tracks[0].id;
    await patch(id, { tracks });
    const after = (await get(id)).body.data.tracks;
    expect(after).toHaveLength(3);
    expect(after[0].id).toBe(first);
  });

  it('a credit and new tracks in one write point at the new tracks', async () => {
    const { id } = (await newAlbum('Together')).body.data;
    expect((await patch(id, { tracks, credits: [{ artistId: golson, role: 'composer', track: 2 }] })).status).toBe(200);
    const album = (await get(id)).body.data;
    expect(album.credits[0].trackId).toBe(album.tracks[2].id);
  });

  it.each([
    ['not a list', 'nope', /credits must be a list/],
    ['not an object', ['x'], /credits\[0\] must be an object/],
    ['no artist', [{ role: 'producer' }], /credits\[0\]\.artistId is required/],
    ['an unknown role', [{ artistId: 'x', role: 'singer' }], /credits\[0\]\.role must be one of/],
    ['an unknown source', [{ artistId: 'x', role: 'producer', source: 'wikipedia' }], /credits\[0\]\.source/],
    ['a negative track', [{ artistId: 'x', role: 'producer', track: -1 }], /credits\[0\]\.track/],
    ['an unknown field', [{ artistId: 'x', role: 'producer', trackId: 'y' }], /credits\[0\]: .*trackId/],
  ])('406s %s', async (_case, credits, message) => {
    const res = await newAlbum('Bad', { credits });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(message);
  });

  it('406s a track the album doesn’t have, writing nothing', async () => {
    const { id } = (await newAlbum('NoSuchTrack', { tracks, credits: [{ artistId: lion, role: 'producer' }] })).body.data;
    const res = await patch(id, { genre: 'X', credits: [{ artistId: morgan, role: 'performer', track: 3 }] });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(/credits\[0\]\.track/);
    const album = (await get(id)).body.data;
    expect(album.genre).toBeNull();
    expect(album.credits).toHaveLength(1);
  });

  it('406s an artist that doesn’t exist, and a refused create leaves no album', async () => {
    const before = await prisma.album.count();
    const res = await newAlbum('NoArtist', { credits: [{ artistId: '00000000-0000-0000-0000-000000000000', role: 'producer' }] });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(/credits\[0\]\.artistId/);
    expect(await prisma.album.count()).toBe(before);
  });

  it('PATCH on an album the caller can’t see is a 404', async () => {
    const { id } = (await newAlbum('Hidden')).body.data;
    expect((await patch(id, { credits: [] }, outsider)).status).toBe(404);
  });

  it('a credited artist can’t be deleted (409); deleting the album deletes its credits', async () => {
    const solo = (await prisma.artist.create({ data: { name: `${T}Only Credited` } })).id;
    const { id } = (await newAlbum('Credited', { credits: [{ artistId: solo, role: 'engineer' }] })).body.data;
    const refused = await request(app).delete(`/api/artist/${solo}`).set(as(admin));
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/1 credit/);
    expect((await request(app).delete(`/api/album/${id}`).set(as())).status).toBe(200);
    expect(await prisma.credit.count({ where: { albumId: id } })).toBe(0);
    expect((await request(app).delete(`/api/artist/${solo}`).set(as(admin))).status).toBe(200);
  });

  it('the browse list carries no credits', async () => {
    const res = await request(app).get('/api/album').query({ collectionId }).set(as());
    expect(res.body.data.every((a: Record<string, unknown>) => !('credits' in a))).toBe(true);
  });
});
