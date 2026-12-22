import Link from 'next/link';
import type { Album } from '@/lib/types';
import { card, metaLine } from './styles';

/** One row in the collection list. Mobile-first: a tap target, not a table row. */
export default function AlbumCard({ album }: { album: Album }) {
  const meta = [album.format, album.year, album.genre].filter(Boolean).join(' · ');
  return (
    <Link
      href={`/album/${album.id}`}
      className={`${card} block p-3 active:bg-surface-alt`}
    >
      <div className="font-semibold leading-snug text-text">{album.title}</div>
      {album.artists.length > 0 && (
        <div className="mt-0.5 text-sm text-text-secondary">{album.artists.map((a) => a.name).join(', ')}</div>
      )}
      {meta && <div className={`mt-1 ${metaLine}`}>{meta}</div>}
    </Link>
  );
}
