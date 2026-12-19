import { personnel, ROLE_LABELS, type PersonnelLine } from '@/lib/credits';
import type { Credit, Track } from '@/lib/types';
import ArtistName from './ArtistName';

const Line = ({ line }: { line: PersonnelLine }) => (
  <>
    <ArtistName artist={line.artist} creditedAs={line.creditedAs} />
    {line.details.length > 0 && ` — ${line.details.join(', ')}`}
  </>
);

/**
 * Who played on an album, and who else worked on it (#168): the line-up
 * once, then only the tracks that differ from it, then the other roles. A
 * track's writers sit on its row in TrackList instead. Renders nothing when
 * there's nothing to show.
 */
export default function Personnel({ credits, tracks }: { credits: Credit[]; tracks: Track[] }) {
  const { lineup, tracks: differs, others } = personnel(credits, tracks);
  if (!lineup.length && !differs.length && !others.length) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold uppercase tracking-wide opacity-55">Personnel</h2>
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-3 py-2 text-sm">
        {lineup.length > 0 && (
          <ul className="flex flex-col gap-0.5">
            {lineup.map((line) => <li key={line.artist.id}><Line line={line} /></li>)}
          </ul>
        )}
        {differs.length > 0 && (
          <ul className="flex flex-col gap-0.5 text-text-muted">
            {differs.map((t, i) => (
              <li key={`${t.label}-${i}`}>
                <span className="font-mono text-xs">{t.label}:</span>{' '}
                {t.adds.map((line, j) => (
                  <span key={line.artist.id}>{j > 0 && '; '}+ <Line line={line} /></span>
                ))}
                {t.without.length > 0 && (
                  <span>
                    {t.adds.length > 0 && '; '}without{' '}
                    {t.without.map((artist, j) => <span key={artist.id}>{j > 0 && ', '}<ArtistName artist={artist} /></span>)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {others.length > 0 && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {others.map((o, i) => (
              <div key={i} className="contents">
                <dt className="text-text-muted">{ROLE_LABELS[o.role]}</dt>
                <dd>
                  <ArtistName artist={o.artist} creditedAs={o.creditedAs} />
                  {o.detail && ` — ${o.detail}`}
                  {o.tracks.length > 0 && <span className="text-text-muted"> ({o.tracks.join(', ')})</span>}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}
