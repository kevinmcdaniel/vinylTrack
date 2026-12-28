import { describe, it, expect } from 'vitest';
import { formatLength, formatTracks, parseTracks, sideGroups } from './tracks';

// Track lists as text (#167): one track per line, `A1 Moanin' 9:35`, so the
// album edit form works before JS loads. Lenient on purpose: a refused save
// comes back with the form empty, so only a line with no title is refused.

describe('parseTracks', () => {
  it('reads position, title and length; the side is the position’s letters', () => {
    expect(parseTracks("A1 Moanin' 9:35\nA2 Are You Real? 4:50\nB1 The Drum Thunder Suite 7:35")).toEqual({ tracks: [
      { disc: 1, side: 'A', position: 'A1', title: "Moanin'", lengthMs: 575000, notes: null },
      { disc: 1, side: 'A', position: 'A2', title: 'Are You Real?', lengthMs: 290000, notes: null },
      { disc: 1, side: 'B', position: 'B1', title: 'The Drum Thunder Suite', lengthMs: 455000, notes: null },
    ] });
  });

  it('takes a CD’s plain numbers, with or without a dot, and no side', () => {
    expect(parseTracks('1. So What 9:22\n2 Freddie Freeloader').tracks).toEqual([
      { disc: 1, side: null, position: '1', title: 'So What', lengthMs: 562000, notes: null },
      { disc: 1, side: null, position: '2', title: 'Freddie Freeloader', lengthMs: null, notes: null },
    ]);
  });

  it('takes a title alone, and h:mm:ss or (m:ss) lengths', () => {
    expect(parseTracks('Side-long Jam 1:02:03\nHidden Track (0:45)').tracks).toMatchObject([
      { position: null, title: 'Side-long Jam', lengthMs: 3723000 },
      { position: null, title: 'Hidden Track', lengthMs: 45000 },
    ]);
  });

  it('drops a dash between title and length', () => {
    expect(parseTracks('A1 Moanin’ – 9:35').tracks?.[0]).toMatchObject({ title: 'Moanin’', lengthMs: 575000 });
  });

  it('keeps notes after " | "', () => {
    expect(parseTracks('B1 The Drum Thunder Suite 7:35 | three parts').tracks?.[0])
      .toMatchObject({ title: 'The Drum Thunder Suite', lengthMs: 455000, notes: 'three parts' });
  });

  it('starts a new disc at a "Disc 2" line and skips blank lines', () => {
    expect(parseTracks('A1 One\n\n  \nDisc 2\nC1 Three\ndisc 3\n1 Four').tracks?.map((t) => [t.disc, t.position]))
      .toEqual([[1, 'A1'], [2, 'C1'], [3, '1']]);
  });

  it('is an empty list for empty text', () => {
    expect(parseTracks('  \n ')).toEqual({ tracks: [] });
  });

  it('refuses a line with no title, naming it', () => {
    expect(parseTracks('A1 Moanin\nA2 4:50\nA3 Along Came Betty')).toEqual({ error: 'no-title', line: 2 });
    expect(parseTracks('A1 Moanin\nB2')).toEqual({ error: 'no-title', line: 2 });
  });

  it('refuses more than 200 tracks', () => {
    const text = Array.from({ length: 201 }, (_, i) => `${i + 1} t`).join('\n');
    expect(parseTracks(text)).toEqual({ error: 'too-many', line: 201 });
  });
});

describe('formatLength', () => {
  it.each([[575000, '9:35'], [45000, '0:45'], [3723000, '1:02:03'], [575499, '9:35'], [575500, '9:36'], [null, '']])('%s → %s', (ms, text) => {
    expect(formatLength(ms)).toBe(text);
  });
});

describe('formatTracks', () => {
  const t = (disc: number, position: string | null, title: string, lengthMs: number | null = null, notes: string | null = null) =>
    ({ disc, side: null, position, title, lengthMs, notes });

  it('writes one line per track, and reads back the same', () => {
    const text = formatTracks([t(1, 'A1', "Moanin'", 575000), t(1, 'B1', 'Suite', 455000, 'three parts'), t(1, null, 'Untitled')]);
    expect(text).toBe("A1 Moanin' 9:35\nB1 Suite 7:35 | three parts\nUntitled");
    expect(parseTracks(text).tracks).toMatchObject([{ position: 'A1' }, { notes: 'three parts' }, { title: 'Untitled' }]);
  });

  it('writes Disc lines only when there is more than one disc', () => {
    expect(formatTracks([t(1, 'A1', 'One'), t(2, 'C1', 'Two')])).toBe('Disc 1\nA1 One\nDisc 2\nC1 Two');
  });

  it('is empty for no tracks', () => {
    expect(formatTracks([])).toBe('');
  });
});

describe('sideGroups', () => {
  const t = (disc: number, side: string | null, title: string) => ({ id: title, disc, side, position: null, title, lengthMs: null, notes: null });

  it('groups by side, named "Side A"', () => {
    expect(sideGroups([t(1, 'A', 'a'), t(1, 'A', 'b'), t(1, 'B', 'c')]).map((g) => [g.name, g.tracks.length]))
      .toEqual([['Side A', 2], ['Side B', 1]]);
  });

  it('groups a sideless album by disc only when there is more than one', () => {
    expect(sideGroups([t(1, null, 'a'), t(1, null, 'b')]).map((g) => [g.name, g.tracks.length])).toEqual([[null, 2]]);
    expect(sideGroups([t(1, null, 'a'), t(2, null, 'b')]).map((g) => g.name)).toEqual(['Disc 1', 'Disc 2']);
  });
});

// A single has a side and no number (#169): `A`, `B`. Written with a dot, so
// reading it back can't mistake "A Love Supreme" for a position.
describe('letter-only positions', () => {
  it('writes A. and reads it back', () => {
    const text = formatTracks([{ disc: 1, position: 'A', title: 'Never Gonna Give You Up', lengthMs: 212000 }, { disc: 1, position: 'B', title: 'A Love Supreme', lengthMs: null }]);
    expect(text).toBe('A. Never Gonna Give You Up 3:32\nB. A Love Supreme');
    expect(parseTracks(text).tracks).toMatchObject([
      { side: 'A', position: 'A', title: 'Never Gonna Give You Up', lengthMs: 212000 },
      { side: 'B', position: 'B', title: 'A Love Supreme' },
    ]);
  });

  it('leaves a title that starts with a letter alone', () => {
    expect(parseTracks('A Love Supreme\nJ. Geils Blues').tracks).toMatchObject([
      { position: null, title: 'A Love Supreme' }, { position: null, title: 'J. Geils Blues' },
    ]);
  });
});
