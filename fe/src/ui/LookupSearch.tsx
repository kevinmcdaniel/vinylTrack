import Link from 'next/link';
import { searchedByText, type LookupQuery } from '@/lib/lookup';
import type { LookupOutcome } from '@/lib/lookupSearch';
import type { Label, LookupCandidate } from '@/lib/types';

const input = 'rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex flex-col gap-1 text-sm text-text';
const primaryButton = 'rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-text';

function Candidate({ base, c }: { base: string; c: LookupCandidate }) {
  const meta = [c.date, c.country, c.format, `${c.trackCount} tracks`].filter(Boolean).join(' · ');
  return (
    <li>
      <Link
        href={`${base}/${encodeURIComponent(c.musicbrainzReleaseId)}`}
        className="flex gap-3 rounded-xl border border-border bg-surface p-2 hover:bg-surface-2"
      >
        {/* Straight from the Cover Art Archive (#16); a release with no front
            image shows the alt text instead. next/image is off app-wide (#129). */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={c.coverThumbUrl} alt={`Cover of ${c.title}`} width={64} height={64} loading="lazy"
          className="h-16 w-16 shrink-0 rounded-md bg-surface-2 object-cover" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-text">{c.title}</span>
          <span className="truncate text-sm text-text">{c.artistCredit}</span>
          <span className="text-xs text-text-muted">{meta}</span>
          {c.labels.map((l, i) => (
            <span key={i} className="text-xs text-text-muted">{[l.name, l.catalogNumber].filter(Boolean).join(' · ')}</span>
          ))}
        </span>
      </Link>
    </li>
  );
}

/**
 * The MusicBrainz search form and its candidates (#16), shared by an album's
 * lookup and a collection's (add-copy). A GET form, so it works before JS
 * loads; each candidate links to `<base>/<release id>`, the confirm screen.
 */
export default function LookupSearch({ query, labels, outcome, base }: {
  query: LookupQuery;
  labels: Label[];
  outcome: LookupOutcome;
  base: string;
}) {
  return (
    <>
      <form method="get" className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3">
        <input type="hidden" name="searched" value="1" />
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>
            Label
            <select name="labelId" defaultValue={query.labelId} className={input}>
              <option value="">Any label</option>
              {labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label className={label}>
            Catalog number
            <input name="catalogNumber" defaultValue={query.catalogNumber} className={input} />
          </label>
        </div>
        <label className={label}>
          Barcode
          <input name="barcode" inputMode="numeric" defaultValue={query.barcode} className={input} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>
            Artist
            <input name="artist" defaultValue={query.artist} className={input} />
          </label>
          <label className={label}>
            Title
            <input name="title" defaultValue={query.title} className={input} />
          </label>
        </div>
        <p className="text-xs text-text-muted">Label and catalog number first, then barcode, then artist and title.</p>
        <button type="submit" className={`${primaryButton} self-start`}>Search</button>
      </form>

      {!outcome && (
        <p className="text-sm text-text-muted">Give a catalog number, a barcode or a title to search on.</p>
      )}
      {outcome && 'problem' in outcome && (
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger-text">{outcome.problem}</p>
      )}
      {outcome && 'search' in outcome && (outcome.search.candidates.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing on MusicBrainz matches. Try the title alone, or fewer words.</p>
      ) : (
        <>
          <p className="text-sm text-text-muted">
            Found {searchedByText(outcome.search.searchedBy)}. Pick the pressing you have; nothing changes until you confirm.
          </p>
          <ul className="flex flex-col gap-2">
            {outcome.search.candidates.map((c) => <Candidate key={c.musicbrainzReleaseId} base={base} c={c} />)}
          </ul>
        </>
      ))}
    </>
  );
}
