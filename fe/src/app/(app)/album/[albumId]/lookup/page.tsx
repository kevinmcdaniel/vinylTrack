import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { canSearch, lookupQuery, searchedByText } from '@/lib/lookup';
import type { AlbumDetail, Label, LookupCandidate, LookupSearch } from '@/lib/types';

export const dynamic = 'force-dynamic';

const input = 'rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex flex-col gap-1 text-sm text-text';
const primaryButton = 'rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-text';

type Props = {
  params: Promise<{ albumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type Outcome = { search: LookupSearch } | { problem: string } | null;

// The BE refuses before calling out when there's nothing to search on; a 503
// is MusicBrainz busy or down. Either reads as a line on the page.
async function runSearch(query: Record<string, string>): Promise<Outcome> {
  try {
    return { search: await apiGet<LookupSearch>('/lookup/musicbrainz/search', query) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 503) return { problem: 'MusicBrainz is busy right now. Try again in a moment.' };
    if (error instanceof ApiError && error.status === 406) return { problem: 'Check the search: the label may no longer exist.' };
    throw error;
  }
}

function Candidate({ albumId, c }: { albumId: string; c: LookupCandidate }) {
  const meta = [c.date, c.country, c.format, `${c.trackCount} tracks`].filter(Boolean).join(' · ');
  return (
    <li>
      <Link
        href={`/album/${encodeURIComponent(albumId)}/lookup/${encodeURIComponent(c.musicbrainzReleaseId)}`}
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
 * Look an album up on MusicBrainz (#16). Opens with the album's own label,
 * catalog number, artist and title and searches straight away; after that it
 * searches whatever the form sent. Works before JS loads: a GET form, and
 * each candidate a link to the confirm screen.
 */
export default async function LookupPage({ params, searchParams }: Props) {
  const [{ albumId }, query] = await Promise.all([params, searchParams]);
  let album: AlbumDetail;
  let labels: Label[];
  try {
    [album, labels] = await Promise.all([
      apiGet<AlbumDetail>(`/album/${encodeURIComponent(albumId)}`),
      apiGet<Label[]>('/label'),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }

  const q = lookupQuery(album, query);
  const outcome: Outcome = canSearch(q) ? await runSearch(q) : null;

  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={`/album/${encodeURIComponent(album.id)}/edit`} className="text-sm text-primary underline">← Edit {album.title}</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Look up on MusicBrainz</h1>
      </div>

      <form method="get" className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3">
        <input type="hidden" name="searched" value="1" />
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>
            Label
            <select name="labelId" defaultValue={q.labelId} className={input}>
              <option value="">Any label</option>
              {labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label className={label}>
            Catalog number
            <input name="catalogNumber" defaultValue={q.catalogNumber} className={input} />
          </label>
        </div>
        <label className={label}>
          Barcode
          <input name="barcode" inputMode="numeric" defaultValue={q.barcode} className={input} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>
            Artist
            <input name="artist" defaultValue={q.artist} className={input} />
          </label>
          <label className={label}>
            Title
            <input name="title" defaultValue={q.title} className={input} />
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
            {outcome.search.candidates.map((c) => <Candidate key={c.musicbrainzReleaseId} albumId={album.id} c={c} />)}
          </ul>
        </>
      ))}
    </section>
  );
}
