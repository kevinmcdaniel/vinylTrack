// musicbrainz.ts - the BE's only caller of MusicBrainz (#16). The queue, the
// retries and what is remembered are upstream.ts's.
import { createUpstreamClient, realDeps, type UpstreamClient, type UpstreamDeps } from './upstream.js';

// A Lucene query for the search endpoints: each field a quoted phrase, so a
// stray `:` or `OR` in what someone typed stays text. Inside quotes only `"`
// and `\` need escaping. Blank values are left out.
export const luceneQuery = (fields: Record<string, string | undefined>) =>
  Object.entries(fields)
    .map(([name, value]) => [name, value?.trim()] as const)
    .filter((entry): entry is readonly [string, string] => !!entry[1])
    .map(([name, value]) => `${name}:"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`)
    .join(' AND ');

export const createMusicbrainzClient = (deps: UpstreamDeps): UpstreamClient =>
  createUpstreamClient({ id: 'musicbrainz', name: 'MusicBrainz', base: 'https://musicbrainz.org/ws/2/', params: { fmt: 'json' } }, deps);

let shared: UpstreamClient | undefined;

// The app's one client: one queue per process, which is what the rate limit is per.
export const musicbrainz = (): UpstreamClient => {
  shared ??= createMusicbrainzClient(realDeps());
  return shared;
};
