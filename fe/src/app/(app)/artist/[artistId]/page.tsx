import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/credits';
import EmptyState from '@/ui/EmptyState';
import type { ArtistDetail, CollectionRef } from '@/lib/types';

export const dynamic = 'force-dynamic';

type Role = ArtistDetail['appearances'][number]['roles'][number];

/** `trumpet`, `Composer (A2)`, `Engineer — mixing (B1, B2)`: a performer is named by the instrument. */
const roleText = ({ role, detail, tracks }: Role) => {
  const what = role === 'performer' && detail ? detail : [ROLE_LABELS[role], detail].filter(Boolean).join(' — ');
  return tracks.length ? `${what} (${tracks.join(', ')})` : what;
};

const AlbumCard = ({ album, children }: {
  album: { id: string; title: string; format: string | null; year: number | null; collection: CollectionRef };
  children?: React.ReactNode;
}) => {
  const meta = [album.format, album.year].filter(Boolean).join(' · ');
  return (
    <li>
      <Link
        href={`/album/${album.id}`}
        className="block rounded-lg border border-black/10 p-3 active:bg-black/5 dark:border-white/15 dark:active:bg-white/5"
      >
        <div className="font-medium leading-snug">{album.title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          {/* An artist spans collections, so say which one this is in (#7). */}
          <span className="rounded bg-black/5 px-1.5 py-0.5 dark:bg-white/10">{album.collection.name}</span>
          {meta && <span className="uppercase tracking-wide opacity-55">{meta}</span>}
        </div>
        {children}
      </Link>
    </li>
  );
};

const Heading = ({ children }: { children: React.ReactNode }) => (
  <h2 className="text-xs font-semibold uppercase tracking-wide opacity-55">{children}</h2>
);

/**
 * An artist (#168): what they led (albums credited to them), what they're
 * credited on and as what, and the groups they're in (#170). Every list is
 * already limited to the caller's collections.
 */
export default async function ArtistPage({ params }: { params: Promise<{ artistId: string }> }) {
  const { artistId } = await params;

  let artist: ArtistDetail;
  try {
    artist = await apiGet<ArtistDetail>(`/artist/${artistId}`);
  } catch (error) {
    if (error instanceof ApiError && error.notFound) notFound();
    throw error;
  }
  const appearances = artist.appearances ?? [];
  const memberOf = artist.memberOf ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold leading-tight">{artist.name}</h1>
        {artist.notes && <p className="mt-2 text-sm opacity-80">{artist.notes}</p>}
      </div>

      {artist.albums.length === 0 && appearances.length === 0 && (
        <EmptyState>Nothing by {artist.name} in the collections you can see.</EmptyState>
      )}

      {artist.albums.length > 0 && (
        <section className="flex flex-col gap-2">
          <Heading>Leader</Heading>
          <ul className="flex flex-col gap-2">
            {artist.albums.map((album) => <AlbumCard key={album.id} album={album} />)}
          </ul>
        </section>
      )}

      {appearances.length > 0 && (
        <section className="flex flex-col gap-2">
          <Heading>Appears on</Heading>
          <ul className="flex flex-col gap-2">
            {appearances.map(({ album, roles }) => (
              <AlbumCard key={album.id} album={album}>
                <div className="mt-1 text-sm text-text-muted">{roles.map(roleText).join(' · ')}</div>
              </AlbumCard>
            ))}
          </ul>
        </section>
      )}

      {memberOf.length > 0 && (
        <section className="flex flex-col gap-2">
          <Heading>Member of</Heading>
          <ul className="flex flex-col gap-1 text-sm">
            {memberOf.map((group) => (
              <li key={group.id}><Link href={`/artist/${group.id}`} className="underline">{group.name}</Link></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
