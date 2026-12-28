import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { artistIdField, discogsReleaseUrl, lookupRows, mergeRows, personId, releaseField, releaseIdOf, releasePath, SOURCE_NAMES, sourceOfRelease, type LookupRow, type MergedRow } from '@/lib/lookup';
import { lookupProblem, readLinked } from '@/lib/lookupSearch';
import { formatTracks } from '@/lib/tracks';
import type { AlbumDetail, LookupRelease, LookupSource } from '@/lib/types';
import { DiscogsCredit, DiscogsNotice } from '@/ui/DiscogsCredit';
import FormError from '@/ui/FormError';
import SourceChoice, { TrackLines } from '@/ui/SourceChoice';
import SubmitButton from '@/ui/SubmitButton';
import { applyLookup } from '../actions';

export const dynamic = 'force-dynamic';

const messages = (source: LookupSource, both: boolean) => ({
  'nothing': both ? 'Pick or tick at least one field to use.' : 'Tick at least one field to use.',
  'invalid': 'One of those values wasn’t accepted. Untick it and try again, or edit the album by hand.',
  'forbidden': 'You can’t change this album.',
  'not-found': 'That album no longer exists.',
  'credits-tracks': both
    ? 'Some of the personnel are on tracks your album wouldn’t have, so nothing was saved. Take Tracks and Personnel from the same place, or leave Personnel.'
    : 'Some of the personnel are on tracks your album doesn’t have: tick Tracks too, or untick Personnel.',
  'credits-skipped': `${both ? 'The source you picked' : SOURCE_NAMES[source]} didn’t send the personnel this time, so nothing was saved. Try again, or untick Personnel.`,
});

type Props = {
  params: Promise<{ albumId: string; releaseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function Value({ row, side }: { row: Pick<LookupRow, 'key' | 'current' | 'incoming'>; side: 'current' | 'incoming' }) {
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

/** What a release brings, for the action to read back: `in_` fields, or `dc_` for Discogs beside MusicBrainz (#169). */
function Incoming({ release, prefix }: { release: LookupRelease; prefix: 'in_' | 'dc_' }) {
  return (
    <>
      {(['title', 'format', 'genre', 'barcode', 'catalogNumber', 'coverImageUrl'] as const).map((name) => (
        <input key={name} type="hidden" name={`${prefix}${name}`} value={release[name] ?? ''} />
      ))}
      <input type="hidden" name={`${prefix}year`} value={release.year?.toString() ?? ''} />
      <input type="hidden" name={`${prefix}labelName`} value={release.label?.name ?? ''} />
      <input type="hidden" name={`${prefix}labelId`} value={release.label?.match?.id ?? ''} />
      <input type="hidden" name={`${prefix}tracks`} value={formatTracks(release.tracks.map((t) => ({ ...t, notes: null })))} />
      {release.artists.map((a, i) => (
        <span key={i} hidden>
          <input type="hidden" name={`${prefix}artistName`} value={a.name} />
          <input type="hidden" name={`${prefix}artistId`} value={a.match?.id ?? ''} />
          <input type="hidden" name={`${prefix}artistSourceId`} value={a[artistIdField(release.source)] ?? ''} />
        </span>
      ))}
    </>
  );
}

// What a tracks or personnel row shows under its one line.
function Detail({ row, release }: { row: { key: MergedRow['key'] }; release: LookupRelease }) {
  if (row.key === 'credits') return <PersonMatches release={release} />;
  return row.key === 'tracks' ? <TrackLines tracks={release.tracks} /> : null;
}

/**
 * Confirm a match (#16, Discogs since #169). Every field it has that differs
 * from the album's, side by side; blanks start ticked, anything already typed
 * doesn't. Only the ticked fields are written, and a label or artist is added
 * only when its own row is ticked. A plain POST form. When MusicBrainz links the
 * release on Discogs (#169) both are shown: one tick box where they agree or
 * only one has a value, and a radio starting on neither where they differ.
 */
export default async function ConfirmLookupPage({ params, searchParams }: Props) {
  const [{ albumId, releaseId }, { error }] = await Promise.all([params, searchParams]);
  let album: AlbumDetail;
  let release: LookupRelease | null = null;
  let problem: string | undefined;
  let linked: LookupRelease | undefined;
  let linkProblem: string | undefined;
  const source = sourceOfRelease(releaseId);
  try {
    album = await apiGet<AlbumDetail>(`/album/${encodeURIComponent(albumId)}`);
    release = await apiGet<LookupRelease>(releasePath(releaseId));
    ({ linked, problem: linkProblem } = await readLinked(release));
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

  const both = !!linked;
  const releases = { [source]: release, ...(linked ? { discogs: linked } : {}) } as Record<LookupSource, LookupRelease>;
  // One source reads as rows of one option each, sent as `apply` rather than `from_<field>`.
  const rows: MergedRow[] = linked
    ? mergeRows(album!, release, linked)
    : lookupRows(album!, release).map(({ key, name, current, incoming, ticked, note }) => ({ key, name, current, options: [{ source, incoming, ticked, note }] }));
  const discogs = release.source === 'discogs' ? release : linked;
  const from = both ? 'MusicBrainz and Discogs have' : `${SOURCE_NAMES[source]} has`;
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={back} className="text-sm text-primary underline">← Back to the search</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Use this release?</h1>
        <p className="text-sm text-text-muted">{release.title} · {release.artistCredit}</p>
        {linked?.discogsReleaseId && (
          <p className="mt-1 text-sm text-text-muted">
            MusicBrainz links it to <a href={discogsReleaseUrl(linked.discogsReleaseId)} className="text-primary underline">{linked.title} on Discogs</a>, so both are here. Where they differ, pick one.
          </p>
        )}
      </div>
      <FormError code={typeof error === 'string' ? error : undefined} messages={messages(source, both)} />
      {linkProblem && <p role="status" className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn-text">{linkProblem}</p>}

      {rows.length === 0 ? (
        <p className="text-sm text-text-muted">The album already has everything {from} for this release.</p>
      ) : (
        <form action={applyLookup} className="flex flex-col gap-3">
          <input type="hidden" name="albumId" value={album!.id} />
          <input type="hidden" name={releaseField(source)} value={releaseIdOf(release)} />
          <Incoming release={release} prefix="in_" />
          {linked && <input type="hidden" name="discogsReleaseId" value={releaseIdOf(linked)} />}
          {linked && <Incoming release={linked} prefix="dc_" />}

          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {rows.map((row) => {
              const only = row.options[0]!;
              if (row.options.length > 1) {
                return (
                  <li key={row.key} className="p-3">
                    <SourceChoice row={row} none={row.current ? `Keep ${row.current}` : 'Leave blank'}>
                      {row.key === 'tracks' || row.key === 'credits'
                        ? (option) => <div className="pl-6"><Detail row={row} release={releases[option.source]} /></div>
                        : undefined}
                    </SourceChoice>
                  </li>
                );
              }
              return (
                <li key={row.key} className="flex flex-col gap-2 p-3">
                  <label className="flex items-center gap-2 text-sm font-medium text-text">
                    <input type="checkbox" name={both ? `from_${row.key}` : 'apply'} value={both ? only.source : row.key} defaultChecked={only.ticked} />
                    {row.name}
                    {only.note && <span className="font-normal text-text-muted">· {only.note}</span>}
                  </label>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="flex flex-col gap-1">
                      <span className="text-xs text-text-muted">Now{row.sameAs ? `, same as ${SOURCE_NAMES[row.sameAs]}` : ''}</span>
                      <Value row={{ ...row, incoming: only.incoming }} side="current" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-xs text-text-muted">{row.agreed ? 'Both' : SOURCE_NAMES[only.source]}</span>
                      <Value row={{ ...row, incoming: only.incoming }} side="incoming" />
                    </div>
                  </div>
                  <Detail row={row} release={releases[only.source]} />
                </li>
              );
            })}
          </ul>
          {release.personnelSkipped && (
            <p className="text-xs text-text-muted">MusicBrainz didn’t send the personnel this time. Look it up again later to bring them in.</p>
          )}
          {!!discogs?.creditsLeftOut && (
            <p className="text-xs text-text-muted">
              {discogs.creditsLeftOut === 1 ? '1 credit names' : `${discogs.creditsLeftOut} credits name`} tracks Discogs doesn’t list here, so those tracks were left out.
            </p>
          )}
          <p className="text-xs text-text-muted">{both ? 'New artists replace the album’s artists.' : 'Ticked artists replace the album’s artists.'}</p>
          <SubmitButton pendingLabel="Saving…">{both ? 'Use these' : 'Use ticked fields'}</SubmitButton>
        </form>
      )}
      {discogs && <div className="flex flex-col gap-1"><DiscogsCredit releaseId={releaseIdOf(discogs)} /><DiscogsNotice /></div>}
    </section>
  );
}
