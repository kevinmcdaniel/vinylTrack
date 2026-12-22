import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { formatMembers, yearsText } from '@/lib/members';
import type { ArtistDetail, LookupGroup } from '@/lib/types';
import ArtistName from '@/ui/ArtistName';
import FormError from '@/ui/FormError';
import { importMembers } from './actions';

export const dynamic = 'force-dynamic';

const MESSAGES = {
  busy: 'MusicBrainz is busy right now, so nothing was saved. Try again in a moment.',
  nothing: 'MusicBrainz sent no members this time, so nothing was changed.',
  invalid: 'The members couldn’t be saved, so nothing was changed. You can add them by hand on the Edit page.',
  forbidden: 'You can’t change this artist.',
  'not-found': 'MusicBrainz no longer has this artist, so nothing was changed.',
};

type Props = {
  params: Promise<{ artistId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
type Member = LookupGroup['members'][number];

/** Ours by id, maybe ours by name (asked once per person), or a name only. */
function Who({ member: { musicbrainzId, name, match }, ask }: { member: Member; ask: boolean }) {
  if (match?.by === 'musicbrainz') return <span className="text-text-muted">is our <ArtistName artist={match} /></span>;
  if (!match) return <span className="text-text-muted">name only</span>;
  if (!ask) return <span className="text-text-muted">as above</span>;
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" name="samePerson" value={musicbrainzId} defaultChecked aria-label={`${name} is our ${match.name}`} />
      <span>is our {match.name}</span>
    </label>
  );
}

/**
 * Confirm a group's members from MusicBrainz (#170): who they are and when,
 * and which are artists of ours. Using them replaces the whole list and adds no
 * artists. A plain POST form.
 */
export default async function MemberLookupPage({ params, searchParams }: Props) {
  const [{ artistId }, { error }] = await Promise.all([params, searchParams]);
  let artist: ArtistDetail;
  try {
    artist = await apiGet<ArtistDetail>(`/artist/${encodeURIComponent(artistId)}`);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }
  if (!artist.musicbrainzId || artist.kind === 'person') notFound();

  let found: LookupGroup | null = null;
  let busy = false;
  try {
    found = await apiGet<LookupGroup>(`/lookup/musicbrainz/artist/${encodeURIComponent(artist.musicbrainzId)}`);
  } catch (e) {
    if (!(e instanceof ApiError && (e.notFound || e.status === 503))) throw e;
    busy = e.status === 503;
  }

  const now = formatMembers(artist.members ?? []);
  const members = found?.members ?? [];
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={`/artist/${encodeURIComponent(artist.id)}`} className="text-sm text-primary underline">← {artist.name}</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Use these members?</h1>
        {found && <p className="text-sm text-text-muted">{found.name} on MusicBrainz</p>}
      </div>

      {busy ? (
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger-text">
          MusicBrainz is busy right now. Try again in a moment.
        </p>
      ) : (
        <FormError code={typeof error === 'string' ? error : undefined} messages={MESSAGES} />
      )}

      {!busy && members.length === 0 && (
        <p className="text-sm text-text-muted">
          {found ? 'MusicBrainz lists no members for this artist.' : 'MusicBrainz no longer has this artist.'} You can add members by hand on
          the Edit page.
        </p>
      )}

      {members.length > 0 && (
        <form action={importMembers} className="flex flex-col gap-3">
          <input type="hidden" name="id" value={artist.id} />
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface text-sm">
            {members.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-3">
                <span>
                  {m.name}
                  <span className="text-text-muted"> {[yearsText(m.beginYear, m.endYear), m.detail].filter(Boolean).join(' · ')}</span>
                </span>
                <Who member={m} ask={members.findIndex((o) => o.musicbrainzId === m.musicbrainzId) === i} />
              </li>
            ))}
          </ul>
          <p className="text-xs text-text-muted">
            Untick anyone who only shares a name with our artist. A name only is listed without a page of their own, and links by itself
            if we add that artist from MusicBrainz later.
          </p>
          {now && (
            <div className="flex flex-col gap-1 text-sm">
              <p className="font-medium text-text">Listed now, and replaced by the list above</p>
              <pre className="whitespace-pre-wrap font-mono text-xs text-text-muted">{now}</pre>
            </div>
          )}
          <button type="submit" className="self-start rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-text">Use these members</button>
        </form>
      )}
    </section>
  );
}
