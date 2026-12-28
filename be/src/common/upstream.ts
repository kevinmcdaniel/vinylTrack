// upstream.ts - how the BE calls an outside catalogue: MusicBrainz (#16) and
// Discogs (#169), each with a client, a queue and remembered answers of its own.
//
// Both allow about 1 request a second and want a User-Agent that names the
// app and a contact. Every call to a service goes through its one queue, which
// spaces them. A 503 or 429 means it is out of requests, and MusicBrainz's
// overload also shows as dropped connections and random 500s (#187), so all of
// them are tried again for up to BUSY_MS. After that, and for any other
// failure, it is an UpstreamError (503 to our caller). Good answers are
// remembered for a while, so applying a match reads what its confirm screen
// showed. Log lines carry the service, the resource and the status or error
// name, never the query (it is what someone typed) or a token.
import { getConfig } from '../config.js';
import { UpstreamError } from './errorHandler.js';

const CONTACT = 'https://github.com/kevinmcdaniel/vinylTrack';
export const SPACING_MS = 1100;
export const TIMEOUT_MS = 10_000;
// How long after being asked for a call may still be tried again, and how
// far apart the tries are (longer if Retry-After says so, up to the cap).
// MusicBrainz's limit for everyone refills every 2 s and runs out about a
// second later, so the gap must not be near 2 s, or every try lands on the same moment.
// It limits when a try starts: one that then stalls adds TIMEOUT_MS.
export const BUSY_MS = 15_000;
const RETRY_WAIT_MS = 1200;
const MAX_RETRY_WAIT_MS = 5000;
// Good answers kept in memory. A heavy release is some tens of kB
// of JSON. Discogs' terms allow showing an answer for at most 6 hours.
export const REMEMBER_MS = 10 * 60_000;
export const REMEMBER_MAX = 20;
// Calls allowed to wait behind the one in flight; one more is refused as busy.
export const MAX_WAITING = 5;

type FetchReply = { ok: boolean; status: number; headers: { get: (name: string) => string | null }; json: () => Promise<unknown> };

export type UpstreamDeps = {
  fetch: (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<FetchReply>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log: (...parts: (string | number)[]) => void;
  userAgent: string;
};

export type UpstreamClient = {
  // `null` for a 404 (no such release); throws UpstreamError for anything else that isn't a 2xx.
  get: (path: string, params?: Record<string, string>) => Promise<unknown>;
};

export const userAgentFor = (version: string) => `vinylTrack/${version} ( ${CONTACT} )`;

export type UpstreamService = {
  id: string; // in log lines
  name: string; // in messages
  base: string;
  headers?: Record<string, string>;
  params?: Record<string, string>;
  // The gap between tries when it is out of requests (503, 429), up to
  // MAX_RETRY_WAIT_MS; RETRY_WAIT_MS unless set.
  fullWaitMs?: number;
  // Statuses with a message of their own, never tried again.
  refusals?: Record<number, string>;
};

export function createUpstreamClient(service: UpstreamService, deps: UpstreamDeps): UpstreamClient {
  const { id, name } = service;
  const busy = `${name} lookup is busy; try again in a moment.`;
  const unavailable = `${name} lookup is unavailable right now; try again.`;
  let nextSlot = 0;
  let queue: Promise<unknown> = Promise.resolve();

  // Waits for this call's slot: at least SPACING_MS after the last one started.
  const takeSlot = async () => {
    const wait = nextSlot - deps.now();
    if (wait > 0) await deps.sleep(wait);
    nextSlot = deps.now() + SPACING_MS;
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
        headers: { 'User-Agent': deps.userAgent, Accept: 'application/json', ...service.headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const answer: Answer = { status: res.status, retryAfter: res.headers.get('retry-after') };
      if (res.ok) answer.body = await res.json();
      return answer;
    } catch (error) {
      deps.log(id, resource, error instanceof Error ? error.name : 'error');
      if (error instanceof TypeError) return { status: 'dropped', retryAfter: null };
      throw new UpstreamError(unavailable);
    }
  };

  // Oldest first, as a Map keeps its insertion order.
  const answers = new Map<string, { body: unknown; at: number }>();
  const remembered = (url: string) => {
    const found = answers.get(url);
    return found && deps.now() - found.at < REMEMBER_MS ? found : undefined;
  };
  const remember = (url: string, body: unknown) => {
    answers.delete(url);
    answers.set(url, { body, at: deps.now() });
    if (answers.size > REMEMBER_MAX) answers.delete(answers.keys().next().value!);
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
        deps.log(id, resource, status);
      }
      const refused = typeof status === 'number' ? service.refusals?.[status] : undefined;
      if (refused) throw new UpstreamError(refused);
      // Out of requests is a 503 from MusicBrainz, a 429 from Discogs.
      const full = status === 503 || status === 429;
      const busyNow = full || status === 'dropped';
      const passing = busyNow || status >= 500;
      const seconds = Number(retryAfter);
      const gap = (full && service.fullWaitMs) || RETRY_WAIT_MS;
      const wait = Math.min(Math.max(Number.isFinite(seconds) ? seconds * 1000 : 0, gap), MAX_RETRY_WAIT_MS);
      if (!passing || deps.now() + wait > deadline) {
        // service/lookup.ts tells the two apart: a lighter read may get past an
        // answer that fails, but not past a server that is busy.
        throw new UpstreamError(busyNow ? busy : unavailable);
      }
      nextSlot = Math.max(nextSlot, deps.now() + wait);
    }
  };

  // Calls not yet finished: the one in flight plus those waiting behind it.
  let pending = 0;

  return {
    get: (path, params = {}) => {
      const target = new URL(path, service.base);
      for (const [k, v] of Object.entries(params)) target.searchParams.set(k, v);
      for (const [k, v] of Object.entries(service.params ?? {})) target.searchParams.set(k, v);
      const url = target.toString();
      const resource = path.split('/')[0] || path;
      const found = remembered(url);
      if (found) return Promise.resolve(found.body);
      // One at a time, so a burst would wait minutes, long after the person
      // gave up: past MAX_WAITING behind the one in flight, say busy now.
      if (pending > MAX_WAITING) {
        deps.log(id, resource, 'queue full');
        return Promise.reject(new UpstreamError(busy));
      }
      pending += 1;
      const deadline = deps.now() + BUSY_MS;
      // Chained so calls run one after another; a failure doesn't stop the next.
      const result = queue.then(() => call(url, resource, deadline)).finally(() => { pending -= 1; });
      queue = result.catch(() => undefined);
      return result;
    },
  };
}

// The real clock, network and log, for the app's own clients.
export const realDeps = (): UpstreamDeps => ({
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: (...parts) => console.warn(...parts),
  userAgent: userAgentFor(getConfig().version),
});
