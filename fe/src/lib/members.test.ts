import { describe, it, expect } from 'vitest';
import { formatMembers, memberErrorMessages, parseMemberText, yearsText } from './members';
import type { GroupMember } from './types';

const member = (memberName: string, extra: Partial<GroupMember> = {}): GroupMember => ({
  artist: null, memberName, memberMusicbrainzId: null, beginYear: null, endYear: null, detail: null, source: 'manual', ...extra,
});
const morgan = { id: 'ar-lm', name: 'Lee Morgan' };
const parse = (text: string, { artists = [morgan] as { id: string; name: string; musicbrainzId?: string | null }[], existing = [] as GroupMember[] } = {}) =>
  parseMemberText(text, { groupId: 'ar-g', artists, existing });
const sent = (memberName: string, extra = {}) => ({
  memberId: null, memberName, memberMusicbrainzId: null, beginYear: null, endYear: null, detail: null, source: 'manual', ...extra,
});

describe('yearsText', () => {
  it.each([
    [1958, 1961, '1958–1961'], [1982, null, '1982–'], [null, 1961, '–1961'], [1958, 1958, '1958'], [null, null, ''],
  ])('%s, %s is %j', (begin, end, text) => {
    expect(yearsText(begin, end)).toBe(text);
  });
});

describe('formatMembers', () => {
  it('writes one line per stint, dropping empty parts at the end', () => {
    expect(formatMembers([
      member('Bobby Timmons', { beginYear: 1958, endYear: 1961, detail: 'piano' }),
      member('Wayne Shorter', { beginYear: 1959 }),
      member('Jymie Merritt', { detail: 'bass' }),
      member('Someone'),
    ])).toBe('Bobby Timmons | 1958–1961 | piano\nWayne Shorter | 1959–\nJymie Merritt | | bass\nSomeone');
  });

  it('uses our artist’s name when linked', () => {
    expect(formatMembers([member('Edward Lee Morgan', { artist: morgan })])).toBe('Lee Morgan');
  });
});

describe('parseMemberText', () => {
  it('reads years with a dash or a hyphen, open ends and a single year', () => {
    expect(parse('A | 1958–1961 | piano\n\nB | 1958 - 1961\nC | 1982-\nD | -1961\nE | 1958\nF | | bass\nG')).toEqual({ members: [
      sent('A', { beginYear: 1958, endYear: 1961, detail: 'piano' }),
      sent('B', { beginYear: 1958, endYear: 1961 }),
      sent('C', { beginYear: 1982 }),
      sent('D', { endYear: 1961 }),
      sent('E', { beginYear: 1958, endYear: 1958 }),
      sent('F', { detail: 'bass' }),
      sent('G'),
    ] });
  });

  it('links a name of ours ignoring case, and keeps any other as text', () => {
    expect(parse('lee morgan | 1958–1961\nJymie Merritt')).toEqual({ members: [
      sent('lee morgan', { memberId: 'ar-lm', beginYear: 1958, endYear: 1961 }), sent('Jymie Merritt'),
    ] });
  });

  it('never links the group to itself', () => {
    expect(parse('Santana', { artists: [{ id: 'ar-g', name: 'Santana' }] })).toEqual({ members: [sent('Santana')] });
  });

  it('refuses a name two of our artists share, unless the row was already one of them', () => {
    const artists = [morgan, { id: 'ar-2', name: 'Lee Morgan' }];
    expect(parse('A\nLee Morgan', { artists })).toEqual({ error: 'ambiguous', line: 2 });
    expect(parse('Lee Morgan | 1958–', { artists, existing: [member('Lee Morgan', { artist: morgan })] }))
      .toEqual({ members: [sent('Lee Morgan', { memberId: 'ar-lm', beginYear: 1958 })] });
  });

  it('keeps an untouched line’s source, printed name and ids', () => {
    const existing = [member('Edward Lee Morgan', { artist: morgan, memberMusicbrainzId: 'mb-lm', beginYear: 1958, endYear: 1961, source: 'musicbrainz' })];
    expect(parse(formatMembers(existing), { existing })).toEqual({ members: [
      sent('Edward Lee Morgan', { memberId: 'ar-lm', memberMusicbrainzId: 'mb-lm', beginYear: 1958, endYear: 1961, source: 'musicbrainz' }),
    ] });
  });

  it('keeps who a line is when only its years change, but calls it manual', () => {
    const existing = [member('Lee Morgan', { artist: morgan, memberMusicbrainzId: 'mb-lm', beginYear: 1958, source: 'musicbrainz' })];
    expect(parse('Lee Morgan | 1958–1961', { existing })).toEqual({ members: [
      sent('Lee Morgan', { memberId: 'ar-lm', memberMusicbrainzId: 'mb-lm', beginYear: 1958, endYear: 1961 }),
    ] });
  });

  // The BE refuses a row whose artist has another MusicBrainz id, so one that
  // got its id after the row was linked must not block every later save.
  it('drops a linked line’s MusicBrainz id when our artist now has another', () => {
    const existing = [member('Lee Morgan', { artist: morgan, memberMusicbrainzId: 'mb-old', source: 'musicbrainz' })];
    expect(parse('Lee Morgan', { existing, artists: [{ ...morgan, musicbrainzId: 'mb-new' }] }))
      .toMatchObject({ members: [{ memberId: 'ar-lm', memberMusicbrainzId: null }] });
    expect(parse('Lee Morgan', { existing, artists: [{ ...morgan, musicbrainzId: null }] }))
      .toMatchObject({ members: [{ memberId: 'ar-lm', memberMusicbrainzId: 'mb-old' }] });
  });

  // Same name, but MusicBrainz says someone else: an edit elsewhere in the
  // box must not quietly make them our artist.
  it('leaves an unlinked MusicBrainz member unlinked even when we have that name', () => {
    const existing = [member('Lee Morgan', { memberMusicbrainzId: 'mb-other', source: 'musicbrainz' })];
    expect(parse('Lee Morgan\nNew One', { existing })).toEqual({ members: [
      sent('Lee Morgan', { memberMusicbrainzId: 'mb-other', source: 'musicbrainz' }), sent('New One'),
    ] });
  });

  it('refuses an edited line when two different members here share its name', () => {
    const existing = [member('Bob', { memberMusicbrainzId: 'mb-1', beginYear: 1950 }), member('Bob', { memberMusicbrainzId: 'mb-2', beginYear: 1960 })];
    expect(parse('Bob | 1950–\nBob | 1960–', { existing })).toMatchObject({ members: [{ memberMusicbrainzId: 'mb-1' }, { memberMusicbrainzId: 'mb-2' }] });
    expect(parse('Bob | 1950–\nBob | 1961–', { existing })).toEqual({ error: 'ambiguous', line: 2 });
  });

  it.each([
    ['| 1958', 'no-name'], ['A | fifties', 'bad-years'], ['A | 1961–1958', 'bad-years'], ['A | 0', 'bad-years'], ['A | piano | 1958', 'bad-years'],
  ])('refuses %j as %s with its line', (text, error) => {
    expect(parse(`Fine\n${text}`)).toEqual({ error, line: 2 });
  });
});

describe('memberErrorMessages', () => {
  it('names the line only when it is digits', () => {
    expect(memberErrorMessages('3')['members-bad-years']).toContain('Member line 3');
    expect(memberErrorMessages('<b>')['members-bad-years']).toContain('A member line');
  });
});
