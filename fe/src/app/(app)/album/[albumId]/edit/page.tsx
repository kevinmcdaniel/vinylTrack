import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import type { AlbumDetail, Artist, Label } from '@/lib/types';
import AlbumForm from '@/ui/AlbumForm';
import { createArtist, createLabelInline, deleteAlbum, updateAlbum } from '../../actions';

export const dynamic = 'force-dynamic';

const MESSAGES = {
  'invalid': 'Check the details: a title, a year like 1972, and a label that still exists.',
  'in-use': 'This album still has copies or want items. Remove those first.',
  'not-found': 'That album no longer exists.',
};

// A track line's number (#167) is the only thing read back from the URL, and
// only as digits.
const trackMessages = (line: string | string[] | undefined) => {
  const n = typeof line === 'string' && /^\d{1,4}$/.test(line) ? line : null;
  return {
    'tracks-no-title': n ? `Track line ${n} has no title. Every line needs one; the position and length are optional.` : 'A track line has no title.',
    'tracks-too-many': 'An album can have at most 200 tracks.',
  };
};

type Props = {
  params: Promise<{ albumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Edit or delete an album (#102). Delete sits behind its own disclosure. */
export default async function EditAlbumPage({ params, searchParams }: Props) {
  const [{ albumId }, { error, line }] = await Promise.all([params, searchParams]);
  let album: AlbumDetail;
  let artists: Artist[];
  let labels: Label[];
  try {
    [album, artists, labels] = await Promise.all([
      apiGet<AlbumDetail>(`/album/${encodeURIComponent(albumId)}`),
      apiGet<Artist[]>('/artist'),
      apiGet<Label[]>('/label'),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={`/album/${encodeURIComponent(album.id)}`} className="text-sm text-primary underline">← {album.title}</Link>
        <div className="mt-2 flex items-baseline justify-between gap-3">
          <h1 className="font-display text-lg font-semibold">Edit album</h1>
          <Link href={`/album/${encodeURIComponent(album.id)}/lookup`} className="text-sm text-primary underline">Look up on MusicBrainz</Link>
        </div>
      </div>
      <AlbumForm
        album={album}
        tracks={album.tracks ?? []}
        collectionId={album.collectionId}
        artists={artists}
        labels={labels}
        action={updateAlbum}
        createArtist={createArtist}
        createLabel={createLabelInline}
        submitLabel="Save"
        error={typeof error === 'string' ? error : undefined}
        messages={{ ...MESSAGES, ...trackMessages(line) }}
      />
      <details className="rounded-xl border border-border bg-surface px-3 py-2">
        <summary className="cursor-pointer text-sm text-primary underline">Delete album</summary>
        <form action={deleteAlbum} className="mt-2 flex flex-col gap-2">
          <input type="hidden" name="id" value={album.id} />
          <input type="hidden" name="collectionId" value={album.collectionId} />
          <p className="text-sm text-text-muted">Its copies and want items have to go first.</p>
          <button type="submit" className="self-start rounded-md bg-danger-bg px-3 py-1 text-sm font-medium text-danger-text">
            Delete {album.title}
          </button>
        </form>
      </details>
    </section>
  );
}
