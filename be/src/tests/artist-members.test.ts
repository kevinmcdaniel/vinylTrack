import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { prisma } from '../database.js';
import { T, cleanupTestData, authHeader, createTestAdmin } from './setup.js';

// Who was in a group and when (#170). The whole list rides on the artist
// write, like an album's tracks and credits.

let user: { email: string };
let admin: { email: string };
const TIMMONS = 'a0000000-0000-4000-8000-000000000001';
const SHORTER = 'a0000000-0000-4000-8000-000000000002';
const GOLSON = 'a0000000-0000-4000-8000-000000000003';

const post = (body: Record<string, unknown>) => request(app).post('/api/artist').set(authHeader(user.email)).send(body);
const patch = (id: string, body: Record<string, unknown>) => request(app).patch(`/api/artist/${id}`).set(authHeader(user.email)).send(body);
const get = async (id: string) => (await request(app).get(`/api/artist/${id}`).set(authHeader(user.email))).body.data;
const make = async (name: string, extra: Record<string, unknown> = {}) => {
  const res = await post({ name: `${T}${name}`, ...extra });
  expect(res.status).toBe(201);
  return res.body.data.id as string;
};

beforeAll(async () => {
  await cleanupTestData();
  user = await prisma.user.create({ data: { email: `${T}members@example.com`, status: 'active' } });
  admin = await createTestAdmin('members-admin');
});
afterAll(async () => { await cleanupTestData(); });

describe('artist members', () => {
  it('update writes the list in order; the group reads members, the member reads memberOf', async () => {
    const group = await make('Messengers', { kind: 'group' });
    const morgan = await make('Lee Morgan', { kind: 'person' });
    const res = await patch(group, { members: [
      { memberId: morgan, memberName: ' Lee Morgan ', beginYear: 1958, endYear: 1961, detail: ' trumpet ' },
      { memberName: 'Jymie Merritt', beginYear: 1957, source: 'musicbrainz' },
      { memberId: morgan, memberName: 'Lee Morgan', beginYear: 1964, endYear: 1965 },
    ] });
    expect(res.status).toBe(200);
    expect((await get(group)).members).toEqual([
      { artist: { id: morgan, name: `${T}Lee Morgan` }, memberName: 'Lee Morgan', memberMusicbrainzId: null, beginYear: 1958, endYear: 1961, detail: 'trumpet', source: 'manual' },
      { artist: null, memberName: 'Jymie Merritt', memberMusicbrainzId: null, beginYear: 1957, endYear: null, detail: null, source: 'musicbrainz' },
      { artist: { id: morgan, name: `${T}Lee Morgan` }, memberName: 'Lee Morgan', memberMusicbrainzId: null, beginYear: 1964, endYear: 1965, detail: null, source: 'manual' },
    ]);
    const person = await get(morgan);
    expect(person.members).toEqual([]);
    expect(person.memberOf).toEqual([
      { artist: { id: group, name: `${T}Messengers` }, beginYear: 1958, endYear: 1961, detail: 'trumpet' },
      { artist: { id: group, name: `${T}Messengers` }, beginYear: 1964, endYear: 1965, detail: null },
    ]);
  });

  it('create takes members too', async () => {
    const group = await make('Created Group', { kind: 'group', members: [{ memberName: 'Someone' }] });
    expect((await get(group)).members).toMatchObject([{ memberName: 'Someone', artist: null }]);
  });

  it('replaces the list, leaves it alone when not sent, clears it on null and []', async () => {
    const group = await make('Replaced', { members: [{ memberName: 'A' }, { memberName: 'B' }] });
    await patch(group, { members: [{ memberName: 'C' }] });
    expect((await get(group)).members.map((m: { memberName: string }) => m.memberName)).toEqual(['C']);
    await patch(group, { notes: 'x' });
    expect((await get(group)).members).toHaveLength(1);
    await patch(group, { members: null });
    expect((await get(group)).members).toEqual([]);
    await patch(group, { members: [{ memberName: 'D' }] });
    await patch(group, { members: [] });
    expect((await get(group)).members).toEqual([]);
  });

  it.each([
    ['not a list', 'x', /members must be a list/],
    ['a non-object', ['x'], /members\[0\] must be an object/],
    ['an unknown field', [{ memberName: 'A', groupId: 'g' }], /members\[0\].*groupId/],
    ['no name', [{ memberName: 'A' }, { memberName: ' ' }], /members\[1\]\.memberName is required/],
    ['a text year', [{ memberName: 'A', beginYear: '1958' }], /members\[0\]\.beginYear/],
    ['an end before the beginning', [{ memberName: 'A', beginYear: 1961, endYear: 1958 }], /members\[0\]\.endYear/],
    ['a bad source', [{ memberName: 'A', source: 'web' }], /members\[0\]\.source must be one of/],
    ['a bad MusicBrainz id', [{ memberName: 'A', memberMusicbrainzId: 'nope' }], /members\[0\]\.memberMusicbrainzId/],
    ['an artist we lack', [{ memberName: 'A', memberId: 'missing' }], /members\[0\]\.memberId does not exist/],
  ])('406s %s and changes nothing', async (name, members, message) => {
    const group = await make(`Refuses ${name}`, { members: [{ memberName: 'Kept' }] });
    const res = await patch(group, { notes: 'changed', members });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(message);
    const after = await get(group);
    expect(after.notes).toBeNull();
    expect(after.members).toMatchObject([{ memberName: 'Kept' }]);
  });

  it('406s more than 500 members, and a group in itself', async () => {
    const group = await make('Limits');
    const many = Array.from({ length: 501 }, () => ({ memberName: 'A' }));
    expect((await patch(group, { members: many })).body.message).toMatch(/at most 500/);
    const self = await patch(group, { members: [{ memberName: 'Limits', memberId: group }] });
    expect(self.status).toBe(406);
    expect(self.body.message).toMatch(/members\[0\]\.memberId.*itself/);
  });

  it('a person can’t have members, whichever is set first', async () => {
    const person = await make('Person', { kind: 'person' });
    expect((await patch(person, { members: [{ memberName: 'A' }] })).status).toBe(406);
    expect((await patch(person, { members: [] })).status).toBe(200);
    expect((await post({ name: `${T}Person Two`, kind: 'person', members: [{ memberName: 'A' }] })).status).toBe(406);
    const group = await make('Turns Person', { kind: 'group', members: [{ memberName: 'A' }] });
    const res = await patch(group, { kind: 'person' });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(/person can't have members/);
    expect((await patch(group, { kind: 'person', members: [] })).status).toBe(200);
    expect((await patch(person, { kind: 'group', members: [{ memberName: 'A' }] })).status).toBe(200);
  });
});

describe('linking by MusicBrainz id', () => {
  it('links at write time when we already have the artist', async () => {
    const shorter = await make('Wayne Shorter', { musicbrainzId: SHORTER });
    const group = await make('Links Now', { members: [{ memberName: 'Wayne Shorter', memberMusicbrainzId: SHORTER.toUpperCase() }] });
    expect((await get(group)).members).toMatchObject([{ artist: { id: shorter }, memberMusicbrainzId: SHORTER }]);
  });

  it('links a waiting row when an artist is created with, or given, its id', async () => {
    const group = await make('Links Later', { members: [
      { memberName: 'Bobby Timmons', memberMusicbrainzId: TIMMONS },
      { memberName: 'Benny Golson', memberMusicbrainzId: GOLSON },
    ] });
    expect((await get(group)).members.map((m: { artist: unknown }) => m.artist)).toEqual([null, null]);
    const timmons = await make('Bobby Timmons', { musicbrainzId: TIMMONS });
    const golson = await make('Benny Golson');
    await patch(golson, { musicbrainzId: GOLSON });
    expect((await get(group)).members).toMatchObject([{ artist: { id: timmons } }, { artist: { id: golson } }]);
    expect((await get(timmons)).memberOf).toMatchObject([{ artist: { id: group } }]);
  });

  it('406s a memberId whose artist is a different MusicBrainz artist', async () => {
    const [has, sentId] = ['a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000006'];
    const ours = await make('Someone Else', { musicbrainzId: has });
    const group = await make('Mismatch');
    const res = await patch(group, { members: [{ memberName: 'A' }, { memberName: 'X', memberId: ours, memberMusicbrainzId: sentId }] });
    expect(res.status).toBe(406);
    expect(res.body.message).toMatch(/members\[1\]\.memberMusicbrainzId/);
    expect((await get(group)).members).toEqual([]);
    expect((await patch(group, { members: [{ memberName: 'X', memberId: ours, memberMusicbrainzId: has }] })).status).toBe(200);
  });

  it('never moves a row already linked to someone', async () => {
    const id = 'a0000000-0000-4000-8000-000000000004';
    const ours = await make('Already Linked');
    const group = await make('Keeps Link', { members: [{ memberName: 'X', memberId: ours, memberMusicbrainzId: id }] });
    await make('Has The Id', { musicbrainzId: id });
    expect((await get(group)).members).toMatchObject([{ artist: { id: ours } }]);
  });
});

describe('deleting', () => {
  const remove = (id: string) => request(app).delete(`/api/artist/${id}`).set(authHeader(admin.email));

  it('a member artist leaves the row with its name', async () => {
    const gone = await make('Gone');
    const group = await make('Loses One', { members: [{ memberName: 'Gone', memberId: gone, beginYear: 1960 }] });
    expect((await remove(gone)).status).toBe(200);
    expect((await get(group)).members).toMatchObject([{ artist: null, memberName: 'Gone', beginYear: 1960 }]);
  });

  it('a group takes its rows, and the member stays', async () => {
    const stays = await make('Stays');
    const group = await make('Goes', { members: [{ memberName: 'Stays', memberId: stays }] });
    expect((await remove(group)).status).toBe(200);
    expect((await get(stays)).memberOf).toEqual([]);
    expect(await prisma.artist_member.count({ where: { groupId: group } })).toBe(0);
  });
});
