import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { canSearch, lookupQuery } from '@/lib/lookup';
import { lookupSources, pickSource, runLookupSearches } from '@/lib/lookupSearch';
import type { AlbumDetail, Label, LookupSources } from '@/lib/types';
import LookupSearch from '@/ui/LookupSearch';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ albumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Look an album up on MusicBrainz (#16) or Discogs (#169). Opens with the album's own label,
 * catalog number, artist and title and searches straight away; after that it
 * searches whatever the form sent.
 */
export default async function LookupPage({ params, searchParams }: Props) {
  const [{ albumId }, query] = await Promise.all([params, searchParams]);
  let album: AlbumDetail;
  let labels: Label[];
  let sources: LookupSources;
  try {
    [album, labels, sources] = await Promise.all([
      apiGet<AlbumDetail>(`/album/${encodeURIComponent(albumId)}`),
      apiGet<Label[]>('/label'),
      lookupSources(),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }

  const q = lookupQuery(album, query);
  const source = pickSource(query.source, sources);
  const results = canSearch(q) ? await runLookupSearches(q, source) : [];

  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={`/album/${encodeURIComponent(album.id)}/edit`} className="text-sm text-primary underline">← Edit {album.title}</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Look this album up</h1>
      </div>
      <LookupSearch query={q} labels={labels} results={results} base={`/album/${encodeURIComponent(album.id)}/lookup`} source={source} sources={sources} />
    </section>
  );
}
