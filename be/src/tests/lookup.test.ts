import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { T, cleanupTestData, authHeader } from './setup.js';
import { UpstreamError } from '../common/errorHandler.js';
import type * as Musicbrainz from '../common/musicbrainz.js';

// GET /api/lookup/musicbrainz/search and /release/:id (#16). MusicBrainz itself
// is replaced by a fake client here, so the suite never goes out; the client's
// own rules are in musicbrainz.test.ts. Read-only: nothing here writes an album.

const get = vi.fn<(path: string, params?: Record<string, string>) => Promise<unknown>>();
vi.mock('../common/musicbrainz.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Musicbrainz>()),
  musicbrainz: () => ({ get }),
}));

// Whether the server has a Discogs token (#169) decides if a link is passed on.
let discogsOn = false;
vi.mock('../common/discogs.js', () => ({ discogs: () => (discogsOn ? { get: vi.fn() } : null) }));

const { default: app } = await import('../app.js');
const { prisma } = await import('../database.js');

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/musicbrainz/${name}`, import.meta.url), 'utf8'));
// Our label carries the test prefix, so the fixture's label is renamed to
// match it: the dev database may already hold a real "Blue Note".
const BLUE_NOTE = `${T}Blue Note`;
const renameLabel = (json: string) => JSON.parse(json.replaceAll('"name": "Blue Note"', `"name": "${BLUE_NOTE}"`));
const SEARCH = renameLabel(JSON.stringify(fixture('search-blp-4003.json'), null, 2));
const RELEASE = renameLabel(JSON.stringify(fixture('release-moanin-1958.json'), null, 2));
const LP = '68cf83c9-3f68-4af2-9edd-37f22d5da600';

let active: { email: string };
let pending: { email: string };
let blueNote: { id: string; name: string };

const search = (query: string, who = active) =>
  request(app).get(`/api/lookup/musicbrainz/search?${query}`).set(authHeader(who.email));
const queryOf = (call: number) => get.mock.calls[call]![1]!.query;

beforeAll(async () => {
  await cleanupTestData();
  active = await prisma.user.create({ data: { email: `${T}lookup-active@example.com`, status: 'active' } });
  pending = await prisma.user.create({ data: { email: `${T}lookup-pending@example.com`, status: 'pending' } });
  blueNote = await prisma.label.create({ data: { name: BLUE_NOTE.toUpperCase() } });
});
afterAll(async () => { await cleanupTestData(); });
beforeEach(() => { get.mockReset(); });

describe('access', () => {
  it.each([
    ['search', '/api/lookup/musicbrainz/search?title=Moanin'],
    ['release', `/api/lookup/musicbrainz/release/${LP}`],
  ])('%s: 401 with nobody signed in, 401 for a pending user', async (_label, url) => {
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set(authHeader(pending.email))).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('GET /api/lookup/musicbrainz/search', () => {
  it('searches label + catalog number first, using our label\'s name', async () => {
    get.mockResolvedValueOnce(SEARCH);
    const res = await search(`labelId=${blueNote.id}&catalogNumber=BLP%204003&title=Moanin`);
    expect(res.status).toBe(200);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]![0]).toBe('release');
    expect(queryOf(0)).toBe(`catno:"BLP 4003" AND label:"${BLUE_NOTE.toUpperCase()}"`);
    expect(res.body.data.searchedBy).toBe('catalog-number');
    expect(res.body.data.candidates).toHaveLength(3);
    expect(res.body.data.candidates[0]).toMatchObject({ musicbrainzReleaseId: LP, labels: [{ name: BLUE_NOTE, catalogNumber: 'BLP 4003' }] });
  });

  it('searches a catalog number alone when no label is given', async () => {
    get.mockResolvedValueOnce(SEARCH);
    await search('catalogNumber=BLP%204003');
    expect(queryOf(0)).toBe('catno:"BLP 4003"');
  });

  it('falls back to barcode, then artist + title, until one finds something', async () => {
    get.mockResolvedValueOnce({ releases: [] }).mockResolvedValueOnce({ releases: [] }).mockResolvedValueOnce(SEARCH);
    const res = await search('catalogNumber=BLP%204003&barcode=753088400360&artist=Art%20Blakey&title=Moanin');
    expect(get.mock.calls.map((_, i) => queryOf(i))).toEqual([
      'catno:"BLP 4003"',
      'barcode:"753088400360"',
      'release:"Moanin" AND artist:"Art Blakey"',
    ]);
    expect(res.body.data.searchedBy).toBe('artist-title');
  });

  it('answers an empty list, never null, when nothing is found', async () => {
    get.mockResolvedValue({ releases: [] });
    const res = await search('title=Nothing%20Like%20It');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ searchedBy: null, candidates: [] });
  });

  it.each([
    ['nothing to search on', 'artist=Art%20Blakey'],
    ['an unknown param', 'title=Moanin&collectionId=x'],
    ['a repeated param', 'title=Moanin&title=Other'],
    ['an unknown label', 'labelId=00000000-0000-0000-0000-000000000000&catalogNumber=BLP%204003'],
  ])('406s %s, before calling out', async (_label, query) => {
    const res = await search(query);
    expect(res.status).toBe(406);
    expect(get).not.toHaveBeenCalled();
  });

  it('503s when MusicBrainz is unavailable', async () => {
    get.mockRejectedValueOnce(new UpstreamError('MusicBrainz lookup is busy; try again in a moment.'));
    const res = await search('title=Moanin');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ data: null, status: 503 });
  });
});

describe('GET /api/lookup/musicbrainz/release/:id', () => {
  it('returns the release as album fields, with our matching label', async () => {
    get.mockResolvedValueOnce(RELEASE);
    const res = await request(app).get(`/api/lookup/musicbrainz/release/${LP.toUpperCase()}`).set(authHeader(active.email));
    expect(res.status).toBe(200);
    expect(get.mock.calls[0]![0]).toBe(`release/${LP}`);
    expect(get.mock.calls[0]![1]).toEqual({ inc: 'artist-credits+labels+release-groups+media+genres+recordings+url-rels+artist-rels+recording-level-rels+work-rels+work-level-rels' });
    expect(res.body.data).toMatchObject({
      musicbrainzReleaseId: LP, title: 'Art Blakey and The Jazz Messengers', year: 1958, format: 'LP',
      catalogNumber: 'BLP 4003', label: { name: BLUE_NOTE, match: { id: blueNote.id, name: BLUE_NOTE.toUpperCase() } },
    });
  });

  // #169: the FE follows a link to the same pressing on Discogs, when it can read it.
  it('passes on the Discogs release it links to, only when Discogs is set up', async () => {
    const linked = { ...RELEASE, relations: [...(RELEASE.relations ?? []), { type: 'discogs', 'target-type': 'url', url: { resource: 'https://www.discogs.com/release/1234567' } }] };
    const read = async () => {
      get.mockResolvedValueOnce(linked);
      return (await request(app).get(`/api/lookup/musicbrainz/release/${LP}`).set(authHeader(active.email))).body.data.linkedDiscogsId;
    };
    expect(await read()).toBeNull();
    discogsOn = true;
    try { expect(await read()).toBe('1234567'); } finally { discogsOn = false; }
  });

  // #168: the relationship includes make a heavier read. When that read
  // fails upstream, the release is read again without them: the fields and
  // tracks still come, the personnel doesn't, and the answer says so.
  it('reads the release again without personnel when the full read fails', async () => {
    get.mockRejectedValueOnce(new UpstreamError('MusicBrainz lookup is unavailable right now; try again.'));
    get.mockResolvedValueOnce(RELEASE);
    const res = await request(app).get(`/api/lookup/musicbrainz/release/${LP}`).set(authHeader(active.email));
    expect(res.status).toBe(200);
    expect(get.mock.calls[1]![1]).toEqual({ inc: 'artist-credits+labels+release-groups+media+genres+recordings+url-rels' });
    expect(res.body.data).toMatchObject({ title: 'Art Blakey and The Jazz Messengers', people: [], credits: [], personnelSkipped: true });
  });

  it('carries personnelSkipped false on a full read', async () => {
    get.mockResolvedValueOnce(RELEASE);
    const res = await request(app).get(`/api/lookup/musicbrainz/release/${LP}`).set(authHeader(active.email));
    expect(res.body.data.personnelSkipped).toBe(false);
  });

  it('does not read again when the queue is busy', async () => {
    get.mockRejectedValueOnce(new UpstreamError('MusicBrainz lookup is busy; try again in a moment.'));
    const res = await request(app).get(`/api/lookup/musicbrainz/release/${LP}`).set(authHeader(active.email));
    expect(res.status).toBe(503);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('404s when MusicBrainz has no such release', async () => {
    get.mockResolvedValueOnce(null);
    const res = await request(app).get(`/api/lookup/musicbrainz/release/${LP}`).set(authHeader(active.email));
    expect(res.status).toBe(404);
    expect(res.body.data).toBeNull();
  });

  it('406s an id that is not a MusicBrainz id, before calling out', async () => {
    const res = await request(app).get('/api/lookup/musicbrainz/release/not-an-id').set(authHeader(active.email));
    expect(res.status).toBe(406);
    expect(get).not.toHaveBeenCalled();
  });
});
