import { describe, it, expect, vi } from 'vitest';
import { createMusicbrainzClient, luceneQuery, userAgentFor, MUSICBRAINZ_MAX_WAITING, type MusicbrainzDeps } from '../common/musicbrainz.js';
import { UpstreamError } from '../common/errorHandler.js';

// The BE's only caller of MusicBrainz (#16). About 1 request a second per IP,
// a descriptive User-Agent, one retry on a 503, and a log line for every
// failure that never carries the query.

type Reply = { status: number; body?: unknown; retryAfter?: string; bodyError?: Error };

const setup = (replies: Reply[]) => {
  let clock = 0;
  const calls: { url: string; at: number; headers: Record<string, string>; signal?: AbortSignal }[] = [];
  const fetch = vi.fn(async (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => {
    calls.push({ url, at: clock, headers: init.headers, signal: init.signal });
    const r = replies.shift() ?? { status: 200, body: {} };
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? r.retryAfter ?? null : null) },
      json: async () => { if (r.bodyError) throw r.bodyError; return r.body; },
    };
  });
  const sleep = vi.fn(async (ms: number) => { clock += ms; });
  const log = vi.fn();
  const deps: MusicbrainzDeps = {
    fetch: fetch as unknown as MusicbrainzDeps['fetch'],
    now: () => clock,
    sleep,
    log,
    userAgent: 'vinylTrack/v0.13.0 ( https://github.com/kevinmcdaniel/vinylTrack )',
  };
  return { client: createMusicbrainzClient(deps), fetch, sleep, log, calls };
};

describe('userAgentFor', () => {
  it('names the app, its version and the public repo as contact', () => {
    expect(userAgentFor('v0.13.0')).toBe('vinylTrack/v0.13.0 ( https://github.com/kevinmcdaniel/vinylTrack )');
  });
});

describe('luceneQuery', () => {
  it('quotes each value and joins with AND', () => {
    expect(luceneQuery({ catno: 'BLP 4003', label: 'Blue Note' })).toBe('catno:"BLP 4003" AND label:"Blue Note"');
  });

  it('escapes quotes and backslashes so a value cannot change the query', () => {
    expect(luceneQuery({ release: 'a" OR artist:"x', artist: 'back\\slash' }))
      .toBe('release:"a\\" OR artist:\\"x" AND artist:"back\\\\slash"');
  });

  it('skips blank values', () => {
    expect(luceneQuery({ barcode: ' 077778400310 ', release: '  ', artist: undefined })).toBe('barcode:"077778400310"');
  });
});

describe('createMusicbrainzClient', () => {
  it('GETs ws/2 as JSON with the User-Agent and returns the body', async () => {
    const { client, calls } = setup([{ status: 200, body: { count: 1 } }]);
    await expect(client.get('release', { query: 'catno:"X"', limit: '10' })).resolves.toEqual({ count: 1 });
    const url = new URL(calls[0]!.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://musicbrainz.org/ws/2/release');
    expect(Object.fromEntries(url.searchParams)).toEqual({ query: 'catno:"X"', limit: '10', fmt: 'json' });
    expect(calls[0]!.headers).toMatchObject({
      'User-Agent': 'vinylTrack/v0.13.0 ( https://github.com/kevinmcdaniel/vinylTrack )',
      Accept: 'application/json',
    });
  });

  it('spaces calls at least 1.1 s apart, even when made at once', async () => {
    const { client, calls } = setup([]);
    await Promise.all([client.get('release'), client.get('release'), client.get('release')]);
    expect(calls.map((c) => c.at)).toEqual([0, 1100, 2200]);
  });

  it('returns null for a 404', async () => {
    const { client, log } = setup([{ status: 404 }]);
    await expect(client.get('release/68cf83c9-3f68-4af2-9edd-37f22d5da600')).resolves.toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it('retries a 503 once after Retry-After, capped at 5 s', async () => {
    const { client, calls, log } = setup([{ status: 503, retryAfter: '30' }, { status: 200, body: { ok: 1 } }]);
    await expect(client.get('release')).resolves.toEqual({ ok: 1 });
    expect(calls.map((c) => c.at)).toEqual([0, 5000]);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', 503);
  });

  it('throws UpstreamError after a second 503', async () => {
    const { client, calls } = setup([{ status: 503 }, { status: 503 }]);
    await expect(client.get('release')).rejects.toBeInstanceOf(UpstreamError);
    expect(calls).toHaveLength(2);
  });

  it('throws UpstreamError on any other failure status, logging only the status', async () => {
    const { client, log } = setup([{ status: 400 }]);
    await expect(client.get('release', { query: 'secret-ish text' })).rejects.toBeInstanceOf(UpstreamError);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', 400);
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-ish');
  });

  it('throws UpstreamError when the network fails, logging the error name', async () => {
    const { client, fetch, log } = setup([]);
    fetch.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    await expect(client.get('release/abc')).rejects.toBeInstanceOf(UpstreamError);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', 'TimeoutError');
  });

  it('keeps the queue moving after a failure', async () => {
    const { client, fetch } = setup([{ status: 200, body: { second: true } }]);
    fetch.mockRejectedValueOnce(new TypeError('fetch failed'));
    const first = client.get('release');
    const second = client.get('release');
    await expect(first).rejects.toBeInstanceOf(UpstreamError);
    await expect(second).resolves.toEqual({ second: true });
  });

  // Review on #171: the response body is read inside the same guarded call as
  // the fetch, under the same timeout signal, so a stalled or broken body is an
  // UpstreamError (503) and the queue moves on, never a 500.
  it('sends a timeout signal with each request', async () => {
    const { client, calls } = setup([{ status: 200, body: {} }]);
    await client.get('release');
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['a body that is not JSON', new SyntaxError('Unexpected token <'), 'SyntaxError'],
    ['a body that stalls past the timeout', Object.assign(new Error('aborted'), { name: 'TimeoutError' }), 'TimeoutError'],
  ])('throws UpstreamError for %s, logging the error name, and keeps the queue moving', async (_label, bodyError, name) => {
    const { client, log } = setup([{ status: 200, bodyError }, { status: 200, body: { next: true } }]);
    const first = client.get('release');
    const second = client.get('release');
    await expect(first).rejects.toBeInstanceOf(UpstreamError);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', name);
    await expect(second).resolves.toEqual({ next: true });
  });

  // Review on #171: calls run one at a time, so a burst would queue for
  // minutes. Past MUSICBRAINZ_MAX_WAITING waiting behind the one in flight, a
  // call is refused at once as busy, without calling out.
  it('refuses a call at once when too many are already waiting', async () => {
    const { client, fetch, log } = setup([]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    fetch.mockImplementationOnce(async () => {
      await held;
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ first: true }) };
    });
    const inFlight = client.get('release');
    const waiting = Array.from({ length: MUSICBRAINZ_MAX_WAITING }, () => client.get('release'));
    await expect(client.get('release')).rejects.toBeInstanceOf(UpstreamError);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', 'queue full');
    release();
    await expect(inFlight).resolves.toEqual({ first: true });
    await Promise.all(waiting);
    expect(fetch).toHaveBeenCalledTimes(1 + MUSICBRAINZ_MAX_WAITING);
    // Room again once the queue drains.
    await expect(client.get('release')).resolves.toEqual({});
  });
});
