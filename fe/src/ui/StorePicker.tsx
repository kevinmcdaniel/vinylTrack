'use client';

import { useId, useState, useTransition } from 'react';

type Option = { id: string; label: string };
type NewStore = { name: string; city: string; state: string };
export type CreateStore = (store: NewStore) => Promise<{ item: Option } | { error: string }>;

const input = 'w-full rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex min-w-0 flex-1 flex-col gap-1 text-sm text-text';

// Enter (a phone's "Go") must never submit the copy form half-filled (PR #112
// review), nor add a half-typed store: adding is the explicit button only.
const ignoreEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault(); };

/**
 * Where a copy was bought (#151): optional, one of the family's stores or a new
 * one. Works like ArtistPicker, with radios since a copy has one store: each is
 * a real `sourceId` field, so picking works before JS loads, and typing narrows
 * the list (the picked one stays) and offers to add what you typed. The add
 * button shows even for a name already listed: it may be another city's.
 */
export default function StorePicker({ stores: initial, defaultValue, create }: {
  stores: Option[];
  defaultValue?: string | null;
  create: CreateStore;
}) {
  const [stores, setStores] = useState(initial);
  const [value, setValue] = useState(defaultValue ?? '');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const searchId = useId();

  const name = query.trim();
  const shown = stores
    .filter((s) => s.id === value || s.label.toLowerCase().includes(name.toLowerCase()))
    .sort((a, b) => a.label.localeCompare(b.label));

  const add = () => {
    setFailed(false);
    startTransition(async () => {
      const result = await create({ name, city: city.trim(), state: state.trim() });
      if ('item' in result) {
        const { item } = result;
        // It may be one already listed: the action hands back the existing store.
        setStores((prev) => [...prev.filter((s) => s.id !== item.id), item]);
        setValue(item.id);
        setQuery('');
        setCity('');
        setState('');
        setAdding(false);
      } else {
        setFailed(true);
      }
    });
  };

  const choice = (id: string, text: string) => (
    <li key={id}>
      <label className="flex items-center gap-2 text-sm text-text">
        <input type="radio" name="sourceId" value={id} checked={value === id} onChange={() => setValue(id)} />
        {text}
      </label>
    </li>
  );

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm text-text">Store</legend>
      <label htmlFor={searchId} className="sr-only">Find a store</label>
      <input
        id={searchId}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={ignoreEnter}
        placeholder="Find or add a store"
        className={input}
      />
      {name && !adding && (
        <button type="button" onClick={() => setAdding(true)} className="self-start text-sm text-primary underline">
          Add &ldquo;{name}&rdquo;
        </button>
      )}
      {name && adding && (
        <div className="flex flex-col gap-2 rounded-md border border-border p-2">
          <p className="text-sm text-text">New store: {name}</p>
          <div className="flex gap-2">
            <label className={label}>
              City
              <input value={city} onChange={(e) => setCity(e.target.value)} onKeyDown={ignoreEnter} className={input} />
            </label>
            <label className={label}>
              State
              <input value={state} onChange={(e) => setState(e.target.value)} onKeyDown={ignoreEnter} className={input} />
            </label>
          </div>
          <button type="button" onClick={add} disabled={pending} className="self-start rounded-md bg-primary px-3 py-1 text-sm font-medium text-primary-text">
            Add store
          </button>
        </div>
      )}
      {failed && <p role="status" className="text-sm text-danger-text">Couldn&rsquo;t add that store. Please try again.</p>}
      <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-surface p-2">
        {choice('', 'No store')}
        {shown.map((s) => choice(s.id, s.label))}
      </ul>
    </fieldset>
  );
}
