import 'server-only';
import { apiGet, ApiError } from './api';
import { releasePath, SOURCE_NAMES, type LookupQuery } from './lookup';
import type { LookupRelease, LookupSearch, LookupSource, LookupSources } from './types';

export type LookupOutcome = { search: LookupSearch } | { problem: string } | null;

/**
 * A 503 from a lookup, in words for the page. Discogs refusing our token
 * (#169) won't pass by waiting, so it is told apart.
 */
export function lookupProblem(source: LookupSource, error: ApiError): string {
  if (/token/i.test(error.message)) return `${SOURCE_NAMES[source]} refused vinylTrack’s token; an admin needs to replace it.`;
  return `${SOURCE_NAMES[source]} is busy right now. Try again in a moment.`;
}

/** What this server can search (#169). If it can't say, the lookup is MusicBrainz only, as before. */
export async function lookupSources(): Promise<LookupSources> {
  try {
    return await apiGet<LookupSources>('/lookup/sources');
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    console.warn('[lookup] could not read the lookup sources:', error.status);
    return { musicbrainz: true, discogs: false };
  }
}

export type LookupPick = LookupSource | 'both';

/** What a lookup page asked for with `?source=`, when this server has it. */
export const pickSource = (asked: string | string[] | undefined, sources: LookupSources): LookupPick =>
  ((asked === 'discogs' || asked === 'both') && sources.discogs ? asked : 'musicbrainz');

export type LookupResult = { source: LookupSource; outcome: LookupOutcome };

/** The search in each source picked (#169), side by side: one being busy never hides the other's. */
export function runLookupSearches(query: LookupQuery, pick: LookupPick): Promise<LookupResult[]> {
  const sources: LookupSource[] = pick === 'both' ? ['musicbrainz', 'discogs'] : [pick];
  return Promise.all(sources.map(async (source) => ({ source, outcome: await runLookupSearch(query, source) })));
}

/**
 * The Discogs release a MusicBrainz one links to (#169), the same pressing.
 * Without it the lookup goes on with MusicBrainz alone, and `problem` says why.
 */
export async function readLinked(release: LookupRelease): Promise<{ linked?: LookupRelease; problem?: string }> {
  if (!release.linkedDiscogsId) return {};
  try {
    return { linked: await apiGet<LookupRelease>(releasePath(release.linkedDiscogsId)) };
  } catch (error) {
    if (!(error instanceof ApiError) || !(error.notFound || error.status === 503)) throw error;
    console.warn('[lookup] could not read the linked Discogs release:', error.status);
    const why = error.notFound ? 'Discogs no longer has the release MusicBrainz links to.' : lookupProblem('discogs', error);
    return { problem: `${why} This is MusicBrainz’s alone.` };
  }
}

/**
 * Run a search for a lookup page (#16). The BE refuses before
 * calling out when there's nothing to search on, and a 503 is the source
 * busy or down: either reads as a line on the page, never an error page.
 */
export async function runLookupSearch(query: LookupQuery, source: LookupSource): Promise<LookupOutcome> {
  try {
    return { search: await apiGet<LookupSearch>(`/lookup/${source}/search`, query) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 503) return { problem: lookupProblem(source, error) };
    if (error instanceof ApiError && error.status === 406) return { problem: 'Check the search: the label may no longer exist.' };
    throw error;
  }
}
