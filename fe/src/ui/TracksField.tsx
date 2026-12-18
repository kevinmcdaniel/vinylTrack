import { formatTracks, type TrackText } from '@/lib/tracks';

const input = 'rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex flex-col gap-1 text-sm text-text';

/**
 * The track list as text (#167), one track per line, read by the server
 * action, so it works before JS loads. Saving replaces the whole list.
 */
export default function TracksField({ tracks, keepUnchanged = false }: {
  tracks: TrackText[];
  /**
   * Album edit: also carry the text the box started with, so the action can
   * leave the tracks alone when it comes back unchanged. The text rounds
   * lengths to the second and can't hold every title, so sending it back
   * would quietly rewrite tracks nobody touched.
   */
  keepUnchanged?: boolean;
}) {
  return (
    <label className={label}>
      {keepUnchanged && <input type="hidden" name="tracksOriginal" value={formatTracks(tracks)} />}
      Tracks
      <textarea name="tracks" rows={Math.min(Math.max(tracks.length + 1, 4), 16)} defaultValue={formatTracks(tracks)}
        className={`${input} font-mono`} spellCheck={false} />
      <span className="text-xs text-text-muted">
        One per line: <code>A1 Moanin’ 9:35</code>. A <code>Disc 2</code> line starts the next disc; notes go after <code>|</code>.
      </span>
    </label>
  );
}
