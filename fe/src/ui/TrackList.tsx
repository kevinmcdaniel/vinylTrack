import { trackWriters } from '@/lib/credits';
import { formatLength, sideGroups } from '@/lib/tracks';
import type { Credit, Track } from '@/lib/types';
import ArtistName from './ArtistName';

/**
 * An album's track list (#167): grouped by side, or by disc when there are
 * no sides, each row `A1 · title (writers) · 9:35`. Renders nothing for no tracks.
 */
export default function TrackList({ tracks, credits = [] }: { tracks: Track[]; credits?: Credit[] }) {
  if (tracks.length === 0) return null;
  // Each track's composers and lyricists, inline after its title (#168).
  const writers = trackWriters(credits);
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold uppercase tracking-wide opacity-55">
        {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}
      </h2>
      {sideGroups(tracks).map((group, i) => (
        <div key={`${group.name}-${i}`} className="flex flex-col gap-1">
          {group.name && <h3 className="text-xs font-medium text-text-muted">{group.name}</h3>}
          <ol className="flex flex-col rounded-xl border border-border bg-surface">
            {group.tracks.map((t) => (
              <li key={t.id} className="flex items-baseline gap-3 border-b border-border px-3 py-1.5 text-sm last:border-b-0">
                <span className="w-8 shrink-0 font-mono text-xs text-text-muted">{t.position ?? ''}</span><span className="min-w-0 flex-1 text-text">{t.title}{writers.has(t.id) && (
                  <span className="text-text-muted"> ({writers.get(t.id)!.map((a, i) => <span key={a.id}>{i > 0 && ', '}<ArtistName artist={a} /></span>)})</span>
                )}{t.notes && <span className="text-text-muted"> · {t.notes}</span>}</span><span className="shrink-0 font-mono text-xs text-text-muted">{formatLength(t.lengthMs)}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}
