import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { artistIdField, lookupRows, personId, releaseField, releaseIdOf, releasePath, SOURCE_NAMES, sourceOfRelease, type LookupRow } from '@/lib/lookup';
import { lookupProblem } from '@/lib/lookupSearch';
import { formatLength, formatTracks } from '@/lib/tracks';
import type { AlbumDetail, LookupRelease, LookupSource } from '@/lib/types';
import { DiscogsCredit, DiscogsNotice } from '@/ui/DiscogsCredit';
import FormError from '@/ui/FormError';
import { applyLookup } from '../actions';

export const dynamic = 'force-dynamic';

const primaryButton = 'rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-text';

const messages = (source: LookupSource) => ({
  'nothing': 'Tick at least one field to use.',
  'invalid': 'One of those values wasn’t accepted. Untick it and try again, or edit the album by hand.',
  'forbidden': 'You can’t change this album.',
  'not-found': 'That album no longer exists.',
  'credits-tracks': 'Some of the personnel are on tracks your album doesn’t have: tick Tracks too, or untick Personnel.',
  'credits-skipped': `${SOURCE_NAMES[source]} didn’t send the personnel this time, so nothing was saved. Try again, or untick Personnel.`,
});

type Props = {
  params: Promise<{ albumId: string; releaseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function Value({ row, side }: { row: LookupRow; side: 'current' | 'incoming' }) {
  const value = row[side];
  if (!value) return <span className="text-text-muted">—</span>;
  if (row.key === 'coverImageUrl') {
    // From the Cover Art Archive (#16); next/image is off app-wide (#129).
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={value} alt={side === 'current' ? 'Current cover' : 'Cover from MusicBrainz'} width={96} height={96}
      className="h-24 w-24 rounded-md bg-surface-2 object-cover" />;
  }
  return <span className="break-words">{value}</span>;
}

/**
 * A credited person whose name matches one of ours that has no id at that
 * source yet (#168) is offered, ticked, never assumed: unticked, they come in as
 * a new artist. A match by id needs no box.
 */
function PersonMatches({ release }: { release: LookupRelease }) {
  const byName = release.people.filter((p) => p.match?.by === 'name');
  if (!byName.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {byName.map((p) => (
        <li key={personId(p)}>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="samePerson" value={personId(p)} defaultChecked />
            <span>{p.name} is our {p.match!.name}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/**
 * Confirm a match (#16, Discogs since #169). Every field it has that differs
 * from the album's, side by side; blanks start ticked, anything already typed
 * doesn't. Only the ticked fields are written, and a label or artist is added
 * only when its own row is ticked. A plain POST form.
 */
export default async function ConfirmLookupPage({ params, searchParams }: Props) {
  const [{ albumId, releaseId }, { error }] = await Promise.all([params, searchParams]);
  let album: AlbumDetail;
  let release: LookupRelease | null = null;
  let problem: string | undefined;
  const source = sourceOfRelease(releaseId);
  try {
    album = await apiGet<AlbumDetail>(`/album/${encodeURIComponent(albumId)}`);
    release = await apiGet<LookupRelease>(releasePath(releaseId));
  } catch (e) {
    if (e instanceof ApiError && (e.notFound || e.status === 406)) notFound();
    if (!(e instanceof ApiError && e.status === 503)) throw e;
    problem = lookupProblem(source, e);
  }
  const back = `/album/${encodeURIComponent(album!.id)}/lookup${source === 'discogs' ? '?source=discogs' : ''}`;

  if (problem || !release) {
    return (
      <section className="flex flex-col gap-4">
        <Link href={back} className="text-sm text-primary underline">← Back to the search</Link>
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger-text">
          {problem}
        </p>
      </section>
    );
  }

  const rows = lookupRows(album!, release);
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={back} className="text-sm text-primary underline">← Back to the search</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Use this release?</h1>
        <p className="text-sm text-text-muted">{release.title} · {release.artistCredit}</p>
      </div>
      <FormError code={typeof error === 'string' ? error : undefined} messages={messages(source)} />

      {rows.length === 0 ? (
        <p className="text-sm text-text-muted">The album already has everything {SOURCE_NAMES[source]} has for this release.</p>
      ) : (
        <form action={applyLookup} className="flex flex-col gap-3">
          <input type="hidden" name="albumId" value={album!.id} />
          <input type="hidden" name={releaseField(source)} value={releaseIdOf(release)} />
          {(['title', 'format', 'genre', 'barcode', 'catalogNumber', 'coverImageUrl'] as const).map((name) => (
            <input key={name} type="hidden" name={`in_${name}`} value={release[name] ?? ''} />
          ))}
          <input type="hidden" name="in_year" value={release.year?.toString() ?? ''} />
          <input type="hidden" name="in_labelName" value={release.label?.name ?? ''} />
          <input type="hidden" name="in_labelId" value={release.label?.match?.id ?? ''} />
          <input type="hidden" name="in_tracks" value={formatTracks(release.tracks.map((t) => ({ ...t, notes: null })))} />
          {release.artists.map((a, i) => (
            <span key={i} hidden>
              <input type="hidden" name="in_artistName" value={a.name} />
              <input type="hidden" name="in_artistId" value={a.match?.id ?? ''} />
              <input type="hidden" name="in_artistSourceId" value={a[artistIdField(source)] ?? ''} />
            </span>
          ))}

          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {rows.map((row) => (
              <li key={row.key} className="flex flex-col gap-2 p-3">
                <label className="flex items-center gap-2 text-sm font-medium text-text">
                  <input type="checkbox" name="apply" value={row.key} defaultChecked={row.ticked} />
                  {row.name}
                  {row.note && <span className="font-normal text-text-muted">· {row.note}</span>}
                </label>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="flex flex-col gap-1"><span className="text-xs text-text-muted">Now</span><Value row={row} side="current" /></div>
                  <div className="flex flex-col gap-1"><span className="text-xs text-text-muted">{SOURCE_NAMES[source]}</span><Value row={row} side="incoming" /></div>
                </div>
                {row.key === 'credits' && <PersonMatches release={release} />}
                {row.key === 'tracks' && (
                  <ol className="flex flex-col font-mono text-xs text-text-muted">
                    {release.tracks.map((t, i) => (
                      <li key={i}>{[t.position, t.title, formatLength(t.lengthMs)].filter(Boolean).join(' ')}</li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
          {release.personnelSkipped && (
            <p className="text-xs text-text-muted">MusicBrainz didn’t send the personnel this time. Look it up again later to bring them in.</p>
          )}
          {!!release.creditsLeftOut && (
            <p className="text-xs text-text-muted">
              {release.creditsLeftOut === 1 ? '1 credit names' : `${release.creditsLeftOut} credits name`} tracks Discogs doesn’t list here, so those tracks were left out.
            </p>
          )}
          <p className="text-xs text-text-muted">Ticked artists replace the album’s artists.</p>
          <button type="submit" className={`${primaryButton} self-start`}>Use ticked fields</button>
        </form>
      )}
      {release.source === 'discogs' && <div className="flex flex-col gap-1"><DiscogsCredit releaseId={release.discogsReleaseId} /><DiscogsNotice /></div>}
    </section>
  );
}
