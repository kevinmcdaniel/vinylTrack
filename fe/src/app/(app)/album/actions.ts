'use server';

import { redirect } from 'next/navigation';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { actionErrorCode, type ActionErrorCode } from '@/lib/actionErrors';
import { parseCreditText, type CreditPayload, type ParsedCredit, type TrackRef } from '@/lib/credits';
import { sameText } from '@/lib/formFields';
import { parseTracks } from '@/lib/tracks';
import type { AlbumDetail, Artist, Label, LabelAbbreviation } from '@/lib/types';

const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === 'string' ? v.trim() : '';
};
const enc = encodeURIComponent;
const artistIds = (formData: FormData) =>
  formData.getAll('artistIds').filter((v): v is string => typeof v === 'string' && v !== '');
const year = (formData: FormData) => {
  const n = Number.parseInt(field(formData, 'year'), 10);
  return Number.isFinite(n) ? n : null;
};
const OPTIONAL = ['format', 'genre', 'notes'] as const;

// redirect() throws, so it runs after the try: only the BE's own refusal
// becomes an ?error= code, and anything unexpected reaches the error page.
async function attempt(write: () => Promise<unknown>): Promise<ActionErrorCode | undefined> {
  try {
    await write();
    return undefined;
  } catch (error) {
    return actionErrorCode(error);
  }
}

// A blank field clears the value (null), and the artist list is replaced whole.
export async function updateAlbum(formData: FormData) {
  const id = field(formData, 'id');
  const body: Record<string, unknown> = { title: field(formData, 'title') };
  for (const name of OPTIONAL) body[name] = field(formData, name) || null;
  body.year = year(formData);
  body.artistIds = artistIds(formData);
  // Two separate fields (#164); a form without them leaves both alone.
  for (const name of ['labelId', 'catalogNumber']) if (formData.has(name)) body[name] = field(formData, name) || null;
  // The whole track list (#167), when the form has the box and its text
  // changed; empty text clears it. Unchanged text is never sent back: it
  // rounds lengths to the second and can't hold every title.
  const raw = formData.get('tracks');
  const original = formData.get('tracksOriginal');
  const changed = typeof original !== 'string' || !sameText(String(raw ?? ''), original);
  if (formData.has('tracks') && changed) {
    const parsed = parseTracks(typeof raw === 'string' ? raw : '');
    if (parsed.error) redirect(`/album/${enc(id)}/edit?error=tracks-${parsed.error}&line=${parsed.line}`);
    body.tracks = parsed.tracks;
  }
  // The whole credit list (#168), on the same terms as the tracks: only when
  // the box is there and its text changed. Track names count against the
  // list this save writes, or the album's own when the tracks are unchanged.
  const rawCredits = formData.get('credits');
  const creditsOriginal = formData.get('creditsOriginal');
  if (typeof rawCredits === 'string' && (typeof creditsOriginal !== 'string' || !sameText(rawCredits, creditsOriginal))) {
    const [album, artists] = await Promise.all([
      apiGet<AlbumDetail>(`/album/${enc(id)}`),
      apiGet<Artist[]>('/artist'),
    ]);
    const tracks: TrackRef[] = Array.isArray(body.tracks)
      ? inReadOrder(body.tracks as (TrackRef & { disc: number })[])
      : album.tracks ?? [];
    const parsed = parseCreditText(rawCredits, { artists, tracks, existing: album.credits ?? [] });
    if ('error' in parsed) redirect(`/album/${enc(id)}/edit?error=credits-${parsed.error}&line=${parsed.line}`);
    body.credits = await withNewArtists(parsed.credits);
  }
  const code = await attempt(() => apiPatch(`/album/${enc(id)}`, body));
  redirect(code ? `/album/${enc(id)}/edit?error=${code}` : `/album/${enc(id)}`);
}

// The BE reads a track list stable by disc (#167), so a credit's track index
// counts the same way.
const inReadOrder = <T extends { disc: number }>(tracks: T[]) =>
  tracks.map((t, i) => ({ t, i })).sort((a, b) => a.t.disc - b.t.disc || a.i - b.i).map(({ t }) => t);

// A `+Name` line asked for a new artist (#168): each name made once per save,
// before the album write. One the write then refuses stays, like the
// picker's own add.
const withNewArtists = async (credits: ParsedCredit[]): Promise<CreditPayload[]> => {
  const made = new Map<string, string>();
  const out: CreditPayload[] = [];
  for (const credit of credits) {
    if ('artistId' in credit) { out.push(credit); continue; }
    const { newArtist, ...rest } = credit;
    const key = newArtist.toLowerCase();
    if (!made.has(key)) made.set(key, (await apiPost<{ id: string }>('/artist', { name: newArtist })).id);
    out.push({ ...rest, artistId: made.get(key)! });
  }
  return out;
};

export async function deleteAlbum(formData: FormData) {
  const id = field(formData, 'id');
  const code = await attempt(() => apiDelete(`/album/${enc(id)}`));
  redirect(code ? `/album/${enc(id)}/edit?error=${code}` : `/collection/${enc(field(formData, 'collectionId'))}`);
}

export type CreateArtistResult = { artist: { id: string; name: string } } | { error: ActionErrorCode };

/** For ArtistPicker's "add": answers rather than redirects, so the form keeps its state. */
export async function createArtist(name: string): Promise<CreateArtistResult> {
  try {
    const artist = await apiPost<{ id: string; name: string }>('/artist', { name: name.trim() });
    return { artist: { id: artist.id, name: artist.name } };
  } catch (error) {
    return { error: actionErrorCode(error) };
  }
}

export type CreateLabelResult = { label: Label } | { error: ActionErrorCode };

/**
 * LabelPicker's "add a label" (#164): the label, then its abbreviation if one
 * was typed, two separate BE writes. A label already there (a 409) is handed
 * back instead: picking it is what was wanted. A refused abbreviation never
 * undoes the label; it can be fixed on the label's own page.
 */
export async function createLabelInline(input: { name: string; abbreviation: string }): Promise<CreateLabelResult> {
  const name = input.name.trim();
  let label: Label;
  try {
    label = await apiPost<Label>('/label', { name });
  } catch (error) {
    const code = actionErrorCode(error);
    if (code !== 'in-use') return { error: code };
    const existing = (await apiGet<Label[]>('/label')).find((l) => l.name.trim().toLowerCase() === name.toLowerCase());
    if (!existing) return { error: code };
    label = existing;
  }
  const abbreviation = input.abbreviation.trim();
  if (!abbreviation) return { label };
  try {
    const added = await apiPost<LabelAbbreviation>(`/label/${enc(label.id)}/abbreviation`, { abbreviation });
    return { label: { ...label, abbreviations: [...label.abbreviations, added] } };
  } catch (error) {
    actionErrorCode(error);
    return { label };
  }
}
