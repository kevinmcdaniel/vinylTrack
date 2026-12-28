import Link from 'next/link';
import { DiscogsCredit } from './DiscogsCredit';
import LinkPending from './LinkPending';

/** What Discogs lists as etched on a release, or why there's nothing to show. */
export type MatrixSuggestion = { text: string; releaseId: string } | { problem: string };

/**
 * What's etched in this copy's run-out (#169). Discogs' list is only offered:
 * it often covers several pressings, so each line is saved only when someone
 * ticks that theirs has it, never filled in for them.
 */
export default function MatrixRunoutField({ value, suggestion, askHref }: {
  value?: string | null;
  suggestion?: MatrixSuggestion;
  /** Reloads the page with Discogs' list; asking is a call out, so never on its own. */
  askHref?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm text-text">
        Matrix / runout
        <textarea name="matrixRunout" rows={2} defaultValue={value ?? ''}
          className="rounded-md border border-border bg-surface px-2 py-1 font-mono text-sm text-text" />
      </label>
      <p className="text-xs text-text-muted">What’s etched or stamped between the last groove and the label, one line per side.</p>
      {suggestion && 'problem' in suggestion && <p className="text-sm text-text-muted">{suggestion.problem}</p>}
      {suggestion && 'text' in suggestion && (
        <div className="flex flex-col gap-2 rounded-lg bg-surface-2 p-2 text-sm text-text">
          <p>Discogs lists these, sometimes for several pressings. Tick the ones on your copy:</p>
          {[...new Set(suggestion.text.split('\n'))].map((line) => (
            <label key={line} className="flex items-start gap-2">
              <input type="checkbox" name="matrixLine" value={line} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words font-mono text-xs">{line}</span>
            </label>
          ))}
          <DiscogsCredit releaseId={suggestion.releaseId} />
        </div>
      )}
      {!suggestion && askHref && (
        <p className="text-sm text-text-muted">
          <Link href={askHref} className="text-primary underline">See what Discogs lists<LinkPending /></Link>. Do it first: the form starts over.
        </p>
      )}
    </div>
  );
}
