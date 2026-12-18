import { describe, it, expect } from 'vitest';
import { creditErrorMessages, formatCredits, parseCreditText, personnel, trackWriters, type Personnel } from './credits';
import type { Credit, Track } from './types';

const track = (id: string, position: string | null, title = id): Track =>
  ({ id, disc: 1, side: position?.[0] ?? null, position, title, lengthMs: null, notes: null });
const tracks = [track('a1', 'A1'), track('a2', 'A2'), track('b1', 'B1'), track('b2', 'B2')];
let n = 0;
const credit = (name: string, role: Credit['role'], detail: string | null, trackId: string | null, creditedAs: string | null = null): Credit =>
  ({ id: `c${n++}`, trackId, role, detail, creditedAs, source: 'musicbrainz', artist: { id: name, name } });
const onEvery = (name: string, detail: string, ids = tracks.map((t) => t.id)) =>
  ids.map((id) => credit(name, 'performer', detail, id));

describe('personnel', () => {
  it('shows performers on every track once, in the order credited', () => {
    const p = personnel([...onEvery('Lee Morgan', 'trumpet'), ...onEvery('Art Blakey', 'drums')], tracks);
    expect(p.lineup).toEqual([
      { artist: { id: 'Lee Morgan', name: 'Lee Morgan' }, creditedAs: null, details: ['trumpet'] },
      { artist: { id: 'Art Blakey', name: 'Art Blakey' }, creditedAs: null, details: ['drums'] },
    ]);
    expect(p.tracks).toEqual([]);
  });

  it('joins one person’s instruments and keeps an album-wide performer in the line-up', () => {
    const p = personnel([...onEvery('Art Blakey', 'drums'), ...onEvery('Art Blakey', 'percussion'), credit('Benny Golson', 'performer', 'tenor saxophone', null)], tracks);
    expect(p.lineup.map((l) => [l.artist.name, l.details])).toEqual([
      ['Art Blakey', ['drums', 'percussion']],
      ['Benny Golson', ['tenor saxophone']],
    ]);
  });

  it('names what a track adds, and who sits it out', () => {
    const p = personnel([
      ...onEvery('Lee Morgan', 'trumpet'),
      ...onEvery('Bobby Timmons', 'piano', ['a1', 'a2', 'b1']),
      credit('Curtis Fuller', 'performer', 'trombone', 'b2'),
    ], tracks);
    expect(p.lineup.map((l) => l.artist.name)).toEqual(['Lee Morgan', 'Bobby Timmons']);
    expect(p.tracks).toEqual<Personnel['tracks']>([{
      label: 'B2',
      adds: [{ artist: { id: 'Curtis Fuller', name: 'Curtis Fuller' }, creditedAs: null, details: ['trombone'] }],
      without: [{ id: 'Bobby Timmons', name: 'Bobby Timmons' }],
    }]);
  });

  it('a track with no positions is named by its title', () => {
    const plain = [track('x', null, 'Intro'), track('y', null, 'Outro'), track('z', null, 'Coda')];
    const p = personnel([...onEvery('Lee Morgan', 'trumpet', ['x', 'y', 'z']), credit('Guest', 'performer', 'voice', 'z')], plain);
    expect(p.tracks.map((t) => t.label)).toEqual(['Coda']);
  });

  it('with no tracks, every performer is the line-up', () => {
    const p = personnel([credit('Lee Morgan', 'performer', 'trumpet', null)], []);
    expect(p.lineup).toHaveLength(1);
  });

  it('lists the other roles after, with tracks only when not every track', () => {
    const p = personnel([
      credit('Alfred Lion', 'producer', null, null),
      ...tracks.map((t) => credit('Rudy Van Gelder', 'engineer', 'recording', t.id)),
      credit('Benny Golson', 'arranger', null, 'a2'),
      credit('Benny Golson', 'arranger', null, 'b1'),
      ...tracks.map((t) => credit('Bobby Timmons', 'composer', null, t.id)),
      credit('Harold Arlen', 'composer', null, null),
    ], tracks);
    expect(p.others).toEqual([
      { role: 'producer', artist: { id: 'Alfred Lion', name: 'Alfred Lion' }, creditedAs: null, detail: null, tracks: [] },
      { role: 'engineer', artist: { id: 'Rudy Van Gelder', name: 'Rudy Van Gelder' }, creditedAs: null, detail: 'recording', tracks: [] },
      { role: 'arranger', artist: { id: 'Benny Golson', name: 'Benny Golson' }, creditedAs: null, detail: null, tracks: ['A2', 'B1'] },
      { role: 'composer', artist: { id: 'Harold Arlen', name: 'Harold Arlen' }, creditedAs: null, detail: null, tracks: [] },
    ]);
  });

  it('keeps the printed name', () => {
    const p = personnel([credit('Art Blakey', 'performer', 'drums', null, 'Art Blakey & Co')], tracks);
    expect(p.lineup[0]!.creditedAs).toBe('Art Blakey & Co');
  });

  it('is empty for no credits', () => {
    expect(personnel([], tracks)).toEqual({ lineup: [], tracks: [], others: [] });
  });
});

describe('trackWriters', () => {
  it('maps each track to its composers then lyricists, each name once', () => {
    const w = trackWriters([
      credit('Johnny Mercer', 'lyricist', null, 'b2'),
      credit('Harold Arlen', 'composer', null, 'b2'),
      credit('Bobby Timmons', 'composer', null, 'a1'),
      credit('Bobby Timmons', 'composer', null, 'a1'),
      credit('Alfred Lion', 'producer', null, 'a1'),
      credit('Album Wide', 'composer', null, null),
    ]);
    expect(w.get('b2')).toEqual([{ id: 'Harold Arlen', name: 'Harold Arlen' }, { id: 'Johnny Mercer', name: 'Johnny Mercer' }]);
    expect(w.get('a1')).toEqual([{ id: 'Bobby Timmons', name: 'Bobby Timmons' }]);
    expect(w.size).toBe(2);
  });
});

describe('formatCredits', () => {
  it('writes a line per person, role and detail, tracks by position', () => {
    const text = formatCredits([
      ...onEvery('Lee Morgan', 'trumpet', ['a1', 'a2']),
      credit('Alfred Lion', 'producer', null, null),
      credit('Bobby Timmons', 'composer', null, 'a1'),
    ], tracks);
    expect(text).toBe('Lee Morgan | performer | trumpet | A1, A2\nAlfred Lion | producer\nBobby Timmons | composer | | A1');
  });

  it('names a track with no position by its place, and keeps an album-wide line apart', () => {
    const plain = [track('x', null, 'Intro'), track('y', null, 'Outro')];
    expect(formatCredits([credit('Lee Morgan', 'performer', null, 'y'), credit('Lee Morgan', 'performer', null, null)], plain))
      .toBe('Lee Morgan | performer | | #2\nLee Morgan | performer');
  });

  it('is empty for none', () => {
    expect(formatCredits([], tracks)).toBe('');
  });
});

describe('parseCreditText', () => {
  const artists = [{ id: 'm', name: 'Lee Morgan' }, { id: 'l', name: 'Alfred Lion' }];
  const refs = tracks.map(({ position, title }, i) => ({ position, title: i === 1 ? 'Are You Real?' : title }));
  const parse = (text: string, extra: Partial<Parameters<typeof parseCreditText>[1]> = {}) =>
    parseCreditText(text, { artists, tracks: refs, existing: [], ...extra });

  it('reads one credit per track named, none for the whole album', () => {
    expect(parse('lee morgan | Performer | trumpet | a1, B2\n\n  Alfred Lion|producer  ')).toEqual({ credits: [
      { artistId: 'm', role: 'performer', detail: 'trumpet', creditedAs: null, source: 'manual', track: 0 },
      { artistId: 'm', role: 'performer', detail: 'trumpet', creditedAs: null, source: 'manual', track: 3 },
      { artistId: 'l', role: 'producer', detail: null, creditedAs: null, source: 'manual', track: null },
    ] });
  });

  it('takes #N and a track title too', () => {
    const got = parse('Lee Morgan | performer | | #3, are you real?');
    expect('credits' in got && got.credits.map((c) => c.track)).toEqual([2, 1]);
  });

  it('keeps an existing credit’s printed name and source', () => {
    const existing = [{ ...credit('Lee Morgan', 'performer', 'trumpet', 'a1', 'L. Morgan'), artist: { id: 'm', name: 'Lee Morgan' } }];
    const got = parse('Lee Morgan | performer | trumpet | A1\nLee Morgan | performer | flugelhorn', { existing });
    expect('credits' in got && got.credits.map((c) => [c.creditedAs, c.source])).toEqual([['L. Morgan', 'musicbrainz'], [null, 'manual']]);
  });

  it('picks the one already credited when two artists share a name, else refuses', () => {
    const twins = [...artists, { id: 'm2', name: 'Lee Morgan' }];
    const existing = [{ ...credit('x', 'performer', null, null), artist: { id: 'm2', name: 'Lee Morgan' } }];
    const got = parse('Lee Morgan | performer', { artists: twins, existing });
    expect('credits' in got && got.credits[0]).toMatchObject({ artistId: 'm2' });
    expect(parse('Lee Morgan | performer', { artists: twins })).toEqual({ error: 'ambiguous-artist', line: 1 });
  });

  it('a + before a name we lack asks for a new artist; one we have is just that artist', () => {
    expect(parse('+Curtis Fuller | performer | trombone | B2\n+lee morgan | performer')).toEqual({ credits: [
      { newArtist: 'Curtis Fuller', role: 'performer', detail: 'trombone', creditedAs: null, source: 'manual', track: 3 },
      { artistId: 'm', role: 'performer', detail: null, creditedAs: null, source: 'manual', track: null },
    ] });
  });

  it.each([
    ['nobody by that name', 'Alfred Lion | producer\nCurtis Fuller | performer', 'unknown-artist', 2],
    ['no name', ' | producer', 'no-artist', 1],
    ['a bare +', '+ | producer', 'no-artist', 1],
    ['no role', 'Alfred Lion', 'bad-role', 1],
    ['an unknown role', 'Alfred Lion | singer', 'bad-role', 1],
    ['a track the album lacks', 'Alfred Lion | producer | | C9', 'unknown-track', 1],
  ])('refuses %s, naming the line', (_case, text, error, line) => {
    expect(parse(text)).toEqual({ error, line });
  });

  it('round-trips what formatCredits wrote', () => {
    const credits = [...onEvery('Lee Morgan', 'trumpet', ['a1', 'b2']), credit('Alfred Lion', 'producer', null, null)]
      .map((c) => ({ ...c, artist: c.artist.name === 'Lee Morgan' ? artists[0]! : artists[1]!, source: 'manual' as const }));
    const got = parse(formatCredits(credits, tracks));
    expect('credits' in got && got.credits.map((c) => ['artistId' in c && c.artistId, c.track])).toEqual([['m', 0], ['m', 3], ['l', null]]);
  });
});

describe('creditErrorMessages', () => {
  it('names the line, reading it only as digits', () => {
    expect(creditErrorMessages('4')['credits-unknown-artist']).toMatch(/Credit line 4 .*Put \+ before the name/);
    expect(creditErrorMessages('<b>')['credits-unknown-artist']).not.toContain('<b>');
  });
});
