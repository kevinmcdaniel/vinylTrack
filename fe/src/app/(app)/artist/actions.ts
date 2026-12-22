'use server';

import { redirect } from 'next/navigation';
import { apiGet, apiPatch } from '@/lib/api';
import { actionErrorCode } from '@/lib/actionErrors';
import { field, sameText } from '@/lib/formFields';
import { parseMemberText } from '@/lib/members';
import type { Artist, ArtistDetail } from '@/lib/types';

const enc = encodeURIComponent;

// An artist's own fields and, for a group, its members (#170), in one write.
// A blank optional field clears it. redirect() throws, so the last one runs
// after the try.
export async function updateArtist(formData: FormData) {
  const path = `/artist/${enc(field(formData, 'id'))}`;
  const edit = `${path}/edit`;
  const name = field(formData, 'name');
  if (!name) redirect(`${edit}?error=name`);
  const kind = field(formData, 'kind');
  const body: Record<string, unknown> = {
    name, sortName: field(formData, 'sortName') || null, kind, notes: field(formData, 'notes') || null,
  };

  // The whole list, only when the box is there and its text changed; an
  // emptied box clears it.
  const text = formData.get('members');
  const original = formData.get('membersOriginal');
  if (typeof text === 'string') {
    if (kind === 'person' && text.trim()) redirect(`${edit}?error=members-person`);
    if (typeof original !== 'string' || !sameText(text, original)) {
      const read = await Promise.all([apiGet<ArtistDetail>(path), apiGet<Artist[]>('/artist')]).catch(actionErrorCode);
      if (typeof read === 'string') redirect(`${edit}?error=${read}`);
      const [artist, artists] = read;
      const parsed = parseMemberText(text, { groupId: artist.id, artists, existing: artist.members ?? [] });
      if ('error' in parsed) redirect(`${edit}?error=members-${parsed.error}&line=${parsed.line}`);
      body.members = parsed.members;
    }
  }

  let code: string | undefined;
  try {
    await apiPatch(path, body);
  } catch (error) {
    code = actionErrorCode(error);
  }
  redirect(code ? `${edit}?error=${code}` : path);
}
