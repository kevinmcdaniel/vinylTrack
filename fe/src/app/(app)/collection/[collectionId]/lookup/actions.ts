'use server';

import { redirect } from 'next/navigation';
import { apiPost } from '@/lib/api';
import { actionErrorCode, type ActionErrorCode } from '@/lib/actionErrors';

const enc = encodeURIComponent;
const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === 'string' ? v.trim() : '';
};

/**
 * "Use this release" for a new album from add-copy (#16): add only the ticked
 * label and artists we don't have yet, then open add-copy's New album, which
 * reads the release again and now finds them by name. A label someone added
 * meanwhile (409) is what was wanted, so that carries on. Nothing about the
 * album or copy is written here: add-copy does that when the copy is saved.
 */
export async function chooseRelease(formData: FormData) {
  const collectionId = field(formData, 'collectionId');
  const releaseId = field(formData, 'musicbrainzReleaseId');
  const labelName = field(formData, 'labelName');
  const artistNames = formData.getAll('addArtist').map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean);

  let code: ActionErrorCode | undefined;
  try {
    if (formData.get('addLabel') && labelName) {
      try {
        await apiPost('/label', { name: labelName });
      } catch (error) {
        if (actionErrorCode(error) !== 'in-use') throw error;
      }
    }
    for (const name of artistNames) await apiPost('/artist', { name });
  } catch (error) {
    code = actionErrorCode(error);
  }
  redirect(code
    ? `/collection/${enc(collectionId)}/lookup/${enc(releaseId)}?error=${code}`
    : `/collection/${enc(collectionId)}/copy/new?mode=new&mbid=${enc(releaseId)}`);
}
