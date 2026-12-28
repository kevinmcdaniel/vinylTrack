import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { releaseField, releaseIdOf, releasePath, sourceOfRelease } from '@/lib/lookup';
import { lookupProblem } from '@/lib/lookupSearch';
import type { Collection, LookupRelease } from '@/lib/types';
import { DiscogsCredit, DiscogsNotice } from '@/ui/DiscogsCredit';
import FormError from '@/ui/FormError';
import { chooseRelease } from '../actions';

export const dynamic = 'force-dynamic';

const primaryButton = 'rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-text';

const MESSAGES = {
  'invalid': 'That label or artist couldn’t be added. Untick it and add it on the next screen instead.',
  'in-use': 'That label or artist couldn’t be added. Untick it and add it on the next screen instead.',
  'forbidden': 'You can’t add to this collection.',
  'not-found': 'That collection no longer exists.',
};

type Props = {
  params: Promise<{ collectionId: string; releaseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Confirm a release for a new album (#16, Discogs since #169), from add-copy.
 * Shows what the source has; a label or artist we'd have to add gets a ticked box.
 * "Use this release" adds the ticked ones and opens add-copy's New album
 * filled in from the release, where anything can still be changed. A plain
 * POST form.
 */
export default async function ConfirmNewAlbumPage({ params, searchParams }: Props) {
  const [{ collectionId, releaseId }, { error }] = await Promise.all([params, searchParams]);
  let collection: Collection;
  let release: LookupRelease | null = null;
  let problem: string | undefined;
  const source = sourceOfRelease(releaseId);
  try {
    collection = await apiGet<Collection>(`/collection/${encodeURIComponent(collectionId)}`);
    release = await apiGet<LookupRelease>(releasePath(releaseId));
  } catch (e) {
    if (e instanceof ApiError && (e.notFound || e.status === 406)) notFound();
    if (!(e instanceof ApiError && e.status === 503)) throw e;
    problem = lookupProblem(source, e);
  }
  const back = `/collection/${encodeURIComponent(collection!.id)}/lookup${source === 'discogs' ? '?source=discogs' : ''}`;

  if (!release) {
    return (
      <section className="flex flex-col gap-4">
        <Link href={back} className="text-sm text-primary underline">← Back to the search</Link>
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger-text">
          {problem}
        </p>
      </section>
    );
  }

  const meta = [release.format, release.year, release.genre].filter(Boolean).join(' · ');
  const labelLine = [release.label?.name, release.catalogNumber].filter(Boolean).join(' · ');
  const label = release.label;

  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={back} className="text-sm text-primary underline">← Back to the search</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Add a copy of this release?</h1>
      </div>
      <FormError code={typeof error === 'string' ? error : undefined} messages={MESSAGES} />

      <div className="flex gap-3 rounded-xl border border-border bg-surface p-3">
        {release.coverImageUrl && (
          // From the Cover Art Archive (#16); next/image is off app-wide (#129).
          // eslint-disable-next-line @next/next/no-img-element
          <img src={release.coverImageUrl} alt={`Cover of ${release.title}`} width={96} height={96}
            className="h-24 w-24 shrink-0 rounded-md bg-surface-2 object-cover" />
        )}
        <div className="flex min-w-0 flex-col gap-0.5 text-sm">
          <span className="font-medium text-text">{release.title}</span>
          <span className="text-text">{release.artistCredit}</span>
          {meta && <span className="text-text-muted">{meta}</span>}
          {labelLine && <span className="text-text-muted">{labelLine}</span>}
          {release.barcode && <span className="text-text-muted">Barcode {release.barcode}</span>}
        </div>
      </div>

      <form action={chooseRelease} className="flex flex-col gap-3">
        <input type="hidden" name="collectionId" value={collection!.id} />
        <input type="hidden" name={releaseField(source)} value={releaseIdOf(release)} />
        <input type="hidden" name="labelName" value={label?.name ?? ''} />
        <ul className="flex flex-col gap-1.5 text-sm text-text">
          {label && (label.match ? (
            <li>Label: matches {label.match.name}</li>
          ) : (
            <li>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="addLabel" value="1" defaultChecked />
                Add label {label.name}
              </label>
            </li>
          ))}
          {release.artists.map((a, i) => (a.match ? (
            <li key={i}>Artist: matches {a.match.name}</li>
          ) : (
            <li key={i}>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="addArtist" value={a.name} defaultChecked />
                Add artist {a.name}
              </label>
            </li>
          )))}
        </ul>
        <p className="text-xs text-text-muted">Next you’ll fill in where the copy is and whose it is. Anything above can still be changed there.</p>
        <button type="submit" className={`${primaryButton} self-start`}>Use this release</button>
      </form>
      {release.source === 'discogs' && <div className="flex flex-col gap-1"><DiscogsCredit releaseId={release.discogsReleaseId} /><DiscogsNotice /></div>}
    </section>
  );
}
