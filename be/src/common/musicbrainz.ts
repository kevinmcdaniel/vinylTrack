// musicbrainz.ts - the BE's only caller of MusicBrainz (#16).
//
// MusicBrainz asks for about 1 request a second per IP and a User-Agent that
// names the app and a contact. Every call goes through one queue that spaces
// them, a 503 (their rate-limit answer) is retried once, and any other failure
// becomes an UpstreamError (503 to our caller). Log lines carry the resource
// and the status or error name, never the query: it is what someone typed.
import { getConfig } from '../config.js';
import { UpstreamError } from './errorHandler.js';

const BASE = 'https://musicbrainz.org/ws/2/';
const CONTACT = 'https://github.com/kevinmcdaniel/vinylTrack';
export const MUSICBRAINZ_SPACING_MS = 1100;
export const MUSICBRAINZ_TIMEOUT_MS = 10_000;
const MAX_RETRY_WAIT_MS = 5000;
// Calls allowed to wait behind the one in flight; one more is refused as busy.
export const MUSICBRAINZ_MAX_WAITING = 5;

type FetchReply = { ok: boolean; status: number; headers: { get: (name: string) => string | null }; json: () => Promise<unknown> };

export type MusicbrainzDeps = {
  fetch: (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<FetchReply>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log: (...parts: (string | number)[]) => void;
  userAgent: string;
};

export type MusicbrainzClient = {
  // `null` for a 404 (no such release); throws UpstreamError for anything else that isn't a 2xx.
  get: (path: string, params?: Record<string, string>) => Promise<unknown>;
};

export const userAgentFor = (version: string) => `vinylTrack/${version} ( ${CONTACT} )`;

// A Lucene query for the search endpoints: each field a quoted phrase, so a
// stray `:` or `OR` in what someone typed stays text. Inside quotes only `"`
// and `\` need escaping. Blank values are left out.
export const luceneQuery = (fields: Record<string, string | undefined>) =>
  Object.entries(fields)
    .map(([name, value]) => [name, value?.trim()] as const)
    .filter((entry): entry is readonly [string, string] => !!entry[1])
    .map(([name, value]) => `${name}:"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`)
    .join(' AND ');

export function createMusicbrainzClient(deps: MusicbrainzDeps): MusicbrainzClient {
  let nextSlot = 0;
  let queue: Promise<unknown> = Promise.resolve();

  // Waits for this call's slot: at least MUSICBRAINZ_SPACING_MS after the last one started.
  const takeSlot = async () => {
    const wait = nextSlot - deps.now();
    if (wait > 0) await deps.sleep(wait);
    nextSlot = deps.now() + MUSICBRAINZ_SPACING_MS;
  };

  // One request. The body is read inside the same try, under the same timeout
  // signal as the fetch (Node's fetch aborts a body read with it too), so a
  // stalled or unparseable body is an UpstreamError, never a 500, and never
  // holds the queue past the timeout.
  type Answer = { status: number; retryAfter: string | null; body?: unknown };
  const once = async (url: string, resource: string): Promise<Answer> => {
    await takeSlot();
    try {
      const res = await deps.fetch(url, {
        headers: { 'User-Agent': deps.userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(MUSICBRAINZ_TIMEOUT_MS),
      });
      const answer: Answer = { status: res.status, retryAfter: res.headers.get('retry-after') };
      if (res.ok) answer.body = await res.json();
      return answer;
    } catch (error) {
      deps.log('musicbrainz', resource, error instanceof Error ? error.name : 'error');
      throw new UpstreamError('MusicBrainz lookup is unavailable right now; try again.');
    }
  };

  const call = async (path: string, params: Record<string, string>) => {
    const url = new URL(path, BASE);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('fmt', 'json');
    const resource = path.split('/')[0] || path;

    let res = await once(url.toString(), resource);
    if (res.status === 503) {
      deps.log('musicbrainz', resource, 503);
      const seconds = Number(res.retryAfter);
      const wait = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_WAIT_MS) : MUSICBRAINZ_SPACING_MS;
      nextSlot = Math.max(nextSlot, deps.now() + wait);
      res = await once(url.toString(), resource);
    }
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      deps.log('musicbrainz', resource, res.status);
      throw new UpstreamError('MusicBrainz lookup is busy; try again in a moment.');
    }
    return res.body;
  };

  // Calls not yet finished: the one in flight plus those waiting behind it.
  let pending = 0;

  return {
    get: (path, params = {}) => {
      // One at a time, so a burst would wait minutes, long after the person
      // gave up: past MUSICBRAINZ_MAX_WAITING behind the one in flight, say busy now.
      if (pending > MUSICBRAINZ_MAX_WAITING) {
        deps.log('musicbrainz', path.split('/')[0] || path, 'queue full');
        return Promise.reject(new UpstreamError('MusicBrainz lookup is busy; try again in a moment.'));
      }
      pending += 1;
      // Chained so calls run one after another; a failure doesn't stop the next.
      const result = queue.then(() => call(path, params)).finally(() => { pending -= 1; });
      queue = result.catch(() => undefined);
      return result;
    },
  };
}

let shared: MusicbrainzClient | undefined;

// The app's one client: one queue per process, which is what the rate limit is per.
export const musicbrainz = (): MusicbrainzClient => {
  shared ??= createMusicbrainzClient({
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (...parts) => console.warn(...parts),
    userAgent: userAgentFor(getConfig().version),
  });
  return shared;
};
