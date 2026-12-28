// discogs.ts - the BE's only caller of Discogs (#169). It refuses every request
// without a token, so with none configured there is no client and the lookup
// is MusicBrainz only. The queue, the retries and what is remembered are
// upstream.ts's: 1.1 s apart keeps under Discogs' 60 requests a minute.
import { getConfig } from '../config.js';
import { createUpstreamClient, realDeps, type UpstreamClient, type UpstreamDeps } from './upstream.js';

const REFUSED = 'Discogs refused our token; an admin needs to replace it.';

export const createDiscogsClient = (token: string, deps: UpstreamDeps): UpstreamClient =>
  createUpstreamClient({
    id: 'discogs',
    name: 'Discogs',
    base: 'https://api.discogs.com/',
    headers: { Authorization: `Discogs token=${token}` },
    // 60 a minute over a moving window: a slot frees slowly, and a refused try
    // may use one up. Only another user of the same token can get us here.
    fullWaitMs: 5000,
    refusals: { 401: REFUSED, 403: REFUSED },
  }, deps);

let shared: UpstreamClient | undefined;

// The app's one client, or null when no token is configured.
export const discogs = (): UpstreamClient | null => {
  const token = getConfig().discogs?.token;
  if (!token) return null;
  shared ??= createDiscogsClient(token, realDeps());
  return shared;
};
