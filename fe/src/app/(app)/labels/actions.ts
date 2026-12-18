'use server';

import { redirect } from 'next/navigation';
import { apiDelete, apiPatch, apiPost } from '@/lib/api';
import { actionErrorCode } from '@/lib/actionErrors';
import { field } from '@/lib/formFields';

// Record labels (#164). A label's name and each of its abbreviations are
// separate BE writes, so every form here makes exactly one call.

const enc = encodeURIComponent;
const labelPath = (formData: FormData) => `/label/${enc(field(formData, 'id'))}`;
const editPage = (formData: FormData) => `/labels/${enc(field(formData, 'id'))}/edit`;

// redirect() throws, so it runs after the try. `codes` renames a refusal for
// the page that shows it; a label that is gone always goes back to the list.
async function run(write: () => Promise<unknown>, done: string, refused: string, codes: Record<string, string> = {}) {
  let code: string | undefined;
  try {
    await write();
  } catch (error) {
    code = actionErrorCode(error);
    code = codes[code] ?? code;
  }
  if (!code) redirect(done);
  redirect(code === 'not-found' ? `/labels?error=${code}` : `${refused}?error=${code}`);
}

export async function createLabel(formData: FormData) {
  let id: string | undefined;
  let code: string | undefined;
  try {
    id = (await apiPost<{ id: string }>('/label', { name: field(formData, 'name') })).id;
  } catch (error) {
    code = actionErrorCode(error);
    if (code === 'in-use') code = 'duplicate';
  }
  // Straight to the new label, where its abbreviations are added.
  redirect(code ? `/labels?error=${code}` : `/labels/${enc(id!)}/edit`);
}

export async function updateLabel(formData: FormData) {
  await run(() => apiPatch(labelPath(formData), { name: field(formData, 'name') }), '/labels', editPage(formData), { 'in-use': 'duplicate' });
}

export async function deleteLabel(formData: FormData) {
  await run(() => apiDelete(labelPath(formData)), '/labels', editPage(formData));
}

export async function addAbbreviation(formData: FormData) {
  await run(
    () => apiPost(`${labelPath(formData)}/abbreviation`, { abbreviation: field(formData, 'abbreviation') }),
    editPage(formData),
    editPage(formData),
    { 'invalid': 'abbreviation-invalid', 'in-use': 'abbreviation-duplicate' },
  );
}

export async function removeAbbreviation(formData: FormData) {
  await run(
    () => apiDelete(`${labelPath(formData)}/abbreviation/${enc(field(formData, 'abbreviationId'))}`),
    editPage(formData),
    editPage(formData),
    // A missing label shows on the edit page as a 404 anyway.
    { 'not-found': 'abbreviation-gone' },
  );
}
