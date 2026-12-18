import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// An album's label and catalog number (#164): two separate, optional fields.
// Either can be set without the other, the catalog number is kept as typed,
// and nothing checks it against the label's abbreviations. Every path that
// makes or edits an album takes both.

const MISSING = '00000000-0000-0000-0000-000000000000';

let owner: { id: string; email: string };
let outsider: { id: string; email: string };
let collectionId: string;
let otherCollectionId: string;
let columbia: { id: string; name: string };
let blueNote: { id: string; name: string };
let locationId: string;
let ownerId: string;
let artistId: string;

const as = (who: { email: string }) => authHeader(who.email);
const keyOf = async (albumId: string) =>
  (await prisma.album.findUnique({ where: { id: albumId }, select: { catalogNumberKey: true } }))?.catalogNumberKey;
const newAlbum = (title: string, extra: Record<string, unknown> = {}) =>
  request(app).post('/api/album').set(as(owner)).send({ collectionId, title: `${T}${title}`, ...extra });

beforeAll(async () => {
  await cleanupTestData();
  owner = await prisma.user.create({ data: { email: `${T}albumlabel-owner@example.com`, status: 'active' } });
  outsider = await prisma.user.create({ data: { email: `${T}albumlabel-outsider@example.com`, status: 'active' } });
  collectionId = (await prisma.collection.create({ data: { name: `${T}AlbumLabelColl`, kind: 'physical', ownerId: owner.id } })).id;
  otherCollectionId = (await prisma.collection.create({ data: { name: `${T}AlbumLabelOther`, kind: 'physical', ownerId: owner.id } })).id;
  columbia = await prisma.label.create({
    data: { name: `${T}Columbia`, abbreviations: { create: [{ abbreviation: 'CL' }, { abbreviation: 'CS' }] } },
  });
  blueNote = await prisma.label.create({ data: { name: `${T}Blue Note`, abbreviations: { create: [{ abbreviation: 'BST' }] } } });
  locationId = (await prisma.location.create({ data: { name: `${T}AlbumLabelShelf`, kind: 'physical', collectionId } })).id;
  ownerId = (await prisma.owner.create({ data: { name: `${T}AlbumLabelOwner`, userId: owner.id } })).id;
  artistId = (await prisma.artist.create({ data: { name: `${T}AlbumLabelArtist` } })).id;
});
afterAll(async () => { await cleanupTestData(); });

describe('POST /api/album — label and catalog number', () => {
  it('takes both, returns the label as { id, name }, and keeps the catalog number as typed', async () => {
    const res = await newAlbum('Both', { labelId: columbia.id, catalogNumber: ' CS 9914 ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ labelId: columbia.id, label: { id: columbia.id, name: columbia.name }, catalogNumber: 'CS 9914' });
    expect(res.body.data).not.toHaveProperty('catalogNumberKey');
    expect(await keyOf(res.body.data.id)).toBe('cs9914');
  });

  it('takes either one alone', async () => {
    const labelOnly = await newAlbum('LabelOnly', { labelId: columbia.id });
    expect(labelOnly.status).toBe(201);
    expect(labelOnly.body.data).toMatchObject({ labelId: columbia.id, catalogNumber: null });

    const numberOnly = await newAlbum('NumberOnly', { catalogNumber: '84003' });
    expect(numberOnly.status).toBe(201);
    expect(numberOnly.body.data).toMatchObject({ labelId: null, label: null, catalogNumber: '84003' });
  });

  it("does not hold the catalog number to the label's abbreviations", async () => {
    const res = await newAlbum('Mismatch', { labelId: columbia.id, catalogNumber: 'BST 84003' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ labelId: columbia.id, catalogNumber: 'BST 84003' });
  });

  it('stores a blank catalog number as null', async () => {
    const res = await newAlbum('Blank', { catalogNumber: '   ' });
    expect(res.status).toBe(201);
    expect(res.body.data.catalogNumber).toBeNull();
    expect(await keyOf(res.body.data.id)).toBeNull();
  });

  it.each([
    ['a labelId that does not exist', { labelId: MISSING }],
    ['a labelId that is not text', { labelId: 7 }],
    ['a catalogNumber that is not text', { catalogNumber: 9914 }],
    ['a catalogNumberKey, which only the server writes', { catalogNumberKey: 'x' }],
    ['a label object', { label: { create: { name: 'x' } } }],
  ])('returns 406 for %s, and makes no album', async (_case, extra) => {
    const title = `NoAlbum ${_case}`;
    const res = await newAlbum(title, extra);
    expect(res.status).toBe(406);
    expect(await prisma.album.count({ where: { title: `${T}${title}` } })).toBe(0);
  });
});

describe('PATCH /api/album/:id — label and catalog number', () => {
  it('sets, changes and clears each one on its own', async () => {
    const id = (await newAlbum('Edit')).body.data.id;
    const url = `/api/album/${id}`;

    let res = await request(app).patch(url).set(as(owner)).send({ labelId: columbia.id, catalogNumber: 'CL 1355' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ label: { id: columbia.id }, catalogNumber: 'CL 1355' });
    expect(await keyOf(id)).toBe('cl1355');

    res = await request(app).patch(url).set(as(owner)).send({ catalogNumber: 'CS-8163' });
    expect(res.body.data).toMatchObject({ labelId: columbia.id, catalogNumber: 'CS-8163' });
    expect(await keyOf(id)).toBe('cs8163');

    res = await request(app).patch(url).set(as(owner)).send({ labelId: null });
    expect(res.body.data).toMatchObject({ labelId: null, label: null, catalogNumber: 'CS-8163' });

    res = await request(app).patch(url).set(as(owner)).send({ labelId: blueNote.id, catalogNumber: null });
    expect(res.body.data).toMatchObject({ labelId: blueNote.id, catalogNumber: null });
    expect(await keyOf(id)).toBeNull();
  });

  it('leaves both alone when neither is sent', async () => {
    const id = (await newAlbum('Untouched', { labelId: columbia.id, catalogNumber: 'CS 1' })).body.data.id;
    const res = await request(app).patch(`/api/album/${id}`).set(as(owner)).send({ genre: 'Jazz' });
    expect(res.body.data).toMatchObject({ labelId: columbia.id, catalogNumber: 'CS 1' });
    expect(await keyOf(id)).toBe('cs1');
  });

  it('returns 406 for a labelId that does not exist, and changes nothing', async () => {
    const id = (await newAlbum('BadEdit', { labelId: columbia.id })).body.data.id;
    const res = await request(app).patch(`/api/album/${id}`).set(as(owner)).send({ labelId: MISSING, catalogNumber: 'X 1' });
    expect(res.status).toBe(406);
    const album = await prisma.album.findUnique({ where: { id } });
    expect([album?.labelId, album?.catalogNumber]).toEqual([columbia.id, null]);
  });
});

describe('GET /api/album — label on every album row', () => {
  it('includes the label on the list and on one album', async () => {
    const id = (await newAlbum('Shown', { labelId: blueNote.id, catalogNumber: 'BST 84003' })).body.data.id;
    const list = await request(app).get('/api/album').query({ collectionId }).set(as(owner));
    const row = list.body.data.find((a: { id: string }) => a.id === id);
    expect(row).toMatchObject({ label: { id: blueNote.id, name: blueNote.name }, catalogNumber: 'BST 84003' });
    expect(row).not.toHaveProperty('catalogNumberKey');

    const one = await request(app).get(`/api/album/${id}`).set(as(owner));
    expect(one.body.data).toMatchObject({ label: { id: blueNote.id, name: blueNote.name }, catalogNumber: 'BST 84003' });
    expect(one.body.data).not.toHaveProperty('catalogNumberKey');
  });
});

describe('POST /api/copy — a new album with label and catalog number', () => {
  it('makes the album with both', async () => {
    const res = await request(app).post('/api/copy').set(as(owner)).send({
      album: { collectionId, title: `${T}CopyAlbum`, labelId: columbia.id, catalogNumber: 'CS 9914' }, locationId, ownerId,
    });
    expect(res.status).toBe(201);
    const album = await prisma.album.findUnique({ where: { id: res.body.data.albumId } });
    expect(album).toMatchObject({ labelId: columbia.id, catalogNumber: 'CS 9914' });
    expect(await keyOf(album!.id)).toBe('cs9914');
  });

  it('returns 406 for a labelId that does not exist, and leaves no album behind', async () => {
    const res = await request(app).post('/api/copy').set(as(owner)).send({
      album: { collectionId, title: `${T}CopyNoAlbum`, labelId: MISSING }, locationId, ownerId,
    });
    expect(res.status).toBe(406);
    expect(await prisma.album.count({ where: { title: `${T}CopyNoAlbum` } })).toBe(0);
  });
});

describe('POST /api/want/:id/found — a new album with label and catalog number', () => {
  it('makes the album with both', async () => {
    const want = await prisma.want_item.create({ data: { collectionId, artistId, priority: 'must-have' } });
    const res = await request(app).post(`/api/want/${want.id}/found`).set(as(owner)).send({
      locationId, album: { title: `${T}FoundAlbum`, labelId: blueNote.id, catalogNumber: 'BST 4003' },
    });
    expect(res.status).toBe(201);
    const album = await prisma.album.findUnique({ where: { id: res.body.data.copy.albumId } });
    expect(album).toMatchObject({ labelId: blueNote.id, catalogNumber: 'BST 4003' });
    expect(await keyOf(album!.id)).toBe('bst4003');
  });

  it('answers with the album like every other album row: label, no catalogNumberKey', async () => {
    const want = await prisma.want_item.create({ data: { collectionId, artistId, priority: 'must-have' } });
    const res = await request(app).post(`/api/want/${want.id}/found`).set(as(owner)).send({
      locationId, album: { title: `${T}FoundShape`, labelId: columbia.id, catalogNumber: 'CS 1' },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.album).toMatchObject({ label: { id: columbia.id, name: columbia.name }, catalogNumber: 'CS 1' });
    expect(res.body.data.album).not.toHaveProperty('catalogNumberKey');
  });
});

describe('GET /api/album?q= — catalog number and label', () => {
  let byNumber: string;
  let byLabel: string;
  beforeAll(async () => {
    byNumber = (await newAlbum('Qnum', { catalogNumber: 'CS 77123' })).body.data.id;
    const label = await prisma.label.create({ data: { name: `${T}Zebrafish Records` } });
    byLabel = (await newAlbum('Qlabel', { labelId: label.id })).body.data.id;
  });
  const search = async (q: string, who = owner) =>
    (await request(app).get('/api/album').query({ q }).set(as(who))).body.data.map((a: { id: string }) => a.id);

  it('finds a catalog number ignoring case, spaces and dashes', async () => {
    expect(await search('cs77123')).toContain(byNumber);
    expect(await search('CS-77')).toContain(byNumber);
    expect(await search('s 7712')).toContain(byNumber);
  });

  it('finds the label name', async () => {
    expect(await search('zebrafish')).toContain(byLabel);
  });

  it('still finds titles, and never widens the collection scope', async () => {
    expect(await search(`${T}Qnum`)).toContain(byNumber);
    expect(await search('cs77123', outsider)).not.toContain(byNumber);
    expect(await search('zebrafish', outsider)).not.toContain(byLabel);
  });
});

describe('GET /api/album/matches — label and catalog number', () => {
  let albumId: string;
  beforeAll(async () => {
    albumId = (await newAlbum('Kind of Blue (Mono)', { labelId: columbia.id, catalogNumber: 'CL 1355' })).body.data.id;
    await prisma.album.create({
      data: { collectionId: otherCollectionId, title: `${T}Elsewhere`, labelId: columbia.id, catalogNumber: 'CL 1355', catalogNumberKey: 'cl1355' },
    });
  });
  const matches = async (query: Record<string, string>, who = owner) =>
    request(app).get('/api/album/matches').query({ collectionId, ...query }).set(as(who));

  it('matches the same label and catalog number even when the title is typed differently', async () => {
    const res = await matches({ title: 'Something else', labelId: columbia.id, catalogNumber: 'cl-1355' });
    expect(res.status).toBe(200);
    expect(res.body.data.map((a: { id: string }) => a.id)).toEqual([albumId]);
    expect(res.body.data[0]).toMatchObject({ catalogNumber: 'CL 1355', label: { id: columbia.id, name: columbia.name }, copyCount: 0 });
  });

  // With no artists picked, title alone still decides (#123), so the query
  // can't narrow to the catalog match: a title look-alike must come back too.
  it('still matches by title alone when no artists are picked and the catalog number matches nothing', async () => {
    const res = await matches({ title: `${T}kind of blue (MONO)`, labelId: blueNote.id, catalogNumber: 'BST 99999' });
    expect(res.body.data.map((a: { id: string }) => a.id)).toEqual([albumId]);
  });

  it('needs both: the catalog number alone, or on another label, is no match', async () => {
    expect((await matches({ title: 'Something else', catalogNumber: 'CL 1355' })).body.data).toEqual([]);
    expect((await matches({ title: 'Something else', labelId: blueNote.id, catalogNumber: 'CL 1355' })).body.data).toEqual([]);
  });

  it('lists an album once when title and catalog number both match', async () => {
    const res = await matches({ title: `${T}Kind of Blue (Mono)`, labelId: columbia.id, catalogNumber: 'CL 1355' });
    expect(res.body.data.map((a: { id: string }) => a.id)).toEqual([albumId]);
  });

  it('stays in the collection asked about, and [] for one you cannot see', async () => {
    expect((await matches({ title: 'x', labelId: columbia.id, catalogNumber: 'CL 1355' }, outsider)).body.data).toEqual([]);
  });

  it('returns 406 for a repeated labelId or catalogNumber', async () => {
    const res = await request(app).get(`/api/album/matches?collectionId=${collectionId}&title=x&labelId=a&labelId=b`).set(as(owner));
    expect(res.status).toBe(406);
  });
});
