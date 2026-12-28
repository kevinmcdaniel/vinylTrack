'use client';

import { useEffect, useState } from 'react';

const base = 'rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60';
const primaryButton = `${base} bg-primary text-primary-text`;
const quietButton = `${base} border border-border text-text`;

export type SearchButton = { value?: string; label: string; primary?: boolean };

/**
 * The lookup's search buttons (#191): one per source, off while the search
 * runs. The form is a plain GET, so React's form status never hears of it.
 */
export default function SearchButtons({ buttons }: { buttons: SearchButton[] }) {
  const [tapped, setTapped] = useState<number | null>(null);

  // The back button can restore this page as it was left: mid-search.
  useEffect(() => {
    const reset = () => setTapped(null);
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  return (
    <div className="flex flex-wrap gap-2">
      {buttons.map((b, i) => (
        <button
          key={b.label}
          type="submit"
          {...(b.value ? { name: 'source', value: b.value } : {})}
          disabled={tapped !== null}
          aria-live="polite"
          className={b.primary ? primaryButton : quietButton}
          // After this click's submit: a button already off isn't sent, and
          // its value is what says which source to search.
          // Not when the browser will refuse the form: nothing would turn it back on.
          onClick={(e) => { if (e.currentTarget.form?.checkValidity()) setTimeout(() => setTapped(i), 0); }}
        >
          {tapped === i ? 'Searching…' : b.label}
        </button>
      ))}
    </div>
  );
}
