import { describe, it, expect, vi } from 'vitest';
import {
  createMusicbrainzClient, luceneQuery, userAgentFor, MUSICBRAINZ_MAX_WAITING, MUSICBRAINZ_REMEMBER_MAX, MUSICBRAINZ_REMEMBER_MS,
  type MusicbrainzDeps,
} from '../common/musicbrainz.js';
import { UpstreamError } from '../common/errorHandler.js';

// The BE's only caller of MusicBrainz (#16). About 1 request a second per IP,
// a descriptive User-Agent, a 503 waited out for up to 15 s (#187), good
// answers remembered for 10 minutes, and a log line for every failure that
// never carries the query.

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
  return { client: createMusicbrainzClient(deps), fetch, sleep, log, calls, tick: (ms: number) => { clock += ms; }, now: () => clock };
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
    await Promise.all([client.get('release/a'), client.get('release/b'), client.get('release/c')]);
    expect(calls.map((c) => c.at)).toEqual([0, 1100, 2200]);
  });

  it('returns null for a 404', async () => {
    const { client, log } = setup([{ status: 404 }]);
    await expect(client.get('release/68cf83c9-3f68-4af2-9edd-37f22d5da600')).resolves.toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  // #187: MusicBrainz's limit for everyone refills every 2 s and runs out
  // about a second later. Tries 2 s apart would hit the same moment each time.
  it('gets through a 2 s window in a few tries, wherever in it the first one falls', async () => {
    for (let start = 0; start < 2000; start += 50) {
      const { client, fetch, tick, now } = setup([]);
      tick(start);
      fetch.mockImplementation(async () => {
        const open = now() % 2000 < 900;
        return { ok: open, status: open ? 200 : 503, headers: { get: () => '1' }, json: async () => ({}) };
      });
      await client.get('release');
      expect(fetch.mock.calls.length).toBeLessThanOrEqual(3);
    }
  });

  it('tries a 503 again every 1.2 s, logging each one', async () => {
    const { client, calls, log } = setup([...Array.from({ length: 5 }, () => ({ status: 503, retryAfter: '1' })), { status: 200, body: { ok: 1 } }]);
    await expect(client.get('release')).resolves.toEqual({ ok: 1 });
    expect(calls.map((c) => c.at)).toEqual([0, 1200, 2400, 3600, 4800, 6000]);
    expect(log).toHaveBeenCalledTimes(5);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', 503);
  });

  it('waits Retry-After when it is longer, capped at 5 s', async () => {
    const { client, calls } = setup([{ status: 503, retryAfter: '3' }, { status: 503, retryAfter: '30' }]);
    await client.get('release');
    expect(calls.map((c) => c.at)).toEqual([0, 3000, 8000]);
  });

  it('gives up as busy once 15 s have passed', async () => {
    const { client, calls } = setup(Array.from({ length: 50 }, () => ({ status: 503 })));
    await expect(client.get('release')).rejects.toThrow(/busy/);
    expect(calls.at(-1)!.at).toBe(14_400);
  });

  it('counts time spent queued, so a burst in a long spell is not 15 s each', async () => {
    const { client, calls } = setup(Array.from({ length: 50 }, () => ({ status: 503 })));
    const all = await Promise.allSettled([client.get('release/a'), client.get('release/b'), client.get('release/c')]);
    expect(all.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
    // The first uses up the wait; the others still get one try each.
    expect(calls.map((c) => c.url.match(/release\/(\w)/)![1]).join('')).toBe(`${'a'.repeat(13)}bc`);
    expect(calls.at(-1)!.at).toBeLessThan(20_000);
  });

  it('throws UpstreamError on any other failure status, logging only the status', async () => {
    const { client, log } = setup([{ status: 400 }]);
    await expect(client.get('release', { query: 'secret-ish text' })).rejects.toBeInstanceOf(UpstreamError);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', 400);
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-ish');
  });

  // The same overload also shows as dropped connections and random 500s.
  it('waits out dropped connections and 5xx answers like a 503', async () => {
    const { client, fetch, log, calls } = setup([{ status: 500 }, { status: 502 }, { status: 200, body: { ok: 1 } }]);
    fetch.mockRejectedValueOnce(new TypeError('fetch failed')).mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(client.get('release/abc')).resolves.toEqual({ ok: 1 });
    expect(calls.map((c) => c.at)).toEqual([2400, 3600, 4800]);
    expect(log.mock.calls.map((c) => c[2])).toEqual(['TypeError', 'TypeError', 500, 502]);
  });

  it('says busy when it only drops, and keeps the queue moving', async () => {
    const { client, fetch } = setup([]);
    for (let i = 0; i < 13; i++) fetch.mockRejectedValueOnce(new TypeError('fetch failed'));
    const first = client.get('release/a');
    const second = client.get('release/b');
    await expect(first).rejects.toThrow(/busy/);
    await expect(second).resolves.toEqual({});
  });

  // Not "busy": lookup.ts then reads a release again without its personnel.
  it('says unavailable, not busy, when it ends on a 500', async () => {
    const { client } = setup(Array.from({ length: 50 }, () => ({ status: 500 })));
    await expect(client.get('release/a')).rejects.toThrow(/unavailable/);
  });

  it('does not try a 4xx again', async () => {
    const { client, fetch } = setup([{ status: 400 }]);
    await expect(client.get('release')).rejects.toBeInstanceOf(UpstreamError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not try a timeout again: it already took 10 s', async () => {
    const { client, fetch, log } = setup([]);
    fetch.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    await expect(client.get('release/abc')).rejects.toBeInstanceOf(UpstreamError);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', 'TimeoutError');
  });

  // #187: applying a match reads what the confirm screen just showed.
  describe('remembering answers', () => {
    it('answers the same request again for 10 minutes without calling out', async () => {
      const { client, fetch, tick } = setup([{ status: 200, body: { n: 1 } }, { status: 200, body: { n: 2 } }]);
      await client.get('release/abc', { inc: 'media' });
      tick(MUSICBRAINZ_REMEMBER_MS - 1);
      await expect(client.get('release/abc', { inc: 'media' })).resolves.toEqual({ n: 1 });
      expect(fetch).toHaveBeenCalledTimes(1);
      tick(1);
      await expect(client.get('release/abc', { inc: 'media' })).resolves.toEqual({ n: 2 });
    });

    it('keeps requests with different params apart', async () => {
      const { client, fetch } = setup([]);
      await client.get('release/abc', { inc: 'media' });
      await client.get('release/abc', { inc: 'labels' });
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it.each([['a 404', [{ status: 404 }]], ['a failure', [{ status: 400 }]]])('never remembers %s', async (_label, replies) => {
      const { client, fetch } = setup(replies);
      await client.get('release/abc').catch(() => undefined);
      await expect(client.get('release/abc')).resolves.toEqual({});
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('drops the oldest past its limit', async () => {
      const { client, fetch } = setup([]);
      for (let i = 0; i <= MUSICBRAINZ_REMEMBER_MAX; i++) await client.get(`release/${i}`);
      await client.get(`release/${MUSICBRAINZ_REMEMBER_MAX}`);
      expect(fetch).toHaveBeenCalledTimes(MUSICBRAINZ_REMEMBER_MAX + 1);
      await client.get('release/0');
      expect(fetch).toHaveBeenCalledTimes(MUSICBRAINZ_REMEMBER_MAX + 2);
    });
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
    const first = client.get('release/a');
    const second = client.get('release/b');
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
    const waiting = Array.from({ length: MUSICBRAINZ_MAX_WAITING }, (_, i) => client.get(`release/${i}`));
    await expect(client.get('release')).rejects.toBeInstanceOf(UpstreamError);
    expect(log).toHaveBeenCalledWith('musicbrainz', 'release', 'queue full');
    release();
    await expect(inFlight).resolves.toEqual({ first: true });
    await Promise.all(waiting);
    expect(fetch).toHaveBeenCalledTimes(1 + MUSICBRAINZ_MAX_WAITING);
    // Room again once the queue drains.
    await expect(client.get('release/later')).resolves.toEqual({});
  });
});
