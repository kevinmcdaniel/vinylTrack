import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { formatMembers, memberErrorMessages } from '@/lib/members';
import type { ArtistDetail } from '@/lib/types';
import FormError from '@/ui/FormError';
import { updateArtist } from '../../actions';

export const dynamic = 'force-dynamic';

const input = 'rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
const label = 'flex flex-col gap-1 text-sm text-text';

const MESSAGES = {
  name: 'An artist needs a name.',
  invalid: 'Something here couldn’t be saved. Check the fields and try again.',
};

type Props = {
  params: Promise<{ artistId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Edit an artist (#170): name, sort name, kind, notes, and who is in it as
 * text, one line per stint. The box carries the text it started with, so an
 * untouched one sends nothing back. A person has no members, so no box.
 */
export default async function EditArtistPage({ params, searchParams }: Props) {
  const [{ artistId }, { error, line }] = await Promise.all([params, searchParams]);
  let artist: ArtistDetail;
  try {
    artist = await apiGet<ArtistDetail>(`/artist/${encodeURIComponent(artistId)}`);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }
  const members = formatMembers(artist.members ?? []);
  const lines = members ? members.split('\n').length : 0;
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={`/artist/${encodeURIComponent(artist.id)}`} className="text-sm text-primary underline">← {artist.name}</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Edit artist</h1>
      </div>
      <FormError code={typeof error === 'string' ? error : undefined} messages={{ ...MESSAGES, ...memberErrorMessages(line) }} />
      <form action={updateArtist} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={artist.id} />
        <label className={label}>
          Name
          <input name="name" required defaultValue={artist.name} className={input} />
        </label>
        <label className={label}>
          Sort name
          <input name="sortName" defaultValue={artist.sortName ?? ''} placeholder="Morgan, Lee" className={input} />
        </label>
        <label className={label}>
          Kind
          <select name="kind" defaultValue={artist.kind ?? 'unknown'} className={input}>
            <option value="unknown">Not set</option>
            <option value="person">Person</option>
            <option value="group">Group</option>
          </select>
        </label>
        <label className={label}>
          Notes
          <textarea name="notes" rows={3} defaultValue={artist.notes ?? ''} className={input} />
        </label>
        {artist.kind === 'person' ? (
          <p className="text-xs text-text-muted">A person has no members. If this is a band, set the kind to Group and save, then edit it again to add them.</p>
        ) : (
          <label className={label}>
            <input type="hidden" name="membersOriginal" value={members} />
            Members
            <textarea name="members" rows={Math.min(Math.max(lines + 1, 3), 20)} defaultValue={members}
              className={`${input} font-mono`} spellCheck={false} />
            <span className="text-xs text-text-muted">
              One per line: <code>Bobby Timmons | 1958–1961 | piano</code>. Years and instrument are optional; <code>1982–</code> means
              from 1982 on. Someone who left and came back gets two lines. A name we already have as an artist links to their page.
            </span>
          </label>
        )}
        <button type="submit" className="self-start rounded-md bg-primary px-3 py-1 text-sm font-medium text-primary-text">Save</button>
      </form>
    </section>
  );
}
