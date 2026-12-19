import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// An artist's MusicBrainz id and kind (#168), so a credits import matches
// people by id before name. Both optional on create and update.

let user: { email: string };
const MB = '601e7466-0a1b-4b66-9b2c-6b6b6b6b6b6b';
const post = (body: Record<string, unknown>) => request(app).post('/api/artist').set(authHeader(user.email)).send(body);
const patch = (id: string, body: Record<string, unknown>) => request(app).patch(`/api/artist/${id}`).set(authHeader(user.email)).send(body);

beforeAll(async () => {
  await cleanupTestData();
  user = await prisma.user.create({ data: { email: `${T}mb-artist@example.com`, status: 'active' } });
});
afterAll(async () => { await cleanupTestData(); });

describe('artist musicbrainzId and kind', () => {
  it('create takes both, the id lowercased; left out, kind is unknown', async () => {
    const res = await post({ name: `${T}Art Blakey`, musicbrainzId: MB.toUpperCase(), kind: 'person' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ musicbrainzId: MB, kind: 'person' });
    const plain = await post({ name: `${T}Plain` });
    expect(plain.body.data).toMatchObject({ musicbrainzId: null, kind: 'unknown' });
  });

  it('update sets and clears the id, and changes the kind', async () => {
    const { id } = (await post({ name: `${T}Later` })).body.data;
    const other = '11111111-2222-4333-8444-555555555555';
    expect((await patch(id, { musicbrainzId: other, kind: 'group' })).body.data).toMatchObject({ musicbrainzId: other, kind: 'group' });
    expect((await patch(id, { musicbrainzId: null })).body.data).toMatchObject({ musicbrainzId: null, kind: 'group' });
  });

  it('409s an id another artist has', async () => {
    const res = await post({ name: `${T}Twin`, musicbrainzId: MB });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/musicbrainzId/);
  });

  it.each([
    ['a non-uuid id', { musicbrainzId: 'nope' }, /musicbrainzId/],
    ['an unknown kind', { kind: 'band' }, /kind must be one of person, group, unknown/],
  ])('406s %s', async (_case, extra, message) => {
    const res = await post({ name: `${T}Bad`, ...extra });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(message);
  });
});
