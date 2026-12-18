import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader, createTestAdmin } from './setup.js';

// `label` is global and unscoped, like `source` and `artist` (#164): one list
// of record labels for the family. Any active user reads and writes; delete is
// admin-only and refused while an album is on the label. A label's own routes
// take its name only: abbreviations have routes of their own.

const MISSING = '00000000-0000-0000-0000-000000000000';

let user: { id: string; email: string };
let admin: { id: string; email: string };

const as = (who: { email: string }) => authHeader(who.email);
const make = (name: string, abbreviations: string[] = []) =>
  prisma.label.create({
    data: { name: `${T}${name}`, abbreviations: { create: abbreviations.map((abbreviation) => ({ abbreviation })) } },
  });

beforeAll(async () => {
  await cleanupTestData();
  user = await prisma.user.create({ data: { email: `${T}label-user@example.com`, status: 'active' } });
  admin = await createTestAdmin('label-admin');
});
afterAll(async () => { await cleanupTestData(); });

describe('POST /api/label', () => {
  it('creates a label from a trimmed name, with no abbreviations yet', async () => {
    const res = await request(app).post('/api/label').set(as(user)).send({ name: ` ${T}Columbia ` });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: `${T}Columbia`, abbreviations: [] });
  });

  it.each([
    ['no name', {}],
    ['a blank name', { name: '  ' }],
    ['a name that is not text', { name: 7 }],
    ['abbreviations, which have their own route', { name: `${T}Bad`, abbreviations: ['CS'] }],
    ['a field it does not take', { name: `${T}Bad`, albums: { connect: [] } }],
  ])('returns 406 for %s', async (_case, body) => {
    const res = await request(app).post('/api/label').set(as(user)).send(body);
    expect(res.status).toBe(406);
  });

  it('returns 409 for the same name, ignoring case and surrounding space', async () => {
    await make('Twin');
    const res = await request(app).post('/api/label').set(as(user)).send({ name: ` ${T}TWIN ` });
    expect(res.status).toBe(409);
  });

  // Compared in JS, not with Prisma's insensitive equals (ILIKE), where `_`
  // and `%` are wildcards.
  it('does not treat _ or % in a name as a wildcard', async () => {
    await make('A_B');
    const res = await request(app).post('/api/label').set(as(user)).send({ name: `${T}AXB` });
    expect(res.status).toBe(201);
  });

  it('returns 401 without an identified user', async () => {
    const res = await request(app).post('/api/label').set({ 'x-user-email': 'nobody@example.com' }).send({ name: `${T}X` });
    expect(res.status).toBe(401);
  });
});

describe('GET /api/label', () => {
  it('lists every label by name, each with its abbreviations as { id, abbreviation }', async () => {
    await make('List B', ['ST', 'T']);
    await make('List A');
    const res = await request(app).get('/api/label').set(as(user));
    expect(res.status).toBe(200);
    const ours = res.body.data.filter((l: { name: string }) => l.name.startsWith(`${T}List`));
    expect(ours.map((l: { name: string }) => l.name)).toEqual([`${T}List A`, `${T}List B`]);
    expect(ours[1].abbreviations.map((a: { abbreviation: string }) => a.abbreviation)).toEqual(['ST', 'T']);
    expect(Object.keys(ours[1].abbreviations[0]).sort()).toEqual(['abbreviation', 'id']);
  });

  it('returns 406 for a query parameter it does not take', async () => {
    expect((await request(app).get('/api/label?foo=1').set(as(user))).status).toBe(406);
  });

  it('returns one by id with its abbreviations, and 404 with data:null when missing', async () => {
    const label = await make('ById', ['BLP', 'BST']);
    const res = await request(app).get(`/api/label/${label.id}`).set(as(user));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: label.id, name: `${T}ById` });
    expect(res.body.data.abbreviations).toHaveLength(2);
    const gone = await request(app).get(`/api/label/${MISSING}`).set(as(user));
    expect(gone.status).toBe(404);
    expect(gone.body.data).toBeNull();
  });
});

describe('PATCH /api/label/:id', () => {
  it('renames, and leaves the abbreviations alone', async () => {
    const label = await make('Old', ['CL']);
    const res = await request(app).patch(`/api/label/${label.id}`).set(as(user)).send({ name: `${T}New` });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: `${T}New` });
    expect(res.body.data.abbreviations.map((a: { abbreviation: string }) => a.abbreviation)).toEqual(['CL']);
  });

  it('saves unchanged, or a case-only change, without calling itself a duplicate', async () => {
    const label = await make('Same');
    expect((await request(app).patch(`/api/label/${label.id}`).set(as(user)).send({ name: `${T}Same` })).status).toBe(200);
    expect((await request(app).patch(`/api/label/${label.id}`).set(as(user)).send({ name: `${T}SAME` })).status).toBe(200);
  });

  it('returns 409 when the new name is another label', async () => {
    await make('Taken');
    const label = await make('Free');
    const res = await request(app).patch(`/api/label/${label.id}`).set(as(user)).send({ name: `${T}taken` });
    expect(res.status).toBe(409);
  });

  it('returns 406 for a blank or cleared name or abbreviations, and 404 for a missing id', async () => {
    const label = await make('KeepName');
    expect((await request(app).patch(`/api/label/${label.id}`).set(as(user)).send({ name: null })).status).toBe(406);
    expect((await request(app).patch(`/api/label/${label.id}`).set(as(user)).send({ name: ' ' })).status).toBe(406);
    expect((await request(app).patch(`/api/label/${label.id}`).set(as(user)).send({ abbreviations: [] })).status).toBe(406);
    expect((await request(app).patch(`/api/label/${MISSING}`).set(as(user)).send({ name: 'x' })).status).toBe(404);
  });
});

describe('DELETE /api/label/:id', () => {
  it('returns 403 for a non-admin', async () => {
    const label = await make('NoDelete');
    expect((await request(app).delete(`/api/label/${label.id}`).set(as(user))).status).toBe(403);
  });

  it('lets an admin delete an unused label, abbreviations and all, then 404s', async () => {
    const label = await make('Unused', ['A', 'AS']);
    expect((await request(app).delete(`/api/label/${label.id}`).set(as(admin))).status).toBe(200);
    expect(await prisma.label_abbreviation.count({ where: { labelId: label.id } })).toBe(0);
    expect((await request(app).delete(`/api/label/${label.id}`).set(as(admin))).status).toBe(404);
  });

  it('returns 409 naming the albums while one is on the label, and the album keeps it', async () => {
    const collection = await prisma.collection.create({ data: { name: `${T}LabelColl`, kind: 'physical', ownerId: user.id } });
    const label = await make('InUse');
    const album = await prisma.album.create({ data: { collectionId: collection.id, title: `${T}LabelAlbum`, labelId: label.id } });
    const res = await request(app).delete(`/api/label/${label.id}`).set(as(admin));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/1 album/);
    expect((await prisma.album.findUnique({ where: { id: album.id } }))?.labelId).toBe(label.id);
  });
});
