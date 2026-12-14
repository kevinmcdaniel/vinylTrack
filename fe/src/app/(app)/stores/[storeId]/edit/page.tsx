import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { requireActiveUser } from '@/lib/session';
import { storeLabel } from '@/lib/stores';
import type { Source } from '@/lib/types';
import FormError from '@/ui/FormError';
import { STORE_MESSAGES, StoreFields } from '@/ui/StoresList';
import { deleteStore, updateStore } from '../../actions';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ storeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Edit a store, and (admins only) delete one, a second tap away in a closed <details> (#151). */
export default async function EditStorePage({ params, searchParams }: Props) {
  const [{ storeId }, { error }, user] = await Promise.all([params, searchParams, requireActiveUser()]);
  let store: Source;
  try {
    store = await apiGet<Source>(`/source/${encodeURIComponent(storeId)}`);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href="/stores" className="text-sm text-primary underline">← Stores</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Edit {store.name}</h1>
      </div>
      <FormError code={typeof error === 'string' ? error : undefined} messages={STORE_MESSAGES} />
      <form action={updateStore} className="flex flex-col gap-2">
        <input type="hidden" name="id" value={store.id} />
        <StoreFields store={store} submitLabel="Save" />
      </form>
      {user.isAdmin && (
        <details>
          <summary className="cursor-pointer text-sm text-primary underline">Delete…</summary>
          <form action={deleteStore} className="mt-2">
            <input type="hidden" name="id" value={store.id} />
            <button type="submit" className="text-sm text-primary underline" aria-label={`Delete ${storeLabel(store)}`}>Delete</button>
          </form>
        </details>
      )}
    </section>
  );
}
