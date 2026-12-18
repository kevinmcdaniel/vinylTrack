import 'server-only';
import { apiGet, ApiError } from './api';
import type { LookupQuery } from './lookup';
import type { LookupSearch } from './types';

export type LookupOutcome = { search: LookupSearch } | { problem: string } | null;

/**
 * Run a MusicBrainz search for a lookup page (#16). The BE refuses before
 * calling out when there's nothing to search on, and a 503 is MusicBrainz
 * busy or down: either reads as a line on the page, never an error page.
 */
export async function runLookupSearch(query: LookupQuery): Promise<LookupOutcome> {
  try {
    return { search: await apiGet<LookupSearch>('/lookup/musicbrainz/search', query) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 503) return { problem: 'MusicBrainz is busy right now. Try again in a moment.' };
    if (error instanceof ApiError && error.status === 406) return { problem: 'Check the search: the label may no longer exist.' };
    throw error;
  }
}
