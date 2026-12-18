import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// Album track lists (#167). The list rides on the album writes, always as a
// whole: a write that carries `tracks` replaces them all, in array order, so
// a lookup's fields and tracks land in one transaction. The album read
// includes them; the browse list does not.

let owner: { id: string; email: string };
let outsider: { id: string; email: string };
let collectionId: string;
let locationId: string;
let ownerId: string;

const as = (u = owner) => authHeader(u.email);
const newAlbum = (title: string, extra: Record<string, unknown> = {}) =>
  request(app).post('/api/album').set(as()).send({ collectionId, title: `${T}${title}`, ...extra });
const patch = (id: string, body: Record<string, unknown>, u = owner) =>
  request(app).patch(`/api/album/${id}`).set(as(u)).send(body);
const get = (id: string) => request(app).get(`/api/album/${id}`).set(as());

const moanin = [
  { side: 'A', position: 'A1', title: 'Moanin’', lengthMs: 575000 },
  { side: 'A', position: 'A2', title: 'Are You Real?', lengthMs: 290000 },
  { side: 'B', position: 'B1', title: 'The Drum Thunder Suite', lengthMs: 455000, notes: 'three parts' },
];

beforeAll(async () => {
  await cleanupTestData();
  owner = await prisma.user.create({ data: { email: `${T}tracks-owner@example.com`, status: 'active' } });
  outsider = await prisma.user.create({ data: { email: `${T}tracks-outsider@example.com`, status: 'active' } });
  collectionId = (await prisma.collection.create({ data: { name: `${T}TracksColl`, kind: 'physical', ownerId: owner.id } })).id;
  locationId = (await prisma.location.create({ data: { name: `${T}TracksShelf`, kind: 'physical', collectionId } })).id;
  ownerId = (await prisma.owner.create({ data: { name: `${T}TracksOwner`, userId: owner.id } })).id;
});
afterAll(async () => { await cleanupTestData(); });

describe('album tracks', () => {
  it('POST takes a track list; GET returns it in order, disc defaulting to 1', async () => {
    const res = await newAlbum('Moanin', { tracks: moanin });
    expect(res.status).toBe(201);
    const read = await get(res.body.data.id);
    expect(read.body.data.tracks).toEqual([
      { id: expect.any(String), disc: 1, side: 'A', position: 'A1', title: 'Moanin’', lengthMs: 575000, notes: null },
      { id: expect.any(String), disc: 1, side: 'A', position: 'A2', title: 'Are You Real?', lengthMs: 290000, notes: null },
      { id: expect.any(String), disc: 1, side: 'B', position: 'B1', title: 'The Drum Thunder Suite', lengthMs: 455000, notes: 'three parts' },
    ]);
  });

  it('an album with none reads as []', async () => {
    const res = await newAlbum('NoTracks');
    expect((await get(res.body.data.id)).body.data.tracks).toEqual([]);
  });

  it('orders by disc, then the order sent', async () => {
    const res = await newAlbum('TwoDiscs', { tracks: [
      { disc: 2, position: 'C1', side: 'C', title: 'Third' },
      { disc: 1, position: 'A1', side: 'A', title: 'First' },
      { disc: 1, position: 'B1', side: 'B', title: 'Second' },
    ] });
    expect((await get(res.body.data.id)).body.data.tracks.map((t: { title: string }) => t.title)).toEqual(['First', 'Second', 'Third']);
  });

  it('PATCH with tracks replaces the whole list; without them leaves it alone', async () => {
    const { id } = (await newAlbum('Replace', { tracks: moanin })).body.data;
    expect((await patch(id, { genre: 'Jazz' })).status).toBe(200);
    expect((await get(id)).body.data.tracks).toHaveLength(3);
    expect((await patch(id, { tracks: [{ title: 'Only one' }] })).status).toBe(200);
    expect((await get(id)).body.data.tracks).toMatchObject([{ title: 'Only one', disc: 1, side: null, position: null, lengthMs: null }]);
    expect((await patch(id, { tracks: [] })).status).toBe(200);
    expect((await get(id)).body.data.tracks).toEqual([]);
  });

  it('trims text, and a blank side, position or notes is null', async () => {
    const { id } = (await newAlbum('Trim', { tracks: [{ side: ' ', position: ' A1 ', title: '  Moanin  ', notes: '' }] })).body.data;
    expect((await get(id)).body.data.tracks).toMatchObject([{ side: null, position: 'A1', title: 'Moanin', notes: null }]);
  });

  it('a refused track list changes nothing else in the write', async () => {
    const { id } = (await newAlbum('Atomic', { tracks: moanin })).body.data;
    const res = await patch(id, { genre: 'Changed', tracks: [{ title: '' }] });
    expect(res.status).toBe(406);
    const read = (await get(id)).body.data;
    expect(read.genre).toBeNull();
    expect(read.tracks).toHaveLength(3);
  });

  it.each([
    ['not a list', 'nope', /tracks must be a list/],
    ['a track not an object', ['A1 Moanin'], /tracks\[0\] must be an object/],
    ['a blank title', [{ title: ' ' }], /tracks\[0\]\.title is required/],
    ['an unknown field', [{ title: 'x', composer: 'y' }], /tracks\[0\]: .*composer/],
    ['a negative length', [{ title: 'x', lengthMs: -1 }], /tracks\[0\]\.lengthMs/],
    ['a fractional length', [{ title: 'x', lengthMs: 1.5 }], /tracks\[0\]\.lengthMs/],
    ['disc 0', [{ title: 'x', disc: 0 }], /tracks\[0\]\.disc/],
    ['a side that is not text', [{ title: 'x', side: 1 }], /tracks\[0\]\.side/],
    ['201 tracks', Array.from({ length: 201 }, (_, i) => ({ title: `t${i}` })), /at most 200/],
  ])('406s %s', async (_case, tracks, message) => {
    const res = await newAlbum('Bad', { tracks });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(message);
  });

  it('takes 200 tracks', async () => {
    expect((await newAlbum('Max', { tracks: Array.from({ length: 200 }, (_, i) => ({ title: `t${i}` })) })).status).toBe(201);
  });

  it('null clears them like []', async () => {
    const { id } = (await newAlbum('Null', { tracks: moanin })).body.data;
    expect((await patch(id, { tracks: null })).status).toBe(200);
    expect((await get(id)).body.data.tracks).toEqual([]);
  });

  it('PATCH on an album the caller can’t see is a 404 and writes nothing', async () => {
    const { id } = (await newAlbum('Hidden', { tracks: moanin })).body.data;
    expect((await patch(id, { tracks: [] }, outsider)).status).toBe(404);
    expect((await get(id)).body.data.tracks).toHaveLength(3);
  });

  it('the browse list carries no tracks', async () => {
    await newAlbum('Browse', { tracks: moanin });
    const res = await request(app).get('/api/album').query({ collectionId }).set(as());
    expect(res.body.data.every((a: Record<string, unknown>) => !('tracks' in a))).toBe(true);
  });

  it('add-copy’s new album takes tracks, in the copy’s transaction', async () => {
    const res = await request(app).post('/api/copy').set(as()).send({
      album: { collectionId, title: `${T}AddCopy`, tracks: moanin }, locationId, ownerId,
    });
    expect(res.status).toBe(201);
    expect((await get(res.body.data.albumId)).body.data.tracks).toHaveLength(3);
  });

  it('a refused add-copy leaves no album and no tracks', async () => {
    const before = await prisma.track.count();
    const res = await request(app).post('/api/copy').set(as()).send({
      album: { collectionId, title: `${T}AddCopyBad`, tracks: moanin }, locationId: 'not-a-location', ownerId,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.track.count()).toBe(before);
  });

  it('deleting an album deletes its tracks (the one cascade, #36)', async () => {
    const { id } = (await newAlbum('Delete', { tracks: moanin })).body.data;
    expect((await request(app).delete(`/api/album/${id}`).set(as())).status).toBe(200);
    expect(await prisma.track.count({ where: { albumId: id } })).toBe(0);
  });
});
