'use server';

import { redirect } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/api';
import { LOOKUP_FIELDS } from '@/lib/lookup';
import { actionErrorCode, type ActionErrorCode } from '@/lib/actionErrors';

const enc = encodeURIComponent;
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === 'string' ? v.trim() : '';
};

/**
 * "Use this release" for a new album from add-copy (#16): add only the ticked
 * label and artists we don't have yet (an artist already there by name,
 * ignoring case, is skipped), then open add-copy's New album, which
 * reads the release again and now finds them by name. A label someone added
 * meanwhile (409) is what was wanted, so that carries on. Nothing about the
 * album or copy is written here: add-copy does that when the copy is saved.
 * When both sources have it (#169), the label and artists are the picked
 * source's, and `from` tells add-copy which fields to take from Discogs.
 */
export async function chooseRelease(formData: FormData) {
  const collectionId = field(formData, 'collectionId');
  const discogsId = field(formData, 'discogsReleaseId');
  const mbId = field(formData, 'musicbrainzReleaseId');
  const fromDiscogs = mbId && discogsId ? LOOKUP_FIELDS.filter((key) => formData.get(`from_${key}`) === 'discogs') : [];
  const prefix = (key: 'label' | 'artists') => (fromDiscogs.includes(key) ? 'dc_' : '');
  const labelName = field(formData, `${prefix('label')}labelName`);
  const artistNames = formData.getAll(`${prefix('artists')}addArtist`).map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean);

  let code: ActionErrorCode | undefined;
  try {
    if (formData.get(`${prefix('label')}addLabel`) && labelName) {
      try {
        await apiPost('/label', { name: labelName });
      } catch (error) {
        if (actionErrorCode(error) !== 'in-use') throw error;
      }
    }
    // Artists have no duplicate check in the BE, so a retry after a refusal
    // (the boxes come back ticked) or a double tap would add one twice.
    if (artistNames.length > 0) {
      const have = new Set((await apiGet<{ name: string }[]>('/artist')).map((a) => a.name.toLowerCase()));
      for (const name of artistNames) {
        if (have.has(name.toLowerCase())) continue;
        await apiPost('/artist', { name });
        have.add(name.toLowerCase());
      }
    }
  } catch (error) {
    code = actionErrorCode(error);
  }
  redirect(code
    ? `/collection/${enc(collectionId)}/lookup/${enc(mbId || discogsId)}?error=${code}`
    : `/collection/${enc(collectionId)}/copy/new?mode=new${mbId ? `&mbid=${enc(mbId)}` : ''}${discogsId ? `&discogs=${enc(discogsId)}` : ''}${fromDiscogs.length ? `&from=${fromDiscogs.join(',')}` : ''}`);
}
