import type { GroupMember } from './types';

/** `1958–1961`, `1982–` (still in, or nobody says), `–1961`, `1958`, or nothing. */
export const yearsText = (begin: number | null, end: number | null): string => {
  if (begin === null && end === null) return '';
  return begin === end ? String(begin) : `${begin ?? ''}–${end ?? ''}`;
};

const nameOf = (m: GroupMember) => m.artist?.name ?? m.memberName;

/**
 * A group's members as artist edit's text box holds them (#170): one line per
 * stint, `Bobby Timmons | 1958–1961 | piano`. Ids, the printed name and the
 * source aren't in the text; parseMemberText keeps them.
 */
export const formatMembers = (members: GroupMember[]): string =>
  members.map((m) => {
    const years = yearsText(m.beginYear, m.endYear);
    if (m.detail) return `${nameOf(m)} |${years ? ` ${years} ` : ' '}| ${m.detail}`;
    return years ? `${nameOf(m)} | ${years}` : nameOf(m);
  }).join('\n');

/** What an artist write sends for one stint (#170). */
export type MemberPayload = Omit<GroupMember, 'artist'> & { memberId: string | null };
export type MemberTextError = 'no-name' | 'bad-years' | 'ambiguous';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const yearOf = (text: string) => (text ? Number(text) : null);

const parseYears = (text: string): { beginYear: number | null; endYear: number | null } | null => {
  if (!text) return { beginYear: null, endYear: null };
  const match = /^(\d{1,4})?\s*([–-])?\s*(\d{1,4})?$/.exec(text);
  if (!match) return null;
  const [, begin = '', dash, end = ''] = match;
  // One year alone is both; without a dash there is never a second.
  if (!dash && end) return null;
  const beginYear = yearOf(begin);
  const endYear = dash ? yearOf(end) : beginYear;
  if ((beginYear === null && endYear === null) || beginYear === 0 || endYear === 0) return null;
  if (beginYear !== null && endYear !== null && endYear < beginYear) return null;
  return { beginYear, endYear };
};

/**
 * Artist edit's members text back into a write (#170). A name already in the
 * list stays who it was, linked or not; a new one links our artist with that
 * name ignoring case, or stays plain text: nobody is made an artist here. Two
 * people it could be refuse the line. An untouched line keeps its source.
 */
export const parseMemberText = (
  text: string,
  { groupId, artists, existing }: { groupId: string; artists: { id: string; name: string; musicbrainzId?: string | null }[]; existing: GroupMember[] },
): { members: MemberPayload[] } | { error: MemberTextError; line: number } => {
  const members: MemberPayload[] = [];
  const untouched = new Set(existing);
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = i + 1;
    if (!raw.trim()) continue;
    const [name = '', yearText = '', detailText = ''] = raw.split('|').map((p) => p.trim());
    if (!name) return { error: 'no-name', line };
    const years = parseYears(yearText);
    if (!years) return { error: 'bad-years', line };
    const detail = detailText || null;

    const named = existing.filter((m) => same(nameOf(m), name));
    const exact = named.find((m) => untouched.has(m) && m.beginYear === years.beginYear && m.endYear === years.endYear && m.detail === detail);
    if (exact) untouched.delete(exact);
    const people = new Set(named.map((m) => `${m.artist?.id ?? ''}|${m.memberMusicbrainzId ?? ''}`));
    if (!exact && people.size > 1) return { error: 'ambiguous', line };
    const kept = exact ?? named[0];
    // A plain-text row with nothing to say who it is can still become our artist.
    if (kept && (kept.artist || kept.memberMusicbrainzId)) {
      // The link is what the page shows, so it wins over an id our artist
      // has since had replaced; the BE refuses a row whose two ids disagree.
      const theirs = artists.find((a) => a.id === kept.artist?.id)?.musicbrainzId;
      members.push({
        memberId: kept.artist?.id ?? null, memberName: kept.memberName,
        memberMusicbrainzId: theirs && theirs !== kept.memberMusicbrainzId ? null : kept.memberMusicbrainzId,
        ...years, detail, source: exact?.source ?? 'manual',
      });
      continue;
    }
    const ours = artists.filter((a) => a.id !== groupId && same(a.name, name));
    if (ours.length > 1) return { error: 'ambiguous', line };
    members.push({ memberId: ours[0]?.id ?? null, memberName: name, memberMusicbrainzId: null, ...years, detail, source: exact?.source ?? 'manual' });
  }
  return { members };
};

/** Artist edit's refusals for the members box, the line read back only as digits. */
export const memberErrorMessages = (line: unknown): Record<string, string> => {
  const at = typeof line === 'string' && /^\d{1,4}$/.test(line) ? `Member line ${line}` : 'A member line';
  return {
    'members-no-name': `${at} has no name.`,
    'members-bad-years': `${at} needs years like 1958–1961, 1982– or 1958, or nothing between the bars.`,
    'members-ambiguous': `${at} could be more than one person with that name. Rename one of the artists so they differ.`,
    'members-person': 'A person can’t have members. Clear the box, or set the kind to group.',
  };
};
