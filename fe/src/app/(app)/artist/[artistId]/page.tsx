import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { ROLE_LABELS } from '@/lib/credits';
import { yearsText } from '@/lib/members';
import ArtistName from '@/ui/ArtistName';
import EmptyState from '@/ui/EmptyState';
import LinkPending from '@/ui/LinkPending';
import { card, eyebrow, metaLine } from '@/ui/styles';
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
        className={`${card} block p-3 active:bg-surface-alt`}
      >
        <div className="font-semibold leading-snug text-text">{album.title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          {/* An artist spans collections, so say which one this is in (#7). */}
          <span className="rounded bg-primary-bg px-1.5 py-0.5 text-primary">{album.collection.name}</span>
          {meta && <span className={metaLine}>{meta}</span>}
        </div>
        {children}
      </Link>
    </li>
  );
};

const Heading = ({ children }: { children: React.ReactNode }) => (
  <h2 className={eyebrow}>{children}</h2>
);

/** One stint in a group (#170), the same from either side: who, then `1958–1961 · trumpet`. */
const Stint = ({ artist, name, beginYear, endYear, detail }: {
  artist: { id: string; name: string } | null; name?: string; beginYear: number | null; endYear: number | null; detail: string | null;
}) => {
  const meta = [yearsText(beginYear, endYear), detail].filter(Boolean).join(' · ');
  return (
    <li>
      {artist ? <ArtistName artist={artist} /> : name}
      {meta && <span className="text-text-muted"> {meta}</span>}
    </li>
  );
};

/**
 * An artist (#168): what they led (albums credited to them), what they're
 * credited on and as what, who is in it if it's a group, and the groups they're
 * in (#170). The albums are already limited to the caller's collections.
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
  const members = artist.members ?? [];
  const memberOf = artist.memberOf ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="min-w-0 font-display text-2xl font-bold leading-tight">{artist.name}</h1>
          <Link href={`/artist/${encodeURIComponent(artist.id)}/edit`} className="text-sm text-primary underline">Edit</Link>
        </div>
        {artist.notes && <p className="mt-2 text-sm text-text-secondary">{artist.notes}</p>}
        {/* The album lookup adds a band without a kind, so only a person is ruled out (#170). */}
        {artist.musicbrainzId && artist.kind !== 'person' && (
          <Link href={`/artist/${encodeURIComponent(artist.id)}/lookup`} className="mt-2 inline-block text-sm text-primary underline">
            Look up members on MusicBrainz<LinkPending />
          </Link>
        )}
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

      {members.length > 0 && (
        <section className="flex flex-col gap-2">
          <Heading>Members</Heading>
          <ul className="flex flex-col gap-1 text-sm">
            {members.map((m, i) => <Stint key={i} {...m} name={m.memberName} />)}
          </ul>
        </section>
      )}

      {memberOf.length > 0 && (
        <section className="flex flex-col gap-2">
          <Heading>Member of</Heading>
          <ul className="flex flex-col gap-1 text-sm">
            {memberOf.map((m, i) => <Stint key={i} {...m} />)}
          </ul>
        </section>
      )}
    </div>
  );
}
