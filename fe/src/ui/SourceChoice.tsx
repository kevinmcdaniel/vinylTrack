import { SOURCE_NAMES, type LookupOption, type MergedRow } from '@/lib/lookup';
import { formatLength } from '@/lib/tracks';
import type { LookupRelease } from '@/lib/types';

/** A release's tracks, one a line, under the row that counts them. */
export function TrackLines({ tracks }: { tracks: LookupRelease['tracks'] }) {
  return (
    <ol className="flex flex-col font-mono text-xs text-text-muted">
      {tracks.map((t, i) => <li key={i}>{[t.position, t.title, formatLength(t.lengthMs)].filter(Boolean).join(' ')}</li>)}
    </ol>
  );
}

/**
 * Which source's value to use for a field MusicBrainz and Discogs disagree on
 * (#169): real radios named `from_<field>`, so it works before JS loads.
 * `none` is the answer that uses neither; without it the first source starts picked.
 */
export default function SourceChoice({ row, none, children }: {
  row: MergedRow;
  none?: string;
  /** More under one option, e.g. its track list. */
  children?: (option: LookupOption) => React.ReactNode;
}) {
  const radio = (value: string, checked: boolean) => <input type="radio" name={`from_${row.key}`} value={value} defaultChecked={checked} />;
  return (
    <fieldset className="flex flex-col gap-2 text-sm text-text">
      <legend className="mb-1 font-medium">{row.name}</legend>
      {none && <label className="flex items-baseline gap-2">{radio('', true)}<span className="min-w-0 break-words">{none}</span></label>}
      {row.options.map((option, i) => (
        <div key={option.source} className="flex flex-col gap-1">
          <label className="flex items-baseline gap-2">
            {radio(option.source, !none && i === 0)}
            <span className="min-w-0 break-words">
              {option.incoming}
              <span className="text-text-muted"> · {SOURCE_NAMES[option.source]}{option.note ? ` · ${option.note}` : ''}</span>
            </span>
          </label>
          {children?.(option)}
        </div>
      ))}
    </fieldset>
  );
}
