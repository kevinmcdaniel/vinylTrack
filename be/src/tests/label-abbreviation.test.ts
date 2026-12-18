import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// A label's catalog-number abbreviations (#164) are written through their own
// routes, one row per call: add one, remove one. No edit: a typo is remove +
// add. Same access as editing a label: any active user.

const MISSING = '00000000-0000-0000-0000-000000000000';

let user: { id: string; email: string };

const as = (who: { email: string }) => authHeader(who.email);
const make = (name: string, abbreviations: string[] = []) =>
  prisma.label.create({
    data: { name: `${T}${name}`, abbreviations: { create: abbreviations.map((abbreviation) => ({ abbreviation })) } },
    include: { abbreviations: true },
  });
const add = (labelId: string, body: unknown) =>
  request(app).post(`/api/label/${labelId}/abbreviation`).set(as(user)).send(body as object);
const abbreviationsOf = async (labelId: string) =>
  (await prisma.label_abbreviation.findMany({ where: { labelId }, orderBy: { abbreviation: 'asc' } })).map((a) => a.abbreviation);

beforeAll(async () => {
  await cleanupTestData();
  user = await prisma.user.create({ data: { email: `${T}abbr-user@example.com`, status: 'active' } });
});
afterAll(async () => { await cleanupTestData(); });

describe('POST /api/label/:id/abbreviation', () => {
  it('adds one, trimmed and kept as typed, and returns the row', async () => {
    const label = await make('Columbia');
    const res = await add(label.id, { abbreviation: ' CS ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: expect.any(String), abbreviation: 'CS' });
    expect(await abbreviationsOf(label.id)).toEqual(['CS']);
  });

  it('adds a second one next to the first', async () => {
    const label = await make('Two', ['CL']);
    expect((await add(label.id, { abbreviation: 'CS' })).status).toBe(201);
    expect(await abbreviationsOf(label.id)).toEqual(['CL', 'CS']);
  });

  it.each([
    ['no abbreviation', {}],
    ['a blank one', { abbreviation: '  ' }],
    ['only dashes and spaces', { abbreviation: ' - ' }],
    ['one that is not text', { abbreviation: 7 }],
    ['null', { abbreviation: null }],
    ['a field it does not take', { abbreviation: 'CS', labelId: MISSING }],
  ])('returns 406 for %s', async (_case, body) => {
    const label = await make('Bad');
    expect((await add(label.id, body)).status).toBe(406);
    expect(await abbreviationsOf(label.id)).toEqual([]);
  });

  it.each([['the same'], ['another case'], ['other spaces or dashes']])('returns 409 for %s on that label', async (variant) => {
    const label = await make(`Dup ${variant}`, ['BST']);
    const typed = { 'the same': 'BST', 'another case': 'bst', 'other spaces or dashes': 'B-ST' }[variant]!;
    expect((await add(label.id, { abbreviation: typed })).status).toBe(409);
    expect(await abbreviationsOf(label.id)).toEqual(['BST']);
  });

  // The unique index is on the raw text, so `BST` and `b-st` would both pass
  // it: the check and the insert run serializably, and the loser re-reads.
  it('keeps one of two look-alikes added at the same time, and 409s the other', async () => {
    for (let round = 0; round < 5; round++) {
      const label = await make(`Race ${round}`);
      const results = await Promise.all([add(label.id, { abbreviation: 'BST' }), add(label.id, { abbreviation: 'b-st' })]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await abbreviationsOf(label.id)).toHaveLength(1);
    }
  });

  it('lets another label have the same one', async () => {
    await make('Share A', ['ST']);
    const b = await make('Share B');
    expect((await add(b.id, { abbreviation: 'ST' })).status).toBe(201);
  });

  it('returns 404 for a label that does not exist', async () => {
    expect((await add(MISSING, { abbreviation: 'CS' })).status).toBe(404);
  });

  it('shows up on the label', async () => {
    const label = await make('Shown');
    await add(label.id, { abbreviation: 'BLP' });
    const res = await request(app).get(`/api/label/${label.id}`).set(as(user));
    expect(res.body.data.abbreviations.map((a: { abbreviation: string }) => a.abbreviation)).toEqual(['BLP']);
  });

  it('returns 401 without an identified user', async () => {
    const label = await make('Anon');
    const res = await request(app).post(`/api/label/${label.id}/abbreviation`)
      .set({ 'x-user-email': 'nobody@example.com' }).send({ abbreviation: 'X' });
    expect(res.status).toBe(401);
  });
});

describe('DELETE /api/label/:id/abbreviation/:abbreviationId', () => {
  it('removes that one and leaves the rest', async () => {
    const label = await make('Remove', ['CL', 'CS']);
    const cl = label.abbreviations.find((a) => a.abbreviation === 'CL')!;
    const res = await request(app).delete(`/api/label/${label.id}/abbreviation/${cl.id}`).set(as(user));
    expect(res.status).toBe(200);
    expect(res.body.data).toBeNull();
    expect(await abbreviationsOf(label.id)).toEqual(['CS']);
  });

  it('lets a label end up with none', async () => {
    const label = await make('Last', ['T']);
    const res = await request(app).delete(`/api/label/${label.id}/abbreviation/${label.abbreviations[0]!.id}`).set(as(user));
    expect(res.status).toBe(200);
    expect(await abbreviationsOf(label.id)).toEqual([]);
  });

  it('returns 404 for one that belongs to another label, and leaves it', async () => {
    const owner = await make('Owner', ['BLP']);
    const other = await make('Other');
    const res = await request(app).delete(`/api/label/${other.id}/abbreviation/${owner.abbreviations[0]!.id}`).set(as(user));
    expect(res.status).toBe(404);
    expect(await abbreviationsOf(owner.id)).toEqual(['BLP']);
  });

  it('returns 404 for one that does not exist, or a second time', async () => {
    const label = await make('Twice', ['A']);
    const url = `/api/label/${label.id}/abbreviation/${label.abbreviations[0]!.id}`;
    expect((await request(app).delete(url).set(as(user))).status).toBe(200);
    expect((await request(app).delete(url).set(as(user))).status).toBe(404);
    expect((await request(app).delete(`/api/label/${label.id}/abbreviation/${MISSING}`).set(as(user))).status).toBe(404);
  });
});
