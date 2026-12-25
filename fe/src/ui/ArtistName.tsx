import Link from 'next/link';

/** A credited name linking its artist page (#168), with the printed name when it differs. */
export default function ArtistName({ artist, creditedAs = null }: { artist: { id: string; name: string }; creditedAs?: string | null }) {
  return (
    <>
      <Link href={`/artist/${encodeURIComponent(artist.id)}`} className="text-primary underline">{artist.name}</Link>
      {creditedAs && creditedAs !== artist.name && <span className="text-text-muted"> (as {creditedAs})</span>}
    </>
  );
}
