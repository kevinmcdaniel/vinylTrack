'use server';

import { redirect } from 'next/navigation';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { actionErrorCode, type ActionErrorCode } from '@/lib/actionErrors';
import { artistIdField, personId, placeCredits, releasePath, type LookupField } from '@/lib/lookup';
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
async function labelIdFor(prefix: string, formData: FormData): Promise<string> {
  const matched = field(formData, `${prefix}labelId`);
  if (matched) return matched;
  const name = field(formData, `${prefix}labelName`);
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

// The release's artists in its order: ours where one matched, new rows for the
// rest, which `added` remembers by name for the personnel.
async function artistIdsFor(source: LookupSource, prefix: string, formData: FormData, added: Map<string, string>): Promise<string[]> {
  const ids = all(formData, `${prefix}artistId`);
  const names = all(formData, `${prefix}artistName`);
  const sourceIds = all(formData, `${prefix}artistSourceId`);
  const out: string[] = [];
  for (const [i, name] of names.entries()) {
    const id = ids[i] || (await addArtist(source, sourceIds[i] ?? '', { name }));
    if (!ids[i]) added.set(name.toLowerCase(), id);
    out.push(id);
  }
  return out;
}

// Each credited person's artist of ours (#168): the one with their id; a
// name-only match the user left ticked, which now gets their id (and their
// kind, only while ours is unknown); else a new artist with their id and kind.
// Someone just added as an album artist is the same person, even when the
// artists came from the other source (#169).
// These are written before the album PATCH, so a refused PATCH leaves them
// behind: harmless, since each carries its id at the source and a retry finds it
// by id instead of adding another.
async function peopleIds(source: LookupSource, people: LookupPerson[], samePerson: Set<string>, added: Map<string, string>): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const p of people) {
    const kind = p.kind === 'unknown' ? {} : { kind: p.kind };
    const theirs = personId(p);
    const justAdded = p.match ? undefined : added.get(p.name.toLowerCase());
    const same = justAdded ?? (p.match && samePerson.has(theirs) ? p.match.id : undefined);
    if (p.match && p.match.by !== 'name') ids.set(theirs, p.match.id);
    else if (same) {
      try {
        await apiPatch(`/artist/${enc(same)}`, { [artistIdField(source)]: theirs, ...(!p.match || p.match.kind === 'unknown' ? kind : {}) });
        ids.set(theirs, same);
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
 * can't place refuses the lot before anything is written. When both sources
 * have the release (#169) each field names the one to take it from, and the
 * album keeps both ids.
 */
export async function applyLookup(formData: FormData) {
  const albumId = field(formData, 'albumId');
  // The confirm screen sends the id it has, or both (#169) when MusicBrainz
  // links the Discogs release; then MusicBrainz's is the page to go back to.
  const discogsId = field(formData, 'discogsReleaseId');
  const mbId = field(formData, 'musicbrainzReleaseId');
  const both = !!(discogsId && mbId);
  const primary: LookupSource = mbId ? 'musicbrainz' : 'discogs';
  const back = `/album/${enc(albumId)}/lookup/${enc(mbId || discogsId)}`;
  const apply = new Set(all(formData, 'apply'));

  // Where a field comes from: the only source when it's ticked, or the one
  // picked for it. Undefined leaves the album's alone.
  const from = (key: LookupField): LookupSource | undefined => {
    if (!both) return apply.has(key) ? primary : undefined;
    const picked = field(formData, `from_${key}`);
    return picked === 'musicbrainz' || picked === 'discogs' ? picked : undefined;
  };
  // Discogs' values sit beside MusicBrainz's under a prefix of their own.
  const prefix = (source: LookupSource) => (both && source === 'discogs' ? 'dc_' : 'in_');
  const release = (source: LookupSource) => apiGet<LookupRelease>(releasePath(source === 'discogs' ? discogsId : mbId));

  const ids = { ...(mbId ? { musicbrainzReleaseId: mbId } : {}), ...(discogsId ? { discogsReleaseId: discogsId } : {}) };
  const body: Record<string, unknown> = { ...ids };
  for (const name of TEXT) {
    const source = from(name);
    if (source) body[name] = field(formData, `${prefix(source)}${name}`) || null;
  }
  const yearFrom = from('year');
  if (yearFrom) {
    const year = Number.parseInt(field(formData, `${prefix(yearFrom)}year`), 10);
    body.year = Number.isFinite(year) ? year : null;
  }
  // The release's whole track list (#167), in the same write as the fields.
  const tracksFrom = from('tracks');
  let newTracks: ReturnType<typeof parseTracks>['tracks'];
  if (tracksFrom) {
    const raw = formData.get(`${prefix(tracksFrom)}tracks`);
    const parsed = parseTracks(typeof raw === 'string' ? raw : '');
    if (parsed.error) redirect(`${back}?error=invalid`);
    body.tracks = newTracks = parsed.tracks;
  }
  const [labelFrom, artistsFrom, creditsFrom] = [from('label'), from('artists'), from('credits')];
  if (Object.keys(body).length === Object.keys(ids).length && !labelFrom && !artistsFrom && !creditsFrom) redirect(`${back}?error=nothing`);

  let personnel: { source: LookupSource; release: LookupRelease; tracks: (number | null)[] } | undefined;
  if (creditsFrom) {
    const read = await release(creditsFrom);
    // This read can come back without personnel (the BE's fallback, or the
    // source changed); sending its empty list would clear the album's credits,
    // so refuse instead.
    if (read.personnelSkipped || !read.credits.length) redirect(`${back}?error=credits-skipped`);
    // The list the album will have: this release's, the other source's (#169), or its own.
    const onto = tracksFrom === creditsFrom ? read.tracks : newTracks ?? (await apiGet<AlbumDetail>(`/album/${enc(albumId)}`)).tracks ?? [];
    const placed = placeCredits(read.credits.map((c) => c.track), read.tracks, onto);
    if ('error' in placed) redirect(`${back}?error=${placed.error}`);
    personnel = { source: creditsFrom, release: read, tracks: placed.tracks };
  }

  let code: ActionErrorCode | undefined;
  try {
    const added = new Map<string, string>();
    if (labelFrom) body.labelId = await labelIdFor(prefix(labelFrom), formData);
    if (artistsFrom) body.artistIds = await artistIdsFor(artistsFrom, prefix(artistsFrom), formData, added);
    if (personnel) {
      const { source, release: read, tracks } = personnel;
      const people = await peopleIds(source, read.people, new Set(all(formData, 'samePerson')), added);
      body.credits = read.credits.map((c, i) => ({
        artistId: people.get(personId(c)), role: c.role, detail: c.detail, creditedAs: c.creditedAs, source, track: tracks[i],
      }));
    }
    await apiPatch(`/album/${enc(albumId)}`, body);
  } catch (error) {
    code = actionErrorCode(error);
  }
  redirect(code ? `${back}?error=${code}` : `/album/${enc(albumId)}?looked-up=${both ? 'both' : discogsId ? 'discogs' : '1'}`);
}
