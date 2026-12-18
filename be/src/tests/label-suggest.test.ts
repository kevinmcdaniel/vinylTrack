import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader } from './setup.js';

// GET /api/label?catalogNumber= (#164): a read-only suggestion. The labels
// with an abbreviation that starts the catalog number, compared by catalogKey
// (case, spaces and dashes ignored), longest matching abbreviation first. It
// never decides an album's label; the caller offers it for a person to pick.

let user: { id: string; email: string };

const as = (who: { email: string }) => authHeader(who.email);
const make = (name: string, abbreviations: string[] = []) =>
  prisma.label.create({
    data: { name: `${T}${name}`, abbreviations: { create: abbreviations.map((abbreviation) => ({ abbreviation })) } },
  });
// Only this file's labels: the dev DB also holds seeded ones.
const suggest = async (catalogNumber: string) => {
  const res = await request(app).get('/api/label').query({ catalogNumber }).set(as(user));
  return { status: res.status, body: res.body, names: (res.body.data ?? []).map((l: { name: string }) => l.name.replace(T, '')).filter((n: string) => n.startsWith('S·')) };
};

beforeAll(async () => {
  await cleanupTestData();
  user = await prisma.user.create({ data: { email: `${T}suggest-user@example.com`, status: 'active' } });
  await make('S·Columbia', ['CL', 'CS']);
  await make('S·Blue Note', ['BLP', 'BST']);
  await make('S·B Records', ['B']);
  await make('S·Capitol', ['T', 'ST']);
  await make('S·Stereo Two', ['ST']);
  await make('S·Digits only');
});
afterAll(async () => { await cleanupTestData(); });

describe('GET /api/label?catalogNumber=', () => {
  it('suggests the label whose abbreviation starts the catalog number', async () => {
    const { status, names } = await suggest('CS 9914');
    expect(status).toBe(200);
    expect(names).toEqual(['S·Columbia']);
  });

  it('ignores case, spaces and dashes on either side', async () => {
    expect((await suggest('cs9914')).names).toEqual(['S·Columbia']);
    expect((await suggest('C-S 9914')).names).toEqual(['S·Columbia']);
  });

  it('ranks the longest matching abbreviation first', async () => {
    expect((await suggest('BST 84003')).names).toEqual(['S·Blue Note', 'S·B Records']);
  });

  it('lists every label that shares the abbreviation, by name', async () => {
    expect((await suggest('ST 1234')).names).toEqual(['S·Capitol', 'S·Stereo Two']);
  });

  it('returns each label once, with all its abbreviations', async () => {
    const { body } = await suggest('CL 1355');
    const columbia = body.data.filter((l: { name: string }) => l.name === `${T}S·Columbia`);
    expect(columbia).toHaveLength(1);
    expect(columbia[0].abbreviations.map((a: { abbreviation: string }) => a.abbreviation)).toEqual(['CL', 'CS']);
  });

  it('returns [] when no abbreviation fits, including bare digits', async () => {
    expect((await suggest('84003')).names).toEqual([]);
    expect((await suggest('ZZ 1')).names).toEqual([]);
  });

  it('returns [] for a blank catalog number', async () => {
    const { status, body } = await suggest('  - ');
    expect(status).toBe(200);
    expect(body.data).toEqual([]);
  });

  it('needs the abbreviation at the start, not anywhere in it', async () => {
    expect((await suggest('X CS 1')).names).toEqual([]);
  });

  it('returns 406 when catalogNumber is repeated', async () => {
    const res = await request(app).get('/api/label?catalogNumber=CS&catalogNumber=CL').set(as(user));
    expect(res.status).toBe(406);
  });

  it('still lists every label without it', async () => {
    const res = await request(app).get('/api/label').set(as(user));
    const ours = res.body.data.filter((l: { name: string }) => l.name.startsWith(`${T}S·`));
    expect(ours).toHaveLength(6);
  });
});
