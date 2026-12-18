'use client';

import { useId, useMemo, useState, useTransition } from 'react';
import { leadingLetters, suggestLabels } from '@/lib/labels';
import type { Label } from '@/lib/types';

export type CreateLabel = (input: { name: string; abbreviation: string }) => Promise<{ label: Label } | { error: string }>;

const input = 'w-full rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const field = 'flex min-w-0 flex-1 flex-col gap-1 text-sm text-text';

// Enter (a phone's "Go") must never add a half-typed label: adding is the
// explicit button only, like StorePicker.
const ignoreEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault(); };

/**
 * An album's catalog number and label (#164): two separate real fields,
 * `catalogNumber` and `labelId`, so both post before JS loads. With JS, the
 * catalog number suggests a label from the abbreviations: exactly one match is
 * picked while no label is chosen, several move to the top, none is hidden.
 * A label you or the album picked is never changed by it. Typing in the find
 * box narrows the list and offers to add a new label, its abbreviation taken
 * from the catalog number's letters.
 */
export default function LabelPicker({ labels: initial, defaultLabelId, defaultCatalogNumber, create }: {
  labels: Label[];
  defaultLabelId?: string | null;
  defaultCatalogNumber?: string | null;
  create: CreateLabel;
}) {
  const [labels, setLabels] = useState(initial);
  const [value, setValue] = useState(defaultLabelId ?? '');
  // True while the pick is only the catalog number's own suggestion.
  const [auto, setAuto] = useState(false);
  const [catalogNumber, setCatalogNumber] = useState(defaultCatalogNumber ?? '');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [abbreviation, setAbbreviation] = useState('');
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const catalogId = useId();
  const searchId = useId();

  const suggested = useMemo(() => suggestLabels(labels, catalogNumber), [labels, catalogNumber]);
  const name = query.trim();

  const pick = (id: string) => { setValue(id); setAuto(false); };

  const onCatalogNumber = (next: string) => {
    setCatalogNumber(next);
    if (value && !auto) return;
    const found = suggestLabels(labels, next);
    setValue(found.length === 1 ? found[0]!.id : '');
    setAuto(found.length === 1);
  };

  const suggestedIds = suggested.map((l) => l.id);
  const rest = labels
    .filter((l) => !suggestedIds.includes(l.id))
    .filter((l) => l.id === value || l.name.toLowerCase().includes(name.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

  const startAdding = () => {
    setAbbreviation(leadingLetters(catalogNumber));
    setAdding(true);
  };

  const add = () => {
    setFailed(false);
    startTransition(async () => {
      const result = await create({ name, abbreviation: abbreviation.trim() });
      if ('label' in result) {
        const { label } = result;
        // It may be one already listed: the action hands back the existing label.
        setLabels((prev) => [...prev.filter((l) => l.id !== label.id), label]);
        pick(label.id);
        setQuery('');
        setAdding(false);
      } else {
        setFailed(true);
      }
    });
  };

  const choice = (id: string, text: string, isSuggested = false) => (
    <li key={id}>
      <label className="flex items-center gap-2 text-sm text-text">
        <input type="radio" name="labelId" value={id} checked={value === id} onChange={() => pick(id)} />
        {text}
        {isSuggested && <span className="text-xs text-text-muted">suggested</span>}
      </label>
    </li>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className={field}>
        <label htmlFor={catalogId}>Catalog number</label>
        <input
          id={catalogId}
          name="catalogNumber"
          value={catalogNumber}
          onChange={(e) => onCatalogNumber(e.target.value)}
          placeholder="CS 9914"
          className={input}
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm text-text">Label</legend>
        <label htmlFor={searchId} className="sr-only">Find a label</label>
        <input
          id={searchId}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={ignoreEnter}
          placeholder="Find or add a label"
          className={input}
        />
        {name && !adding && (
          <button type="button" onClick={startAdding} className="self-start text-sm text-primary underline">
            Add &ldquo;{name}&rdquo;
          </button>
        )}
        {name && adding && (
          <div className="flex flex-col gap-2 rounded-md border border-border p-2">
            <p className="text-sm text-text">New label: {name}</p>
            <label className={field}>
              Abbreviation (optional)
              <input value={abbreviation} onChange={(e) => setAbbreviation(e.target.value)} onKeyDown={ignoreEnter} className={input} />
            </label>
            <button type="button" onClick={add} disabled={pending} className="self-start rounded-md bg-primary px-3 py-1 text-sm font-medium text-primary-text">
              Add label
            </button>
          </div>
        )}
        {failed && <p role="status" className="text-sm text-danger-text">Couldn&rsquo;t add that label. Please try again.</p>}
        <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-surface p-2">
          {choice('', 'No label')}
          {suggested.map((l) => choice(l.id, l.name, true))}
          {rest.map((l) => choice(l.id, l.name))}
        </ul>
      </fieldset>
    </div>
  );
}
