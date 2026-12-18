import { formatTracks, type TrackText } from '@/lib/tracks';

const input = 'rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex flex-col gap-1 text-sm text-text';

/**
 * The track list as text (#167), one track per line, read by the server
 * action, so it works before JS loads. Saving replaces the whole list.
 */
export default function TracksField({ tracks }: { tracks: TrackText[] }) {
  return (
    <label className={label}>
      Tracks
      <textarea name="tracks" rows={Math.min(Math.max(tracks.length + 1, 4), 16)} defaultValue={formatTracks(tracks)}
        className={`${input} font-mono`} spellCheck={false} />
      <span className="text-xs text-text-muted">
        One per line: <code>A1 Moanin’ 9:35</code>. A <code>Disc 2</code> line starts the next disc; notes go after <code>|</code>.
      </span>
    </label>
  );
}
