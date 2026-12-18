import { formatTracks } from '@/lib/tracks';
import type { Album, Artist, Label, Track } from '@/lib/types';
import ArtistPicker from './ArtistPicker';
import LabelPicker, { type CreateLabel } from './LabelPicker';
import FormError from './FormError';

type Action = (formData: FormData) => Promise<void>;
type CreateArtist = (name: string) => Promise<{ artist: { id: string; name: string } } | { error: string }>;

const input = 'rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex flex-col gap-1 text-sm text-text';
const primaryButton = 'rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-text';
const FORMATS = ['LP', '45', '78', 'CD', 'cassette', 'mp3', 'flac'];

/**
 * New or edit album (#102): one form for both. Blank optional fields clear on
 * edit (the action sends null). Format is free text with suggestions, since
 * the schema leaves it open (LP | 45 | 78 | CD | mp3 | …).
 */
export default function AlbumForm({ album, tracks, collectionId, artists, labels, action, createArtist, createLabel, submitLabel, error, messages }: {
  album?: Album;
  /** The album's track list (#167): with it, the form edits the whole list as text. */
  tracks?: Track[];
  collectionId: string;
  artists: Pick<Artist, 'id' | 'name'>[];
  labels: Label[];
  action: Action;
  createArtist: CreateArtist;
  createLabel: CreateLabel;
  submitLabel: string;
  error?: string;
  messages: Partial<Record<string, string>>;
}) {
  return (
    <form action={action} className="flex flex-col gap-4">
      <FormError code={error} messages={messages} />
      <input type="hidden" name="collectionId" value={collectionId} />
      {album && <input type="hidden" name="id" value={album.id} />}
      <label className={label}>
        Title
        <input name="title" required defaultValue={album?.title} className={input} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Format
          <input name="format" list="album-formats" defaultValue={album?.format ?? ''} className={input} />
          <datalist id="album-formats">{FORMATS.map((f) => <option key={f} value={f} />)}</datalist>
        </label>
        <label className={label}>
          Year
          <input name="year" type="number" inputMode="numeric" min={1877} max={2100} defaultValue={album?.year ?? ''} className={input} />
        </label>
      </div>
      <label className={label}>
        Genre
        <input name="genre" defaultValue={album?.genre ?? ''} className={input} />
      </label>
      <ArtistPicker artists={artists} selected={album?.artists.map((a) => a.id) ?? []} createArtist={createArtist} />
      <LabelPicker labels={labels} defaultLabelId={album?.labelId} defaultCatalogNumber={album?.catalogNumber} create={createLabel} />
      <label className={label}>
        Notes
        <textarea name="notes" rows={2} defaultValue={album?.notes ?? ''} className={input} />
      </label>
      {tracks && <TracksField tracks={tracks} />}
      <button type="submit" className={`${primaryButton} self-start`}>{submitLabel}</button>
    </form>
  );
}

/**
 * The track list as text (#167), one track per line, read by the server
 * action, so it works before JS loads. Saving replaces the whole list.
 */
export function TracksField({ tracks }: { tracks: Pick<Track, 'disc' | 'position' | 'title' | 'lengthMs' | 'notes'>[] }) {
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
