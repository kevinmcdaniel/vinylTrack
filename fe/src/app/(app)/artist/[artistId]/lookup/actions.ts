'use server';

import { redirect } from 'next/navigation';
import { apiGet, apiPatch } from '@/lib/api';
import { actionErrorCode } from '@/lib/actionErrors';
import { ApiError } from '@/lib/apiError';
import { field } from '@/lib/formFields';
import type { ArtistDetail, LookupGroup } from '@/lib/types';

const enc = encodeURIComponent;

// A name match the user left ticked gets its MusicBrainz id, and its kind only
// while ours is unknown; the group's write then links it by that id. A 409
// (someone else has the id by now, so they get linked) or a 404 (the artist is
// gone, so the row stays a name) doesn't stop the import.
async function adopt(members: LookupGroup['members'], samePerson: Set<string>) {
  const people = new Map(members.map((m) => [m.musicbrainzId, m]));
  for (const { musicbrainzId, kind, match } of people.values()) {
    if (match?.by !== 'name' || !samePerson.has(musicbrainzId)) continue;
    try {
      await apiPatch(`/artist/${enc(match.id)}`, {
        musicbrainzId, ...(match.kind === 'unknown' && kind !== 'unknown' ? { kind } : {}),
      });
    } catch (error) {
      const code = actionErrorCode(error);
      if (code !== 'in-use' && code !== 'not-found') throw error;
      console.warn('[member lookup] a name match did not take its MusicBrainz id:', code);
    }
  }
}

/**
 * Replace a group's members with MusicBrainz's (#170). They are read again
 * rather than carried in the form, and an empty answer never clears the list.
 * Nobody is made an artist: each row keeps the name and the MusicBrainz id, and
 * the BE links it to ours with that id, now or whenever there is one.
 */
export async function importMembers(formData: FormData) {
  const path = `/artist/${enc(field(formData, 'id'))}`;
  const back = `${path}/lookup`;

  let code: string | undefined;
  try {
    const artist = await apiGet<ArtistDetail>(path);
    if (!artist.musicbrainzId) code = 'not-found';
    else {
      const { members } = await apiGet<LookupGroup>(`/lookup/musicbrainz/artist/${enc(artist.musicbrainzId)}`);
      if (!members.length) code = 'nothing';
      else {
        await adopt(members, new Set(formData.getAll('samePerson').map(String)));
        await apiPatch(path, {
          ...(artist.kind === 'unknown' ? { kind: 'group' } : {}),
          members: members.map(({ musicbrainzId, name, beginYear, endYear, detail }) => ({
            memberId: null, memberName: name, memberMusicbrainzId: musicbrainzId, beginYear, endYear, detail, source: 'musicbrainz',
          })),
        });
      }
    }
  } catch (error) {
    // Only the MusicBrainz read answers 503, and it comes before any write.
    code = error instanceof ApiError && error.status === 503 ? 'busy' : actionErrorCode(error);
    console.warn('[member lookup] import refused:', code);
  }
  redirect(code ? `${back}?error=${code}` : path);
}
