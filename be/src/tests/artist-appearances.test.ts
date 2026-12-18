import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// What an artist played on (#168): GET /api/artist/:id carries `appearances`,
// one entry per album they're credited on, with each role, its detail and the
// tracks it covers (positions; none = the whole album). Only albums in the
// caller's collections, never a count of the rest. `memberOf` is [] until #170.

let owner: { id: string; email: string };
let other: { id: string; email: string };
let admin: { id: string; email: string };
let mine: string;
let theirs: string;
let morgan: string;

const read = (u: { email: string }) => request(app).get(`/api/artist/${morgan}`).set(authHeader(u.email));

beforeAll(async () => {
  await cleanupTestData();
  owner = await prisma.user.create({ data: { email: `${T}appear-owner@example.com`, status: 'active' } });
  other = await prisma.user.create({ data: { email: `${T}appear-other@example.com`, status: 'active' } });
  admin = await prisma.user.create({ data: { email: `${T}appear-admin@example.com`, status: 'active', isAdmin: true } });
  mine = (await prisma.collection.create({ data: { name: `${T}AppearMine`, kind: 'physical', ownerId: owner.id } })).id;
  theirs = (await prisma.collection.create({ data: { name: `${T}AppearTheirs`, kind: 'physical', ownerId: other.id } })).id;
  morgan = (await prisma.artist.create({ data: { name: `${T}Lee Morgan` } })).id;
  const lion = (await prisma.artist.create({ data: { name: `${T}Alfred Lion` } })).id;
  const post = (u: { email: string }, body: Record<string, unknown>) =>
    request(app).post('/api/album').set(authHeader(u.email)).send(body);
  await post(owner, {
    collectionId: mine, title: `${T}Moanin`, year: 1958, format: 'LP',
    tracks: [{ position: 'A1', title: 'Moanin’' }, { position: 'A2', title: 'Are You Real?' }],
    credits: [
      { artistId: morgan, role: 'performer', detail: 'trumpet', track: 0 },
      { artistId: morgan, role: 'performer', detail: 'trumpet', track: 1 },
      { artistId: morgan, role: 'composer', track: 1 },
      { artistId: lion, role: 'producer' },
    ],
  });
  await post(owner, { collectionId: mine, title: `${T}Sidewinder`, credits: [{ artistId: morgan, role: 'arranger' }] });
  await post(other, { collectionId: theirs, title: `${T}Hidden`, credits: [{ artistId: morgan, role: 'performer', detail: 'trumpet' }] });
});
afterAll(async () => { await cleanupTestData(); });

describe('artist appearances', () => {
  it('lists each album once, by title, with roles grouped and their tracks', async () => {
    const res = await read(owner);
    expect(res.status).toBe(200);
    expect(res.body.data.appearances).toEqual([
      {
        album: { id: expect.any(String), title: `${T}Moanin`, format: 'LP', year: 1958, collection: { id: mine, name: `${T}AppearMine` } },
        roles: [
          { role: 'performer', detail: 'trumpet', tracks: ['A1', 'A2'] },
          { role: 'composer', detail: null, tracks: ['A2'] },
        ],
      },
      {
        album: { id: expect.any(String), title: `${T}Sidewinder`, format: null, year: null, collection: { id: mine, name: `${T}AppearMine` } },
        roles: [{ role: 'arranger', detail: null, tracks: [] }],
      },
    ]);
  });

  it('never shows an album from a collection the caller can’t see', async () => {
    const titles = (await read(owner)).body.data.appearances.map((a: { album: { title: string } }) => a.album.title);
    expect(titles).not.toContain(`${T}Hidden`);
    expect(JSON.stringify((await read(owner)).body)).not.toContain('Hidden');
  });

  it('shows the other collection’s to its owner, and everything to an admin', async () => {
    expect((await read(other)).body.data.appearances.map((a: { album: { title: string } }) => a.album.title)).toEqual([`${T}Hidden`]);
    expect((await read(admin)).body.data.appearances).toHaveLength(3);
  });

  it('carries memberOf as [] until #170, and the new artist fields', async () => {
    const { data } = (await read(owner)).body;
    expect(data.memberOf).toEqual([]);
    expect(data).toMatchObject({ kind: 'unknown', musicbrainzId: null });
  });

  it('is [] for an artist with no credits', async () => {
    const lone = (await prisma.artist.create({ data: { name: `${T}Nobody` } })).id;
    const res = await request(app).get(`/api/artist/${lone}`).set(authHeader(owner.email));
    expect(res.body.data.appearances).toEqual([]);
  });
});
