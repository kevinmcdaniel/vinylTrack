import Link from 'next/link';
import { discogsReleaseUrl, releaseIdOf, searchedByText, SOURCE_NAMES, type LookupQuery } from '@/lib/lookup';
import type { LookupPick, LookupResult } from '@/lib/lookupSearch';
import type { Label, LookupCandidate, LookupSources } from '@/lib/types';
import { DiscogsCredit, DiscogsNotice } from './DiscogsCredit';
import LinkPending from './LinkPending';
import SearchButtons from './SearchButtons';

const input = 'rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex flex-col gap-1 text-sm text-text';

function Candidate({ base, c }: { base: string; c: LookupCandidate }) {
  const meta = [c.date, c.country, c.format, c.trackCount === null ? null : `${c.trackCount} tracks`].filter(Boolean).join(' · ');
  return (
    <li className="flex flex-col gap-1">
      <Link
        href={`${base}/${encodeURIComponent(releaseIdOf(c))}`}
        className="flex gap-3 rounded-xl border border-border bg-surface p-2 hover:bg-surface-2"
      >
        {/* Straight from the Cover Art Archive (#16); a release with no front
            image shows the alt text instead. next/image is off app-wide (#129). */}
        {c.coverThumbUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.coverThumbUrl} alt={`Cover of ${c.title}`} width={64} height={64} loading="lazy"
            className="h-16 w-16 shrink-0 rounded-md bg-surface-2 object-cover" />
        )}
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-text">{c.title}</span>
          <span className="truncate text-sm text-text">{c.artistCredit}</span>
          <span className="text-xs text-text-muted">{meta}</span>
          {c.labels.map((l, i) => (
            <span key={i} className="text-xs text-text-muted">{[l.name, l.catalogNumber].filter(Boolean).join(' · ')}</span>
          ))}
          <LinkPending />
        </span>
      </Link>
      {c.source === 'discogs' && (
        <a href={discogsReleaseUrl(c.discogsReleaseId)} className="self-end text-xs text-primary underline">See it on Discogs</a>
      )}
    </li>
  );
}

// One source's candidates, or why there are none. `other`: there is a source left to try.
function Results({ base, source, outcome, other }: LookupResult & { base: string; other: boolean }) {
  if (!outcome) return null;
  if ('problem' in outcome) return <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger-text">{outcome.problem}</p>;
  const { candidates, searchedBy } = outcome.search;
  if (candidates.length === 0) {
    return (
      <p className="text-sm text-text-muted">
        Nothing on {SOURCE_NAMES[source]} matches. Try the title alone, or fewer words{other ? `, or search ${SOURCE_NAMES[source === 'discogs' ? 'musicbrainz' : 'discogs']}` : ''}.
      </p>
    );
  }
  return (
    <section id={`on-${source}`} aria-label={`On ${SOURCE_NAMES[source]}`} className="flex flex-col gap-2">
      <p className="text-sm text-text-muted">
        Found {searchedByText(searchedBy)} on {SOURCE_NAMES[source]}. Pick the pressing you have; nothing changes until you confirm.
      </p>
      <ul className="flex flex-col gap-2">
        {candidates.map((c) => <Candidate key={releaseIdOf(c)} base={base} c={c} />)}
      </ul>
      {source === 'discogs' && <DiscogsCredit />}
    </section>
  );
}

/**
 * The search form and its candidates (#16), shared by an album's
 * lookup and a collection's (add-copy). A GET form, so it works before JS
 * loads; each candidate links to `<base>/<release id>`, the confirm screen. With
 * Discogs set up (#169) there is a button per source and one for both, each
 * sending the same fields; without it, nothing mentions Discogs.
 */
export default function LookupSearch({ query, labels, results, base, source, sources }: {
  query: LookupQuery;
  labels: Label[];
  /** Empty when there was nothing to search on. */
  results: LookupResult[];
  base: string;
  source: LookupPick;
  sources: LookupSources;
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
        <SearchButtons buttons={sources.discogs
          ? (['musicbrainz', 'discogs', 'both'] as const).map((s) => ({ value: s, label: s === 'both' ? 'Search both' : `Search ${SOURCE_NAMES[s]}`, primary: s === source }))
          : [{ label: 'Search', primary: true }]} />
      </form>

      {results.length === 0 && (
        <p className="text-sm text-text-muted">Give a catalog number, a barcode or a title to search on.</p>
      )}
      {results.length > 1 && (
        <p className="flex gap-3 text-sm">
          {results.map(({ source: s, outcome: o }) => (
            o && 'search' in o && o.search.candidates.length > 0
              ? <a key={s} href={`#on-${s}`} className="text-primary underline">{SOURCE_NAMES[s]} ({o.search.candidates.length})</a>
              : <span key={s} className="text-text-muted">{SOURCE_NAMES[s]} ({o && 'problem' in o ? 'no answer' : 'none'})</span>
          ))}
        </p>
      )}
      {results.map((r) => <Results key={r.source} base={base} {...r} other={sources.discogs && results.length === 1} />)}
      {source !== 'musicbrainz' && <DiscogsNotice />}
    </>
  );
}
