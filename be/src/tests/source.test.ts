import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader, createTestAdmin } from './setup.js';

// `source` is global and unscoped, like `artist` (see policy.ts): one list of
// record stores for the whole family (#151). Any active user reads and writes;
// delete is admin-only, and refused while a copy came from there.

const MISSING = '00000000-0000-0000-0000-000000000000';

let user: { id: string; email: string };
let admin: { id: string; email: string };

const as = (who: { email: string }) => authHeader(who.email);
const make = (name: string, city: string | null = null, state: string | null = null) =>
  prisma.source.create({ data: { type: 'store', name: `${T}${name}`, city, state } });

beforeAll(async () => {
  await cleanupTestData();
  user = await prisma.user.create({ data: { email: `${T}source-user@example.com`, status: 'active' } });
  admin = await createTestAdmin('source-admin');
});
afterAll(async () => { await cleanupTestData(); });

describe('POST /api/source', () => {
  it('creates a store with name, city and state, trimmed', async () => {
    const res = await request(app).post('/api/source').set(as(user))
      .send({ name: ` ${T}Vault `, city: ' Austin ', state: ' TX ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ type: 'store', name: `${T}Vault`, city: 'Austin', state: 'TX' });
  });

  it('needs only a name: an online seller has no city', async () => {
    const res = await request(app).post('/api/source').set(as(user)).send({ name: `${T}Online`, city: '  ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ city: null, state: null });
  });

  it.each([
    ['no name', {}],
    ['a blank name', { name: '  ' }],
    ['a name that is not text', { name: 7 }],
    ['a city that is not text', { name: `${T}Bad`, city: { set: 'x' } }],
    ['a field it does not take', { name: `${T}Bad`, copies: { connect: [] } }],
  ])('returns 406 for %s', async (_case, body) => {
    const res = await request(app).post('/api/source').set(as(user)).send(body);
    expect(res.status).toBe(406);
  });

  it('returns 409 for the same name, city and state, ignoring case', async () => {
    await make('Twin', 'Austin', 'TX');
    const res = await request(app).post('/api/source').set(as(user))
      .send({ name: `${T}TWIN`, city: 'austin', state: 'tx' });
    expect(res.status).toBe(409);
  });

  it('treats two stores with no city or state as the same place', async () => {
    await make('Nowhere');
    const res = await request(app).post('/api/source').set(as(user)).send({ name: `${T}nowhere` });
    expect(res.status).toBe(409);
  });

  it('allows the same name in another city', async () => {
    await make('Chain', 'Berkeley', 'CA');
    const res = await request(app).post('/api/source').set(as(user))
      .send({ name: `${T}Chain`, city: 'San Francisco', state: 'CA' });
    expect(res.status).toBe(201);
  });

  it('returns 401 without an identified user', async () => {
    const res = await request(app).post('/api/source').set({ 'x-user-email': 'nobody@example.com' }).send({ name: `${T}X` });
    expect(res.status).toBe(401);
  });
});

describe('GET /api/source', () => {
  it('lists every source by name, for any active user', async () => {
    await make('List B');
    await make('List A');
    const res = await request(app).get('/api/source').set(as(user));
    expect(res.status).toBe(200);
    const names = res.body.data.map((s: { name: string }) => s.name).filter((n: string) => n.startsWith(`${T}List`));
    expect(names).toEqual([`${T}List A`, `${T}List B`]);
  });

  it('returns one by id, and 404 with data:null when missing', async () => {
    const store = await make('ById', 'Waco', 'TX');
    const res = await request(app).get(`/api/source/${store.id}`).set(as(user));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: store.id, city: 'Waco' });
    const gone = await request(app).get(`/api/source/${MISSING}`).set(as(user));
    expect(gone.status).toBe(404);
    expect(gone.body.data).toBeNull();
  });
});

describe('PATCH /api/source/:id', () => {
  it('changes only what is sent, and null clears', async () => {
    const store = await make('Edit', 'Waco', 'TX');
    const res = await request(app).patch(`/api/source/${store.id}`).set(as(user)).send({ city: null });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: `${T}Edit`, city: null, state: 'TX' });
  });

  it('saves unchanged without calling itself a duplicate', async () => {
    const store = await make('Same', 'Waco', 'TX');
    const res = await request(app).patch(`/api/source/${store.id}`).set(as(user))
      .send({ name: `${T}Same`, city: 'Waco', state: 'TX' });
    expect(res.status).toBe(200);
  });

  it('returns 409 when the edit lands on another store', async () => {
    await make('Taken', 'Waco', 'TX');
    const store = await make('Taken', 'Dallas', 'TX');
    const res = await request(app).patch(`/api/source/${store.id}`).set(as(user)).send({ city: 'waco' });
    expect(res.status).toBe(409);
  });

  it('returns 406 for a cleared name and 404 for a missing id', async () => {
    const store = await make('KeepName');
    expect((await request(app).patch(`/api/source/${store.id}`).set(as(user)).send({ name: null })).status).toBe(406);
    expect((await request(app).patch(`/api/source/${MISSING}`).set(as(user)).send({ name: 'x' })).status).toBe(404);
  });
});

describe('DELETE /api/source/:id', () => {
  it('returns 403 for a non-admin', async () => {
    const store = await make('NoDelete');
    expect((await request(app).delete(`/api/source/${store.id}`).set(as(user))).status).toBe(403);
  });

  it('lets an admin delete an unused store, then 404s', async () => {
    const store = await make('Unused');
    expect((await request(app).delete(`/api/source/${store.id}`).set(as(admin))).status).toBe(200);
    expect((await request(app).delete(`/api/source/${store.id}`).set(as(admin))).status).toBe(404);
  });

  describe('while a copy came from there', () => {
    let storeId: string;
    let copyId: string;
    beforeAll(async () => {
      const collection = await prisma.collection.create({ data: { name: `${T}SrcColl`, kind: 'physical', ownerId: user.id } });
      const album = await prisma.album.create({ data: { collectionId: collection.id, title: `${T}SrcAlbum` } });
      const location = await prisma.location.create({ data: { name: `${T}SrcLoc`, kind: 'physical', collectionId: collection.id } });
      const owner = await prisma.owner.create({ data: { name: `${T}SrcOwner` } });
      storeId = (await make('InUse')).id;
      copyId = (await prisma.copy.create({
        data: { albumId: album.id, locationId: location.id, ownerId: owner.id, sourceId: storeId },
      })).id;
    });

    it('returns 409 naming the copies, and the copy keeps its store', async () => {
      const res = await request(app).delete(`/api/source/${storeId}`).set(as(admin));
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/1 copy/);
      expect((await prisma.copy.findUnique({ where: { id: copyId } }))?.sourceId).toBe(storeId);
    });

    // It was ON DELETE SET NULL, which would quietly blank the store instead.
    it('the DB itself refuses too', async () => {
      await expect(prisma.source.delete({ where: { id: storeId } })).rejects.toMatchObject({ code: 'P2003' });
    });

    it('a copy can drop its store with sourceId null', async () => {
      const res = await request(app).patch(`/api/copy/${copyId}`).set(as(user)).send({ sourceId: null });
      expect(res.status).toBe(200);
      expect(res.body.data.source).toBeNull();
    });
  });
});
