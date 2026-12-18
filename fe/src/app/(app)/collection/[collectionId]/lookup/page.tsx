import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { canSearch, lookupQueryFrom } from '@/lib/lookup';
import { runLookupSearch } from '@/lib/lookupSearch';
import type { Collection, Label } from '@/lib/types';
import LookupSearch from '@/ui/LookupSearch';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ collectionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Look a new album up on MusicBrainz before adding a copy of it (#16). Same
 * search as an album's lookup, starting from whatever the URL says; a pick
 * goes to this collection's confirm screen, which hands the release to
 * add-copy's New album.
 */
export default async function CollectionLookupPage({ params, searchParams }: Props) {
  const [{ collectionId }, query] = await Promise.all([params, searchParams]);
  let collection: Collection;
  let labels: Label[];
  try {
    [collection, labels] = await Promise.all([
      apiGet<Collection>(`/collection/${encodeURIComponent(collectionId)}`),
      apiGet<Label[]>('/label'),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }

  const q = lookupQueryFrom(query);
  const outcome = canSearch(q) ? await runLookupSearch(q) : null;
  const id = encodeURIComponent(collection.id);

  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={`/collection/${id}/copy/new?mode=new`} className="text-sm text-primary underline">← Add a copy to {collection.name}</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Look up a new album on MusicBrainz</h1>
      </div>
      <LookupSearch query={q} labels={labels} outcome={outcome} base={`/collection/${id}/lookup`} />
    </section>
  );
}
