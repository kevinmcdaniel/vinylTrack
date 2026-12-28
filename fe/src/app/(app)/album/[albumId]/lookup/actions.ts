'use server';

import { redirect } from 'next/navigation';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { actionErrorCode, type ActionErrorCode } from '@/lib/actionErrors';
import { artistIdField, personId, placeCredits, releasePath } from '@/lib/lookup';
import { parseTracks } from '@/lib/tracks';
import type { AlbumDetail, Artist, Label, LookupPerson, LookupRelease, LookupSource } from '@/lib/types';

const enc = encodeURIComponent;
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === 'string' ? v.trim() : '';
};
const all = (formData: FormData, name: string) =>
  formData.getAll(name).map((v) => (typeof v === 'string' ? v.trim() : ''));

// The plain text fields a match can fill; anything else in `apply` is ignored.
const TEXT = ['title', 'format', 'genre', 'barcode', 'catalogNumber', 'coverImageUrl'] as const;

// A label the user ticked: ours when it matched, else a new one. A 409 means
// someone has it by now, so that one is used instead.
async function labelIdFor(formData: FormData): Promise<string> {
  const matched = field(formData, 'in_labelId');
  if (matched) return matched;
  const name = field(formData, 'in_labelName');
  try {
    return (await apiPost<Label>('/label', { name })).id;
  } catch (error) {
    if (actionErrorCode(error) !== 'in-use') throw error;
    const existing = (await apiGet<Label[]>('/label')).find((l) => l.name.trim().toLowerCase() === name.toLowerCase());
    if (!existing) throw error;
    return existing.id;
  }
}

// Ours for a source's artist id, when adding it 409'd because someone has it.
async function artistWithId(source: LookupSource, id: string, error: unknown): Promise<string> {
  if (actionErrorCode(error) !== 'in-use') throw error;
  const found = (await apiGet<Artist[]>('/artist')).find((a) => a[artistIdField(source)] === id);
  if (!found) throw error;
  return found.id;
}

// A new artist (#168) carries its id at the source, so a later import finds it
// by that; a 409 means one already has it, and that one is used.
async function addArtist(source: LookupSource, id: string, body: { name: string; kind?: string }): Promise<string> {
  try {
    return (await apiPost<{ id: string }>('/artist', id ? { ...body, [artistIdField(source)]: id } : body)).id;
  } catch (error) {
    if (!id) throw error;
    return artistWithId(source, id, error);
  }
}

// The release's artists in its order: ours where one matched, new rows for the rest.
async function artistIdsFor(source: LookupSource, formData: FormData): Promise<string[]> {
  const ids = all(formData, 'in_artistId');
  const names = all(formData, 'in_artistName');
  const sourceIds = all(formData, 'in_artistSourceId');
  const out: string[] = [];
  for (const [i, name] of names.entries()) {
    out.push(ids[i] || (await addArtist(source, sourceIds[i] ?? '', { name })));
  }
  return out;
}

// Each credited person's artist of ours (#168): the one with their id; a
// name-only match the user left ticked, which now gets their id (and their
// kind, only while ours is unknown); else a new artist with their id and kind.
// These are written before the album PATCH, so a refused PATCH leaves them
// behind: harmless, since each carries its id at the source and a retry finds it
// by id instead of adding another.
async function peopleIds(source: LookupSource, people: LookupPerson[], samePerson: Set<string>): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const p of people) {
    const kind = p.kind === 'unknown' ? {} : { kind: p.kind };
    const theirs = personId(p);
    if (p.match && p.match.by !== 'name') ids.set(theirs, p.match.id);
    else if (p.match && samePerson.has(theirs)) {
      try {
        await apiPatch(`/artist/${enc(p.match.id)}`, { [artistIdField(source)]: theirs, ...(p.match.kind === 'unknown' ? kind : {}) });
        ids.set(theirs, p.match.id);
      } catch (error) {
        ids.set(theirs, await artistWithId(source, theirs, error));
      }
    } else ids.set(theirs, await addArtist(source, theirs, { name: p.name, ...kind }));
  }
  return ids;
}

/**
 * Apply a confirmed match (#16, #169): only the ticked fields, through
 * the ordinary album update, with the release id so a later refresh is one
 * lookup. A label or artist is added only when its own row is ticked; the
 * track list (#167) and the personnel (#168) replace the album's whole lists,
 * in the same PATCH. Personnel is read again from the source rather than
 * carried in the form, and placed on the tracks the album will have; one it
 * can't place refuses the lot before anything is written.
 */
export async function applyLookup(formData: FormData) {
  const albumId = field(formData, 'albumId');
  // From Discogs (#169) or MusicBrainz: whichever id the confirm screen sent.
  const discogsId = field(formData, 'discogsReleaseId');
  const source: LookupSource = discogsId ? 'discogs' : 'musicbrainz';
  const releaseId = discogsId || field(formData, 'musicbrainzReleaseId');
  const back = `/album/${enc(albumId)}/lookup/${enc(releaseId)}`;
  const apply = new Set(all(formData, 'apply'));

  const body: Record<string, unknown> = discogsId ? { discogsReleaseId: discogsId } : { musicbrainzReleaseId: releaseId };
  for (const name of TEXT) if (apply.has(name)) body[name] = field(formData, `in_${name}`) || null;
  if (apply.has('year')) {
    const year = Number.parseInt(field(formData, 'in_year'), 10);
    body.year = Number.isFinite(year) ? year : null;
  }
  // The release's whole track list (#167), in the same write as the fields.
  if (apply.has('tracks')) {
    const raw = formData.get('in_tracks');
    const parsed = parseTracks(typeof raw === 'string' ? raw : '');
    if (parsed.error) redirect(`${back}?error=invalid`);
    body.tracks = parsed.tracks;
  }
  if (Object.keys(body).length === 1 && !apply.has('label') && !apply.has('artists') && !apply.has('credits')) redirect(`${back}?error=nothing`);

  let personnel: { release: LookupRelease; tracks: (number | null)[] } | undefined;
  if (apply.has('credits')) {
    const release = await apiGet<LookupRelease>(releasePath(releaseId));
    // This read can come back without personnel (the BE's fallback, or the
    // source changed); sending its empty list would clear the album's credits,
    // so refuse instead.
    if (release.personnelSkipped || !release.credits.length) redirect(`${back}?error=credits-skipped`);
    const onto = apply.has('tracks') ? release.tracks : (await apiGet<AlbumDetail>(`/album/${enc(albumId)}`)).tracks ?? [];
    const placed = placeCredits(release.credits.map((c) => c.track), release.tracks, onto);
    if ('error' in placed) redirect(`${back}?error=${placed.error}`);
    personnel = { release, tracks: placed.tracks };
  }

  let code: ActionErrorCode | undefined;
  try {
    if (apply.has('label')) body.labelId = await labelIdFor(formData);
    if (apply.has('artists')) body.artistIds = await artistIdsFor(source, formData);
    if (personnel) {
      const { release, tracks } = personnel;
      const ids = await peopleIds(source, release.people, new Set(all(formData, 'samePerson')));
      body.credits = release.credits.map((c, i) => ({
        artistId: ids.get(personId(c)), role: c.role, detail: c.detail, creditedAs: c.creditedAs, source, track: tracks[i],
      }));
    }
    await apiPatch(`/album/${enc(albumId)}`, body);
  } catch (error) {
    code = actionErrorCode(error);
  }
  redirect(code ? `${back}?error=${code}` : `/album/${enc(albumId)}?looked-up=${discogsId ? 'discogs' : '1'}`);
}
