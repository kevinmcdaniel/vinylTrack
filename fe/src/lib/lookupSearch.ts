import 'server-only';
import { apiGet, ApiError } from './api';
import { SOURCE_NAMES, type LookupQuery } from './lookup';
import type { LookupSearch, LookupSource, LookupSources } from './types';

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

/** The source a lookup page asked for with `?source=`, when this server has it. */
export const pickSource = (asked: string | string[] | undefined, sources: LookupSources): LookupSource =>
  (asked === 'discogs' && sources.discogs ? 'discogs' : 'musicbrainz');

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
