import type { Source } from './types';

type Store = Pick<Source, 'name' | 'city' | 'state'>;

/** "Austin, TX", or whichever half is known; '' when neither is. */
export const storePlace = (store: Store) => [store.city, store.state].filter(Boolean).join(', ');

/** "Vinyl Vault, Austin, TX" (#151): two shops can share a name, so the place always goes along. */
export const storeLabel = (store: Store) => [store.name, storePlace(store)].filter(Boolean).join(', ');

export const storeOption = (store: Source) => ({ id: store.id, label: storeLabel(store) });

export const storeOptions = (stores: Source[]) =>
  stores.map(storeOption).sort((a, b) => a.label.localeCompare(b.label));

/** The BE's duplicate rule: same name, city and state, ignoring case. */
export const sameStore = (a: Store, b: Store) => {
  const key = (s: Store) => JSON.stringify([s.name, s.city, s.state].map((v) => (v ?? '').trim().toLowerCase()));
  return key(a) === key(b);
};
