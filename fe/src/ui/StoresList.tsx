import Link from 'next/link';
import { storeLabel, storePlace } from '@/lib/stores';
import type { Source } from '@/lib/types';
import FormError from './FormError';
import ListRow from './ListRow';
import RowFilter from './RowFilter';

type Action = (formData: FormData) => Promise<void>;

export const STORE_MESSAGES = {
  'invalid': 'Give the store a name.',
  'duplicate': 'That store is already in the list.',
  'in-use': 'Some copies came from that store. Change them first.',
  'forbidden': 'Only an admin can do that.',
  'not-found': 'That store no longer exists.',
};

const input = 'w-full rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex min-w-0 flex-1 flex-col gap-1 text-sm text-text';

/** Name, city and state, shared by the add form and the edit page. Only the name is required. */
export function StoreFields({ store, submitLabel }: { store?: Source; submitLabel: string }) {
  return (
    <>
      <label className={label}>
        Name
        <input name="name" required defaultValue={store?.name} className={input} />
      </label>
      <div className="flex gap-2">
        <label className={label}>
          City
          <input name="city" defaultValue={store?.city ?? ''} className={input} />
        </label>
        <label className={label}>
          State
          <input name="state" defaultValue={store?.state ?? ''} className={input} />
        </label>
      </div>
      <button type="submit" className="self-start rounded-md bg-primary px-3 py-1 text-sm font-medium text-primary-text">{submitLabel}</button>
    </>
  );
}

/** Add stores, and one line per store with an Edit link (#151), in the owners list's shape (#137). */
export default function StoresList({ stores, error, actions }: {
  stores: Source[];
  error?: string;
  actions: { create: Action };
}) {
  return (
    <div className="flex flex-col gap-4">
      <FormError code={error} messages={STORE_MESSAGES} />
      <form action={actions.create} className="flex flex-col gap-2">
        <StoreFields submitLabel="Add store" />
      </form>
      {stores.length === 0 ? (
        <p className="text-sm text-text-muted">No stores yet.</p>
      ) : (
        <RowFilter label="Filter stores" count={stores.length}>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {stores.map((store) => (
              <ListRow
                key={store.id}
                filterText={storeLabel(store)}
                meta={storePlace(store) || undefined}
                action={<Link href={`/stores/${encodeURIComponent(store.id)}/edit`} className="text-primary underline" aria-label={`Edit ${storeLabel(store)}`}>Edit</Link>}
              >
                {store.name}
              </ListRow>
            ))}
          </ul>
        </RowFilter>
      )}
    </div>
  );
}
