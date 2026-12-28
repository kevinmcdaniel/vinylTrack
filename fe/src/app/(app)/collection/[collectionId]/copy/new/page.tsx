import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { locationOptions, ownerOptions } from '@/lib/copyOptions';
import { showsPhysicalDetail } from '@/lib/filters';
import { isDiscogsId, parseFrom, pickRelease, releaseField, releaseIdOf, releasePath, SOURCE_NAMES, sourceOfRelease } from '@/lib/lookup';
import { lookupProblem, readLinked } from '@/lib/lookupSearch';
import { requireActiveUser } from '@/lib/session';
import { storeOptions } from '@/lib/stores';
import type { Artist, Collection, Label, Location, LookupRelease, OwnerRow, Source } from '@/lib/types';
import AlbumChoice, { type AlbumPrefill } from '@/ui/AlbumChoice';
import CopyForm from '@/ui/CopyForm';
import type { MatrixSuggestion } from '@/ui/MatrixRunoutField';
import { createArtist, createLabelInline } from '../../../../album/actions';
import { addCopy, createLocationInline, createOwnerInline, createStoreInline, findAlbumMatches, searchAlbums } from '../../../../copy/actions';
import { trackErrorMessages } from '@/lib/tracks';

export const dynamic = 'force-dynamic';

const MESSAGES = {
  'pick-album': 'Pick an album, or switch to New album.',
  'title': 'Give the new album a title.',
  'invalid': 'Check the details: a location and owner from this collection, a year like 1972, a price like 12.50, a label that still exists.',
  'in-use': 'That location, owner, store or artist no longer exists. Pick again.',
  'forbidden': 'You can’t add copies to this collection.',
};

type Props = {
  params: Promise<{ collectionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The release picked on this collection's lookup (#16), read again so the URL
 * carries only its id. The label and artists the confirm screen added are
 * matched by now; any left unmatched are simply not picked. A release
 * the source no longer has, or a busy source, opens an empty New album. With
 * both ids (#169) it is MusicBrainz's, with the `from` fields and whatever it
 * lacks taken from Discogs.
 */
async function readPrefill(mbid: string | undefined, discogs: string | undefined, from: string): Promise<{ prefill?: AlbumPrefill; matrix?: MatrixSuggestion; problem?: string }> {
  const mbId = mbid && UUID.test(mbid) ? mbid : undefined;
  const discogsId = discogs && isDiscogsId(discogs) ? discogs : undefined;
  const id = mbId ?? discogsId;
  if (!id) return {};
  const source = sourceOfRelease(id);
  let release: LookupRelease;
  try {
    release = await apiGet<LookupRelease>(releasePath(id));
  } catch (e) {
    if (e instanceof ApiError && e.notFound) return { problem: `${SOURCE_NAMES[source]} couldn’t find that release any more. Fill in the album by hand, or look it up again.` };
    if (e instanceof ApiError && e.status === 503) return { problem: `Nothing was filled in. ${lookupProblem(source, e)}` };
    throw e;
  }
  const { linked, problem } = mbId && discogsId ? await readLinked({ ...release, linkedDiscogsId: discogsId }) : {};
  const picked = parseFrom(from);
  if (linked) release = pickRelease(release, linked, picked);
  const matrixFrom = discogsId && (linked || release.source === 'discogs') ? discogsId : undefined;
  return {
    problem,
    // The etching is the copy's, so it is offered below, not filled in (#169).
    ...(matrixFrom && release.matrixRunout ? { matrix: { text: release.matrixRunout, releaseId: matrixFrom } } : {}),
    prefill: {
      title: release.title, format: release.format, year: release.year, genre: release.genre,
      artistIds: release.artists.flatMap((a) => (a.match ? [a.match.id] : [])),
      labelId: release.label?.match?.id ?? null, catalogNumber: release.catalogNumber,
      release: { field: releaseField(source), id: releaseIdOf(release), from: linked ? 'MusicBrainz and Discogs' : SOURCE_NAMES[source] }, barcode: release.barcode, coverImageUrl: release.coverImageUrl,
      ...(linked ? { linked: { id: releaseIdOf(linked), from: [...picked].join(',') } } : {}),
      tracks: release.tracks,
      credit: release.title === release.artistCredit ? release.title : `${release.title} · ${release.artistCredit}`,
    },
  };
}

/**
 * Add a copy to a collection (#123), with an album already there or a new
 * one created with it. An album with no copy is a want, made from the want
 * list, so this page never makes an album on its own.
 */
export default async function AddCopyPage({ params, searchParams }: Props) {
  const [{ collectionId }, query, me] = await Promise.all([params, searchParams, requireActiveUser()]);
  const q = one(query.q)?.trim() ?? '';
  let collection: Collection;
  try {
    collection = await apiGet<Collection>(`/collection/${encodeURIComponent(collectionId)}`);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }
  const [locations, owners, stores, artists, labels, results, { prefill, matrix, problem }] = await Promise.all([
    apiGet<Location[]>('/location', { collectionId: collection.id }),
    apiGet<OwnerRow[]>('/owner'),
    apiGet<Source[]>('/source'),
    apiGet<Artist[]>('/artist'),
    apiGet<Label[]>('/label'),
    q ? searchAlbums(collection.id, q) : Promise.resolve([]),
    readPrefill(one(query.mbid), one(query.discogs), one(query.from) ?? ''),
  ]);
  const kind = collection.kind === 'digital' ? 'digital' : 'physical';
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={`/collection/${encodeURIComponent(collection.id)}`} className="text-sm text-primary underline">← {collection.name}</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Add a copy to {collection.name}</h1>
      </div>
      {problem && <p role="alert" className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn-text">{problem}</p>}
      {/* The album search without JS: its fields sit inside the form below, tied here by form="album-search". */}
      <form id="album-search" method="get" />
      <CopyForm
        hidden={{ collectionId: collection.id }}
        physical={showsPhysicalDetail(collection.kind)}
        locations={locationOptions(locations)}
        owners={ownerOptions(owners)}
        stores={storeOptions(stores)}
        defaultOwnerId={owners.find((o) => o.userId === me.id)?.id}
        action={addCopy}
        createLocation={createLocationInline.bind(null, collection.id, kind)}
        createOwner={createOwnerInline}
        createStore={createStoreInline}
        matrixSuggestion={matrix}
        submitLabel="Add copy"
        error={one(query.error)}
        messages={{ ...MESSAGES, ...trackErrorMessages(query.line) }}
      >
        <AlbumChoice
          collectionName={collection.name}
          mode={one(query.mode) === 'new' || prefill ? 'new' : 'existing'}
          query={q}
          results={results}
          artists={artists}
          labels={labels}
          createArtist={createArtist}
          createLabel={createLabelInline}
          searchAlbums={searchAlbums.bind(null, collection.id)}
          findMatches={findAlbumMatches.bind(null, collection.id)}
          prefill={prefill}
          lookupHref={`/collection/${encodeURIComponent(collection.id)}/lookup`}
        />
      </CopyForm>
    </section>
  );
}
