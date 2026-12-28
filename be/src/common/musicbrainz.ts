// musicbrainz.ts - the BE's only caller of MusicBrainz (#16).
//
// MusicBrainz asks for about 1 request a second per IP and a User-Agent that
// names the app and a contact. Every call goes through one queue that spaces
// them. A 503 is usually MusicBrainz being out of its limit for everyone, and
// the same overload shows as dropped connections and random 500s (#187), so
// all three are tried again for up to MUSICBRAINZ_BUSY_MS. After that, and for
// any other failure, it is an UpstreamError (503 to our caller). Good answers
// are remembered for a while, so applying a match reads what its confirm
// screen showed. Log lines carry the resource and the status or error name,
// never the query: it is what someone typed.
import { getConfig } from '../config.js';
import { UpstreamError } from './errorHandler.js';

const BASE = 'https://musicbrainz.org/ws/2/';
const CONTACT = 'https://github.com/kevinmcdaniel/vinylTrack';
export const MUSICBRAINZ_SPACING_MS = 1100;
export const MUSICBRAINZ_TIMEOUT_MS = 10_000;
// How long after being asked for a call may still be tried again, and how
// far apart the tries are (longer if Retry-After says so, up to the cap). The
// limit for everyone refills every 2 s and runs out about a second later, so
// the gap must not be near 2 s, or every try lands on the same moment.
// It limits when a try starts: one that then stalls adds MUSICBRAINZ_TIMEOUT_MS.
export const MUSICBRAINZ_BUSY_MS = 15_000;
const RETRY_WAIT_MS = 1200;
const MAX_RETRY_WAIT_MS = 5000;
// Good answers kept in memory. A heavy release is some tens of kB of JSON.
export const MUSICBRAINZ_REMEMBER_MS = 10 * 60_000;
export const MUSICBRAINZ_REMEMBER_MAX = 20;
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
  // `dropped`: the connection failed (fetch's TypeError), which is worth another
  // try; a timeout already took its 10 s.
  type Answer = { status: number | 'dropped'; retryAfter: string | null; body?: unknown };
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
      if (error instanceof TypeError) return { status: 'dropped', retryAfter: null };
      throw new UpstreamError('MusicBrainz lookup is unavailable right now; try again.');
    }
  };

  // Oldest first, as a Map keeps its insertion order.
  const answers = new Map<string, { body: unknown; at: number }>();
  const remembered = (url: string) => {
    const found = answers.get(url);
    return found && deps.now() - found.at < MUSICBRAINZ_REMEMBER_MS ? found : undefined;
  };
  const remember = (url: string, body: unknown) => {
    answers.delete(url);
    answers.set(url, { body, at: deps.now() });
    if (answers.size > MUSICBRAINZ_REMEMBER_MAX) answers.delete(answers.keys().next().value!);
  };

  // `deadline` counts from when the call was asked for, so time spent queued
  // behind a busy spell isn't followed by another full wait.
  const call = async (url: string, resource: string, deadline: number) => {
    const found = remembered(url);
    if (found) return found.body;
    for (;;) {
      const { status, retryAfter, body } = await once(url, resource);
      if (status === 404) return null;
      if (status !== 'dropped') {
        if (status >= 200 && status < 300) {
          remember(url, body);
          return body;
        }
        deps.log('musicbrainz', resource, status);
      }
      const seconds = Number(retryAfter);
      const wait = Math.min(Math.max(Number.isFinite(seconds) ? seconds * 1000 : 0, RETRY_WAIT_MS), MAX_RETRY_WAIT_MS);
      const passing = status === 'dropped' || status >= 500;
      if (!passing || deps.now() + wait > deadline) {
        // lookup.ts tells the two apart: a lighter read may get past an
        // answer that fails, but not past a server that is busy.
        throw new UpstreamError(status === 'dropped' || status === 503
          ? 'MusicBrainz lookup is busy; try again in a moment.'
          : 'MusicBrainz lookup is unavailable right now; try again.');
      }
      nextSlot = Math.max(nextSlot, deps.now() + wait);
    }
  };

  // Calls not yet finished: the one in flight plus those waiting behind it.
  let pending = 0;

  return {
    get: (path, params = {}) => {
      const target = new URL(path, BASE);
      for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
      target.searchParams.set('fmt', 'json');
      const url = target.toString();
      const resource = path.split('/')[0] || path;
      const found = remembered(url);
      if (found) return Promise.resolve(found.body);
      // One at a time, so a burst would wait minutes, long after the person
      // gave up: past MUSICBRAINZ_MAX_WAITING behind the one in flight, say busy now.
      if (pending > MUSICBRAINZ_MAX_WAITING) {
        deps.log('musicbrainz', resource, 'queue full');
        return Promise.reject(new UpstreamError('MusicBrainz lookup is busy; try again in a moment.'));
      }
      pending += 1;
      const deadline = deps.now() + MUSICBRAINZ_BUSY_MS;
      // Chained so calls run one after another; a failure doesn't stop the next.
      const result = queue.then(() => call(url, resource, deadline)).finally(() => { pending -= 1; });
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
