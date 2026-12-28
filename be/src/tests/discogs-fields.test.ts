import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// What the Discogs lookup leaves behind (#169): the release id on the album,
// and the etching, which belongs to one disc and so to the copy.

let owner: { id: string; email: string };
let collectionId: string;
let locationId: string;
let ownerId: string;
const as = () => authHeader(owner.email);
const newAlbum = (title: string, extra: Record<string, unknown> = {}) =>
  request(app).post('/api/album').set(as()).send({ collectionId, title: `${T}${title}`, ...extra });

beforeAll(async () => {
  await cleanupTestData();
  owner = await prisma.user.create({ data: { email: `${T}discogsfields@example.com`, status: 'active' } });
  collectionId = (await prisma.collection.create({ data: { name: `${T}DiscogsColl`, kind: 'physical', ownerId: owner.id } })).id;
  locationId = (await prisma.location.create({ data: { name: `${T}DiscogsShelf`, kind: 'physical', collectionId } })).id;
  ownerId = (await prisma.owner.create({ data: { name: `${T}DiscogsOwner`, userId: owner.id } })).id;
});
afterAll(async () => { await cleanupTestData(); });

describe('album.discogsReleaseId', () => {
  it('is taken on create, kept by another edit, and cleared by null', async () => {
    const created = await newAlbum('Id', { discogsReleaseId: ' 1234567 ' });
    expect(created.status).toBe(201);
    expect(created.body.data.discogsReleaseId).toBe('1234567');
    const url = `/api/album/${created.body.data.id}`;
    expect((await request(app).patch(url).set(as()).send({ genre: 'Jazz' })).body.data.discogsReleaseId).toBe('1234567');
    expect((await request(app).patch(url).set(as()).send({ discogsReleaseId: '99' })).body.data.discogsReleaseId).toBe('99');
    expect((await request(app).patch(url).set(as()).send({ discogsReleaseId: null })).body.data.discogsReleaseId).toBeNull();
  });

  it.each(['abc', '012', '0', 1234567, '12345678901'])('406s %j', async (discogsReleaseId) => {
    const res = await newAlbum('Bad', { discogsReleaseId });
    expect(res.status).toBe(406);
    expect(res.body.message).toContain('discogsReleaseId');
  });
});

describe('copy.matrixRunout', () => {
  it('is on create with a new album, on update, and cleared by null', async () => {
    const created = await request(app).post('/api/copy').set(as()).send({
      album: { collectionId, title: `${T}Etched`, discogsReleaseId: '42' }, locationId, ownerId, matrixRunout: 'A: BLP-4003-A\nB: BLP-4003-B',
    });
    expect(created.status).toBe(201);
    expect(created.body.data.matrixRunout).toBe('A: BLP-4003-A\nB: BLP-4003-B');
    expect((await prisma.album.findUnique({ where: { id: created.body.data.albumId } }))!.discogsReleaseId).toBe('42');
    const url = `/api/copy/${created.body.data.id}`;
    expect((await request(app).patch(url).set(as()).send({ notes: 'x' })).body.data.matrixRunout).toContain('BLP-4003-A');
    expect((await request(app).patch(url).set(as()).send({ matrixRunout: null })).body.data.matrixRunout).toBeNull();
    expect((await request(app).patch(url).set(as()).send({ matrixRunout: 7 })).status).toBe(406);
  });

  it('comes with a copy made by found-it', async () => {
    const albumId = (await newAlbum('Wanted')).body.data.id;
    const want = await request(app).post('/api/want').set(as()).send({ collectionId, albumId, priority: 'must-have' });
    const res = await request(app).post(`/api/want/${want.body.data.id}/found`).set(as()).send({ locationId, matrixRunout: 'XYZ-1A' });
    expect(res.status).toBe(201);
    expect(res.body.data.copy.matrixRunout).toBe('XYZ-1A');
  });
});
