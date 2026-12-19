import { formatCredits } from '@/lib/credits';
import type { Credit, Track } from '@/lib/types';

const input = 'rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex flex-col gap-1 text-sm text-text';

/**
 * An album's credits as text (#168), one line per person + role + detail,
 * read by the server action, so it works before JS loads. Carries the text it
 * started with, so an untouched box sends nothing back.
 */
export default function CreditsField({ credits, tracks }: { credits: Credit[]; tracks: Track[] }) {
  const text = formatCredits(credits, tracks);
  const lines = text ? text.split('\n').length : 0;
  return (
    <label className={label}>
      <input type="hidden" name="creditsOriginal" value={text} />
      Credits
      <textarea name="credits" rows={Math.min(Math.max(lines + 1, 3), 16)} defaultValue={text}
        className={`${input} font-mono`} spellCheck={false} />
      <span className="text-xs text-text-muted">
        One per line: <code>Lee Morgan | performer | trumpet | A1, A2</code>. No tracks = the whole album.
        Roles: performer, producer, engineer, composer, lyricist, arranger, conductor, other.
        A name we don’t have yet needs a <code>+</code> in front: <code>+Curtis Fuller | performer</code>.
      </span>
    </label>
  );
}
