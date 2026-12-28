import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// An artist's Discogs id (#169), beside its MusicBrainz one, so a credits
// import from Discogs matches people by id before name.

let user: { email: string };
const ID = '999000111';
const post = (body: Record<string, unknown>) => request(app).post('/api/artist').set(authHeader(user.email)).send(body);
const patch = (id: string, body: Record<string, unknown>) => request(app).patch(`/api/artist/${id}`).set(authHeader(user.email)).send(body);

beforeAll(async () => {
  await cleanupTestData();
  user = await prisma.user.create({ data: { email: `${T}dc-artist@example.com`, status: 'active' } });
});
afterAll(async () => { await cleanupTestData(); });

describe('artist discogsId', () => {
  it('is set on create, changed and cleared on update, and left alone otherwise', async () => {
    const { id, ...made } = (await post({ name: `${T}Lee Morgan`, discogsId: ` ${ID} ` })).body.data;
    expect(made.discogsId).toBe(ID);
    expect((await patch(id, { notes: 'x' })).body.data.discogsId).toBe(ID);
    expect((await patch(id, { discogsId: null })).body.data.discogsId).toBeNull();
    expect((await patch(id, { discogsId: ID })).body.data.discogsId).toBe(ID);
  });

  it('409s an id another artist has', async () => {
    const res = await post({ name: `${T}Twin`, discogsId: ID });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/discogsId/);
  });

  it.each(['abc', '0', 29976, '1.5'])('406s %j', async (discogsId) => {
    const res = await post({ name: `${T}Bad`, discogsId });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(/discogsId must be a Discogs artist number/);
  });
});
