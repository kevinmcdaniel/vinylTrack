import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// Every request body and list query is checked before anything else runs
// (#136 part A): an unknown field, a wrong type or a repeated query param is a
// 406 naming it, never a 500 and never silently accepted. Validation touches
// no database, so ids here can be made up: nothing gets far enough to look.
let member: { email: string };
let admin: { email: string };

beforeAll(async () => {
  await cleanupTestData();
  member = await prisma.user.create({ data: { email: `${T}val-member@example.com`, status: 'active' } });
  admin = await prisma.user.create({ data: { email: `${T}val-admin@example.com`, status: 'active', isAdmin: true } });
});
afterAll(async () => { await cleanupTestData(); });

type Method = 'post' | 'patch';
const send = (method: Method, path: string, body: unknown, who = member) =>
  request(app)[method](`/api${path}`).set(authHeader(who.email)).send(body as object);

// [method, path, field to break, wrong value, a body that's otherwise fine]
const WRONG_TYPES: [Method, string, string, unknown, Record<string, unknown>][] = [
  ['post', '/artist', 'name', 123, { name: 'A' }],
  ['post', '/artist', 'sortName', ['x'], { name: 'A' }],
  ['patch', '/artist/x', 'notes', 5, {}],
  ['post', '/owner', 'name', ['a'], { name: 'A' }],
  ['patch', '/owner/x', 'name', {}, {}],
  ['post', '/location', 'name', {}, { name: 'L', kind: 'physical', collectionId: 'c' }],
  ['post', '/location', 'collectionId', 7, { name: 'L', kind: 'physical', collectionId: 'c' }],
  ['patch', '/location/x', 'parentLocationId', 7, {}],
  ['post', '/album', 'collectionId', 1, { collectionId: 'c', title: 'T' }],
  ['post', '/album', 'title', true, { collectionId: 'c', title: 'T' }],
  ['post', '/album', 'artistIds', 'a,b', { collectionId: 'c', title: 'T' }],
  ['patch', '/album/x', 'genre', 3, {}],
  ['post', '/copy', 'albumId', 1, { albumId: 'a', locationId: 'l', ownerId: 'o' }],
  ['post', '/copy', 'condition', 9, { albumId: 'a', locationId: 'l', ownerId: 'o' }],
  ['patch', '/copy/x', 'locationId', ['l'], {}],
  ['post', '/want', 'collectionId', 1, { collectionId: 'c', albumId: 'a', priority: 'must-have' }],
  ['post', '/want', 'priority', 2, { collectionId: 'c', albumId: 'a', priority: 'must-have' }],
  ['patch', '/want/x', 'notes', {}, {}],
  ['post', '/want/x/found', 'ownerId', 5, { locationId: 'l' }],
];

describe('request bodies (#136)', () => {
  it.each(WRONG_TYPES)('%s %s with a wrong-typed %s is a 406 naming it', async (method, path, field, value, body) => {
    const res = await send(method, path, { ...body, [field]: value });
    expect(res.status).toBe(406);
    expect(res.body.message).toContain(field);
  });

  it.each([
    ['post', '/artist', { name: 'A' }],
    ['patch', '/artist/x', {}],
    ['post', '/owner', { name: 'A' }],
    ['post', '/location', { name: 'L', kind: 'physical', collectionId: 'c' }],
    ['patch', '/location/x', {}],
    ['post', '/album', { collectionId: 'c', title: 'T' }],
    ['patch', '/album/x', {}],
    ['post', '/copy', { albumId: 'a', locationId: 'l', ownerId: 'o' }],
    ['patch', '/copy/x', {}],
    ['post', '/want', { collectionId: 'c', albumId: 'a', priority: 'must-have' }],
    ['patch', '/want/x', {}],
    ['post', '/want/x/found', { locationId: 'l' }],
  ] as [Method, string, Record<string, unknown>][])('%s %s refuses an unknown field', async (method, path, body) => {
    const res = await send(method, path, { ...body, bogus: 1 });
    expect(res.status).toBe(406);
    expect(res.body.message).toContain('bogus');
  });

  it('refuses a body that is not an object', async () => {
    const res = await request(app).post('/api/artist').set(authHeader(member.email)).set('content-type', 'application/json').send('["A"]');
    expect(res.status).toBe(406);
  });

  // A location may not change collections (#53); sending one is refused, not ignored.
  it('refuses collectionId on a location update', async () => {
    const res = await send('patch', '/location/x', { collectionId: 'c2' });
    expect(res.status).toBe(406);
    expect(res.body.message).toContain('collectionId');
  });

  it('still lets null clear an optional field', async () => {
    const res = await send('patch', '/artist/x', { sortName: null, notes: null });
    expect(res.status).toBe(404); // past validation; the made-up id just doesn't exist
  });

  // #102: linking an owner to an account is admin-only, and says so before
  // anything about the value's shape.
  it('keeps a non-admin userId on owner a 403', async () => {
    expect((await send('post', '/owner', { name: 'A', userId: 7 })).status).toBe(403);
    expect((await send('post', '/owner', { name: 'A', userId: 7 }, admin)).status).toBe(406);
  });
});

describe('list queries (#136)', () => {
  const get = (path: string) => request(app).get(`/api${path}`).set(authHeader(member.email));

  it.each([
    '/album?q=a&q=b',
    '/album?collectionId=a&collectionId=b',
    '/album/matches?collectionId=c&title=a&title=b',
    '/copy?locationId=a&locationId=b',
    '/want?collectionId=a&collectionId=b',
    '/location?collectionId=a&collectionId=b',
  ])('%s: a repeated param is a 406', async (path) => {
    expect((await get(path)).status).toBe(406);
  });

  it.each([
    '/album?bogus=1',
    '/copy?bogus=1',
    '/want?bogus=1',
    '/location?bogus=1',
    '/artist?q=a',
    '/owner?bogus=1',
    '/source?bogus=1',
    '/collection?bogus=1',
  ])('%s: an unknown param is a 406', async (path) => {
    const res = await get(path);
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(/bogus|q/);
  });

  it.each([
    '/album?collectionId=c&q=x&artistId=a&format=LP&genre=Jazz&includeCopies=true',
    '/copy?locationId=l&includeSublocations=true',
    '/want?collectionId=c&includeMatches=true',
    '/location?collectionId=c',
    '/artist',
  ])('%s: the params the FE sends still pass', async (path) => {
    expect((await get(path)).status).toBe(200);
  });
});
