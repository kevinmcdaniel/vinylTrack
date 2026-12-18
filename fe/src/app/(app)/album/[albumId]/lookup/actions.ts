'use server';

import { redirect } from 'next/navigation';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { actionErrorCode, type ActionErrorCode } from '@/lib/actionErrors';
import { parseTracks } from '@/lib/tracks';
import type { Label } from '@/lib/types';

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

// The release's artists in its order: ours where one matched, new rows for the rest.
async function artistIdsFor(formData: FormData): Promise<string[]> {
  const ids = all(formData, 'in_artistId');
  const names = all(formData, 'in_artistName');
  const out: string[] = [];
  for (const [i, name] of names.entries()) {
    out.push(ids[i] || (await apiPost<{ id: string }>('/artist', { name })).id);
  }
  return out;
}

/**
 * Apply a confirmed MusicBrainz match (#16): only the ticked fields, through
 * the ordinary album update, with the release id so a later refresh is one
 * lookup. A label or artist is added only when its own row is ticked; the
 * track list (#167) replaces the album's whole list, in the same PATCH.
 */
export async function applyLookup(formData: FormData) {
  const albumId = field(formData, 'albumId');
  const releaseId = field(formData, 'musicbrainzReleaseId');
  const back = `/album/${enc(albumId)}/lookup/${enc(releaseId)}`;
  const apply = new Set(all(formData, 'apply'));

  const body: Record<string, unknown> = { musicbrainzReleaseId: releaseId };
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
  if (Object.keys(body).length === 1 && !apply.has('label') && !apply.has('artists')) redirect(`${back}?error=nothing`);

  let code: ActionErrorCode | undefined;
  try {
    if (apply.has('label')) body.labelId = await labelIdFor(formData);
    if (apply.has('artists')) body.artistIds = await artistIdsFor(formData);
    await apiPatch(`/album/${enc(albumId)}`, body);
  } catch (error) {
    code = actionErrorCode(error);
  }
  redirect(code ? `${back}?error=${code}` : `/album/${enc(albumId)}?looked-up=1`);
}
