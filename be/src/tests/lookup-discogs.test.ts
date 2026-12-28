import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { T, cleanupTestData, authHeader } from './setup.js';
import { UpstreamError } from '../common/errorHandler.js';
import type * as Discogs from '../common/discogs.js';

// GET /api/lookup/sources and /api/lookup/discogs/* (#169), with a fake
// client: the suite never calls Discogs and needs no token.

const get = vi.fn<(path: string, params?: Record<string, string>) => Promise<unknown>>();
let configured = true;
vi.mock('../common/discogs.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Discogs>()),
  discogs: () => (configured ? { get } : null),
}));

const { default: app } = await import('../app.js');
const { prisma } = await import('../database.js');

const read = (name: string) => readFileSync(new URL(`./fixtures/discogs/${name}`, import.meta.url), 'utf8');
const LABEL = `${T}Blue Note`;
const SEARCH = JSON.parse(read('search.json').replaceAll('"Blue Note"', `"${LABEL}"`));
const RELEASE = JSON.parse(read('release.json').replaceAll('"Blue Note"', `"${LABEL}"`));

let active: { email: string };
let label: { id: string; name: string };
const call = (path: string) => request(app).get(`/api/lookup/${path}`).set(authHeader(active.email));

beforeAll(async () => {
  await cleanupTestData();
  active = await prisma.user.create({ data: { email: `${T}discogs-active@example.com`, status: 'active' } });
  label = await prisma.label.create({ data: { name: LABEL.toUpperCase() } });
});
afterAll(async () => { await cleanupTestData(); });
beforeEach(() => { get.mockReset(); configured = true; });

describe('access and setup', () => {
  it.each(['sources', 'discogs/search?title=x', 'discogs/release/1'])('401s %s with nobody signed in', async (path) => {
    expect((await request(app).get(`/api/lookup/${path}`)).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
  });

  it('says which sources there are', async () => {
    expect((await call('sources')).body.data).toEqual({ musicbrainz: true, discogs: true });
    configured = false;
    expect((await call('sources')).body.data).toEqual({ musicbrainz: true, discogs: false });
  });

  it.each(['discogs/search?title=x', 'discogs/release/1'])('404s %s when there is no token', async (path) => {
    configured = false;
    const res = await call(path);
    expect(res.status).toBe(404);
    expect(res.body.message).toMatch(/not set up/);
  });
});

describe('GET /api/lookup/discogs/search', () => {
  it('searches label + catalog number first', async () => {
    get.mockResolvedValueOnce(SEARCH);
    const res = await call(`discogs/search?labelId=${label.id}&catalogNumber=BLP%204003&title=Moanin`);
    expect(res.status).toBe(200);
    expect(get.mock.calls).toEqual([['database/search', { type: 'release', per_page: '10', catno: 'BLP 4003', label: label.name }]]);
    expect(res.body.data.searchedBy).toBe('catalog-number');
    expect(res.body.data.candidates[0]).toMatchObject({ source: 'discogs', discogsReleaseId: '1234567' });
  });

  it('then the barcode, then artist and title', async () => {
    get.mockResolvedValue({ results: [] });
    const res = await call('discogs/search?catalogNumber=X&barcode=0%207777-84003%201&artist=Art%20Blakey&title=Moanin');
    expect(get.mock.calls.map(([, params]) => params)).toEqual([
      { type: 'release', per_page: '10', catno: 'X' },
      // Without the printed spaces and dashes.
      { type: 'release', per_page: '10', barcode: '07777840031' },
      { type: 'release', per_page: '10', release_title: 'Moanin', artist: 'Art Blakey' },
    ]);
    expect(res.body.data).toEqual({ searchedBy: null, candidates: [] });
  });

  it.each(['discogs/search?artist=x', 'discogs/search?title=x&labelId=nope', 'discogs/search?title=x&page=2'])('406s %s before calling out', async (path) => {
    expect((await call(path)).status).toBe(406);
    expect(get).not.toHaveBeenCalled();
  });

  it('503s with our own words when Discogs fails', async () => {
    get.mockRejectedValueOnce(new UpstreamError('Discogs lookup is busy; try again in a moment.'));
    const res = await call('discogs/search?title=x');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ data: null, message: 'Discogs lookup is busy; try again in a moment.' });
  });
});

describe('GET /api/lookup/discogs/release/:id', () => {
  it('maps the release and matches our label', async () => {
    get.mockResolvedValueOnce(RELEASE);
    const res = await call('discogs/release/1234567');
    expect(res.status).toBe(200);
    expect(get.mock.calls).toEqual([['releases/1234567']]);
    expect(res.body.data).toMatchObject({ source: 'discogs', discogsReleaseId: '1234567', label: { match: { id: label.id } } });
  });

  it('404s when Discogs has none', async () => {
    get.mockResolvedValueOnce(null);
    expect((await call('discogs/release/9')).status).toBe(404);
  });

  it.each(['abc', '0', '-1', '1.5', '12345678901', '68cf83c9-3f68-4af2-9edd-37f22d5da600'])('406s id %s before calling out', async (id) => {
    expect((await call(`discogs/release/${id}`)).status).toBe(406);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('GET /api/lookup/discogs/release/:id, its credits', () => {
  it('matches people by Discogs id, then offers a name', async () => {
    const known = await prisma.artist.create({ data: { name: `${T}L. Morgan`, discogsId: '999000222' } });
    const named = await prisma.artist.create({ data: { name: `${T}Benny Golson`, kind: 'person' } });
    get.mockResolvedValue({
      ...RELEASE,
      extraartists: [
        { id: 999000222, name: 'Lee Morgan', role: 'Trumpet', tracks: '' },
        { id: 999000333, name: `${T}benny golson`, role: 'Written-By', tracks: 'A1 to A2' },
      ],
    });
    const { people, credits } = (await call('discogs/release/1234567')).body.data;
    expect(people.map((p: { match: unknown }) => p.match)).toEqual([
      { id: known.id, name: known.name, kind: 'unknown', by: 'discogs' },
      { id: named.id, name: named.name, kind: 'person', by: 'name' },
    ]);
    expect(credits.map((c: { track: number | null }) => c.track)).toEqual([null, 0, 1]);
  });
});
