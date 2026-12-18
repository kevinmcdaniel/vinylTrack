import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// The two album fields the MusicBrainz lookup fills (#16): the release id it
// matched, so a later refresh is one lookup rather than a search, and the
// barcode as printed (#17 scans it). Both optional, both clear with null, on
// every path that writes an album.

const MOANIN = '68cf83c9-3f68-4af2-9edd-37f22d5da600';

let owner: { id: string; email: string };
let collectionId: string;
let locationId: string;
let ownerId: string;

const as = () => authHeader(owner.email);
const newAlbum = (title: string, extra: Record<string, unknown> = {}) =>
  request(app).post('/api/album').set(as()).send({ collectionId, title: `${T}${title}`, ...extra });

beforeAll(async () => {
  await cleanupTestData();
  owner = await prisma.user.create({ data: { email: `${T}lookupfields-owner@example.com`, status: 'active' } });
  collectionId = (await prisma.collection.create({ data: { name: `${T}LookupFieldsColl`, kind: 'physical', ownerId: owner.id } })).id;
  locationId = (await prisma.location.create({ data: { name: `${T}LookupFieldsShelf`, kind: 'physical', collectionId } })).id;
  ownerId = (await prisma.owner.create({ data: { name: `${T}LookupFieldsOwner`, userId: owner.id } })).id;
});
afterAll(async () => { await cleanupTestData(); });

describe('album musicbrainzReleaseId and barcode', () => {
  it('POST takes both, lowercases the release id and trims the barcode', async () => {
    const res = await newAlbum('Both', { musicbrainzReleaseId: MOANIN.toUpperCase(), barcode: ' 0 7777-84003 1 ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ musicbrainzReleaseId: MOANIN, barcode: '0 7777-84003 1' });
  });

  it('defaults both to null', async () => {
    const res = await newAlbum('Neither');
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ musicbrainzReleaseId: null, barcode: null });
  });

  it('PATCH sets, keeps and clears them', async () => {
    const id = (await newAlbum('Patch')).body.data.id;
    const url = `/api/album/${id}`;
    let res = await request(app).patch(url).set(as()).send({ musicbrainzReleaseId: MOANIN, barcode: '077778400310' });
    expect(res.body.data).toMatchObject({ musicbrainzReleaseId: MOANIN, barcode: '077778400310' });
    res = await request(app).patch(url).set(as()).send({ genre: 'Jazz' });
    expect(res.body.data).toMatchObject({ musicbrainzReleaseId: MOANIN, barcode: '077778400310' });
    res = await request(app).patch(url).set(as()).send({ musicbrainzReleaseId: null, barcode: '  ' });
    expect(res.body.data).toMatchObject({ musicbrainzReleaseId: null, barcode: null });
  });

  it.each([
    ['a release id that is not a uuid', { musicbrainzReleaseId: 'moanin' }, 'musicbrainzReleaseId'],
    ['a numeric barcode', { barcode: 77778400310 }, 'barcode'],
  ])('406s %s', async (_label, extra, field) => {
    const res = await newAlbum('Bad', extra);
    expect(res.status).toBe(406);
    expect(res.body.message).toContain(field);
  });

  it('add-copy takes both on a new album', async () => {
    const res = await request(app).post('/api/copy').set(as()).send({
      album: { collectionId, title: `${T}CopyAlbum`, musicbrainzReleaseId: MOANIN, barcode: '077778400310' },
      locationId, ownerId,
    });
    expect(res.status).toBe(201);
    const album = await prisma.album.findUnique({ where: { id: res.body.data.albumId } });
    expect(album).toMatchObject({ musicbrainzReleaseId: MOANIN, barcode: '077778400310' });
  });

  it('add-copy 406s a bad release id on a new album', async () => {
    const res = await request(app).post('/api/copy').set(as()).send({
      album: { collectionId, title: `${T}CopyBad`, musicbrainzReleaseId: 'nope' }, locationId, ownerId,
    });
    expect(res.status).toBe(406);
    expect(await prisma.album.count({ where: { title: `${T}CopyBad` } })).toBe(0);
  });
});
