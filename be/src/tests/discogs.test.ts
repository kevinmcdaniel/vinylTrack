import { describe, it, expect, vi } from 'vitest';
import { createDiscogsClient } from '../common/discogs.js';
import type { UpstreamDeps } from '../common/upstream.js';
import { UpstreamError } from '../common/errorHandler.js';

// The BE's only caller of Discogs (#169): the token in a header, 60 requests
// a minute, and MusicBrainz's rules for the rest (musicbrainz.test.ts holds
// those: the queue, retries, timeouts, remembered answers).

const setup = (statuses: number[]) => {
  let clock = 0;
  const calls: { url: string; at: number; headers: Record<string, string> }[] = [];
  const log = vi.fn();
  const deps: UpstreamDeps = {
    fetch: async (url, init) => {
      calls.push({ url, at: clock, headers: init.headers });
      const status = statuses.shift() ?? 200;
      return { ok: status === 200, status, headers: { get: () => null }, json: async () => ({ id: 1 }) };
    },
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    log,
    userAgent: 'vinylTrack/test',
  };
  return { client: createDiscogsClient('sekret', deps), calls, log };
};

describe('createDiscogsClient', () => {
  it('sends the token as a header, never in the URL, over https', async () => {
    const { client, calls } = setup([]);
    await client.get('database/search', { title: 'Moanin' });
    expect(calls[0]!.url).toBe('https://api.discogs.com/database/search?title=Moanin');
    expect(calls[0]!.headers).toMatchObject({ Authorization: 'Discogs token=sekret', 'User-Agent': 'vinylTrack/test' });
  });

  it('stays under 60 requests a minute', async () => {
    const { client, calls } = setup([]);
    await Promise.all([1, 2, 3].map((id) => client.get(`releases/${id}`)));
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThan(1000);
    expect(calls[2]!.at - calls[1]!.at).toBeGreaterThan(1000);
  });

  it('waits out a 429, and calls a long one busy', async () => {
    const passing = setup([429]);
    expect(await passing.client.get('releases/1')).toEqual({ id: 1 });
    await expect(setup(Array(50).fill(429)).client.get('releases/1')).rejects.toThrow(/Discogs lookup is busy/);
  });

  // Its 60 a minute is a moving window, so a slot frees slowly and a refused
  // try may count against it: a few well apart, not MusicBrainz's every 1.2 s.
  it('tries again 5 s apart when out of requests, and soon after a passing error', async () => {
    const full = setup(Array(50).fill(429));
    await expect(full.client.get('releases/1')).rejects.toThrow(/busy/);
    expect(full.calls.map((c) => c.at)).toEqual([0, 5000, 10_000, 15_000]);
    const passing = setup([500]);
    await passing.client.get('releases/1');
    expect(passing.calls.map((c) => c.at)).toEqual([0, 1200]);
  });

  it('answers null for a 404', async () => {
    expect(await setup([404]).client.get('releases/1')).toBeNull();
  });

  it.each([401, 403])('says the token was refused on a %s, once, and never logs it', async (status) => {
    const { client, calls, log } = setup([status, status]);
    const failed = client.get('releases/1');
    await expect(failed).rejects.toBeInstanceOf(UpstreamError);
    await expect(failed).rejects.toThrow('Discogs refused our token; an admin needs to replace it.');
    expect(calls).toHaveLength(1);
    expect(log).toHaveBeenCalledWith('discogs', 'releases', status);
    expect(JSON.stringify(log.mock.calls)).not.toContain('sekret');
  });
});
