'use server';

import { redirect } from 'next/navigation';
import { apiDelete, apiPatch, apiPost } from '@/lib/api';
import { actionErrorCode } from '@/lib/actionErrors';
import { field } from '@/lib/formFields';

const enc = encodeURIComponent;
const storePath = (formData: FormData) => `/source/${enc(field(formData, 'id'))}`;
const editPage = (formData: FormData) => `/stores/${enc(field(formData, 'id'))}/edit`;
// A blank city or state goes out as null, so it clears on edit.
const storeBody = (formData: FormData) => ({
  name: field(formData, 'name'),
  city: field(formData, 'city') || null,
  state: field(formData, 'state') || null,
});

// redirect() throws, so it runs after the try. A 409 means two things here: a
// duplicate on save (`conflict`), copies still pointing at the store on delete.
async function run(write: () => Promise<unknown>, refused: string, conflict: 'duplicate' | 'in-use') {
  let code: string | undefined;
  try {
    await write();
  } catch (error) {
    code = actionErrorCode(error);
    if (code === 'in-use') code = conflict;
  }
  const to = code === 'not-found' ? '/stores' : refused;
  redirect(code ? `${to}?error=${code}` : '/stores');
}

export async function createStore(formData: FormData) {
  await run(() => apiPost('/source', storeBody(formData)), '/stores', 'duplicate');
}

export async function updateStore(formData: FormData) {
  await run(() => apiPatch(storePath(formData), storeBody(formData)), editPage(formData), 'duplicate');
}

export async function deleteStore(formData: FormData) {
  await run(() => apiDelete(storePath(formData)), editPage(formData), 'in-use');
}
