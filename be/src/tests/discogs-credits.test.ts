import { describe, it, expect } from 'vitest';
import { discogsCreditsOf, discogsRoles, matchDiscogsPeople, tracksNamed, type DiscogsCreditArtist } from '../service/discogsCredits.js';
import { toDiscogsFields, type DiscogsTrack } from '../service/discogs.js';

// Who played on it, from Discogs (#169). The shapes are ones real releases
// use: several roles in one line, bracketed wording, a `tracks` text of ranges.

const who = (id: number, name: string, role: string, tracks = '', anv = ''): DiscogsCreditArtist => ({ id, name, role, tracks, anv });
const track = (position: string, ...extraartists: DiscogsCreditArtist[]): DiscogsTrack => ({ position, type_: 'track', title: `t${position}`, extraartists });
const lp = (...artists: DiscogsCreditArtist[]) => ({
  id: 1, title: 'x', extraartists: artists, tracklist: ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'B4'].map((p) => track(p)),
});

describe('discogsRoles', () => {
  it.each([
    ['Tenor Saxophone', [['performer', 'tenor saxophone']]],
    ['Bass [Fender]', [['performer', 'bass (Fender)']]],
    ['Tenor Saxophone [Tenor Sax]', [['performer', 'tenor saxophone']]],
    ['Keyboards, Synthesizer, Vocals', [['performer', 'keyboards'], ['performer', 'synthesizer'], ['performer', 'vocals']]],
    ['Tenor Saxophone, Written-By', [['performer', 'tenor saxophone'], ['composer', 'writer']]],
    ['Caller', [['performer', 'caller']]],
    ['Producer, Written-By', [['producer', null], ['composer', 'writer']]],
    ['Co-producer', [['producer', 'co-producer']]],
    ['Executive-Producer', [['producer', 'executive producer']]],
    ['Producer [Original Sessions]', [['producer', 'original sessions']]],
    ['Recorded By', [['engineer', 'recording']]],
    ['Mixed By', [['engineer', 'mix']]],
    ['Mastered By', [['engineer', 'mastering']]],
    ['Lacquer Cut By', [['engineer', 'lacquer cut']]],
    ['Engineer, Engineer [Assistant]', [['engineer', null], ['engineer', 'assistant']]],
    ['Composed By', [['composer', null]]],
    ['Music By, Lyrics By', [['composer', null], ['lyricist', null]]],
    ['Arranged By [Chart]', [['arranger', 'chart']]],
    ['Conductor', [['conductor', null]]],
    // Said on its own it is all we know; beside an instrument it adds nothing.
    ['Performer', [['performer', null]]],
    ['Piano, Soloist', [['performer', 'piano']]],
    ['Tenor Saxophone, Leader', [['performer', 'tenor saxophone']]],
    // Not about the music, or nothing we have a role for.
    ['Liner Notes [President, Abc Records]', []],
    ['Photography By [Cover], Design', []],
    ['Technician [Disc And Tape Transfers, Sound Restoration], Mastered By', [['engineer', 'mastering']]],
    ['Film Producer', []],
    ['Art Direction, A&R, Sleeve', []],
    ['', []],
  ])('reads %j', (text, expected) => {
    expect(discogsRoles(text).map((r) => [r.role, r.detail])).toEqual(expected);
  });
});

describe('tracksNamed', () => {
  const sides = [['A1'], ['A2'], ['A3'], ['B1.1'], ['B1.2'], ['B2'], ['B3']];
  it.each([
    ['A2', [1], false],
    ['A1, A3, B3', [0, 2, 6], false],
    ['A2 to B2', [1, 2, 3, 4, 5], false],
    ['A1 to A3 B2, B3', [0, 1, 2, 5, 6], false], // a comma left out
    ['a1  to a2', [0, 1], false],
    ['B1', [3, 4], false], // the suite, all its parts
    ['A', [0, 1, 2], false], // the side
    ['A1, C4', [0], true],
    ['C1 to C3', [], true],
    ['B3 to A1', [], true],
  ])('reads %j', (text, at, missed) => {
    expect(tracksNamed(text, sides)).toEqual({ at, missed });
  });

  it('reads a set numbered by disc', () => {
    const set = [['1.1'], ['1.2'], ['1.10'], ['2.1'], ['2.2']];
    expect(tracksNamed('1.1 to 1.10, 2.2', set).at).toEqual([0, 1, 2, 4]);
    expect(tracksNamed('1', set).at).toEqual([0, 1, 2]);
    expect(tracksNamed('1.1', set).at).toEqual([0]);
  });
});

describe('discogsCreditsOf', () => {
  it('puts a credit on its tracks, or the album when it names none', () => {
    const { people, credits, leftOut } = discogsCreditsOf(lp(
      who(1, 'Bobby Timmons', 'Piano'),
      who(2, 'Benny Golson', 'Written-By', 'A2 to B1', 'B. Golson'),
    ));
    expect(people).toEqual([{ discogsId: '1', name: 'Bobby Timmons', kind: 'unknown' }, { discogsId: '2', name: 'Benny Golson', kind: 'unknown' }]);
    expect(credits).toEqual([
      { discogsId: '1', role: 'performer', detail: 'piano', creditedAs: null, track: null },
      ...[1, 2, 3].map((t) => ({ discogsId: '2', role: 'composer', detail: 'writer', creditedAs: 'B. Golson', track: t })),
    ]);
    expect(leftOut).toBe(0);
  });

  it('takes a track’s own credits, and a suite’s for each part', () => {
    const { credits } = discogsCreditsOf({
      id: 1, title: 'x',
      tracklist: [
        { position: '', type_: 'heading', title: 'Side A' },
        track('A1', who(1, 'Bobby Timmons', 'Written-By')),
        { position: '', type_: 'index', title: 'Suite', extraartists: [who(2, 'Benny Golson', 'Written-By')], sub_tracks: [track('B1.1'), track('B1.2', who(3, 'Lee Morgan', 'Trumpet'))] },
      ],
    });
    expect(credits.map((c) => [c.discogsId, c.track])).toEqual([['1', 0], ['2', 1], ['2', 2], ['3', 2]]);
  });

  it('says so, and never spreads it to the album, when a credit names tracks that aren’t there', () => {
    const { credits, people, leftOut } = discogsCreditsOf(lp(who(1, 'X', 'Bass', 'D1 to D3'), who(2, 'Y', 'Drums', 'A1, E9')));
    expect(credits.map((c) => [c.discogsId, c.track])).toEqual([['2', 0]]);
    expect(people.map((p) => p.discogsId)).toEqual(['2']);
    expect(leftOut).toBe(2);
  });

  it('counts one person once, whatever the name printed, and drops repeats', () => {
    const { people, credits } = discogsCreditsOf(lp(
      who(1, 'Timothy B. Schmit', 'Backing Vocals', 'A2, B2, B4'), who(1, 'Timothy B. Schmit', 'Backing Vocals', 'A2, B4', 'Tim Schmit'),
      who(2, 'Paul Chambers (3)', 'Bass'), who(2, 'Paul Chambers (3)', 'Bass', 'A1'),
    ));
    expect(people.map((p) => p.name)).toEqual(['Timothy B. Schmit', 'Paul Chambers']);
    expect(credits.map((c) => [c.discogsId, c.track])).toEqual([['1', 1], ['1', 4], ['1', 6], ['2', null]]);
  });

  it('leaves out people with no artist page, and Discogs’ stand-ins for nobody', () => {
    expect(discogsCreditsOf(lp(who(0, 'Someone', 'Bass'), who(355, 'Unknown Artist', 'Drums'), who(9, 'Cover Person', 'Design'))))
      .toEqual({ people: [], credits: [], leftOut: 0 });
  });
});

describe('matchDiscogsPeople', () => {
  const people = [{ discogsId: '1', name: 'Lee Morgan', kind: 'unknown' as const }, { discogsId: '2', name: 'Bill Evans', kind: 'unknown' as const }];
  const ours = (over: object) => ({ id: 'a', name: 'lee morgan', kind: 'person', discogsId: null, ...over });
  const first = (artists: object[]) => matchDiscogsPeople(people, artists as never)[0]!.match;

  it('goes by Discogs id first, then offers a name', () => {
    expect(first([ours({ id: 'n' }), ours({ id: 'i', name: 'Lee M.', discogsId: '1' })])).toEqual({ id: 'i', name: 'Lee M.', kind: 'person', by: 'discogs' });
    expect(first([ours({})])).toEqual({ id: 'a', name: 'lee morgan', kind: 'person', by: 'name' });
    // One already known from MusicBrainz can still be the same person.
    expect(first([ours({ musicbrainzId: 'mb' })])).toMatchObject({ id: 'a', by: 'name' });
    expect(first([ours({ discogsId: '77' })])).toBeNull();
  });

  it('offers a name two different people share to neither', () => {
    const two = [people[1]!, { ...people[1]!, discogsId: '3' }];
    expect(matchDiscogsPeople(two, [ours({ name: 'Bill Evans' })] as never).map((p) => p.match)).toEqual([null, null]);
  });
});

describe('toDiscogsFields', () => {
  it('carries them, and each album artist’s id', () => {
    const fields = toDiscogsFields({ ...lp(who(1, 'Lee Morgan', 'Trumpet')), artists: [{ id: 262128, name: 'Art Blakey' }] }, [], []);
    expect(fields.artists[0]).toMatchObject({ name: 'Art Blakey', discogsId: '262128' });
    expect(fields.people).toEqual([{ discogsId: '1', name: 'Lee Morgan', kind: 'unknown', match: null }]);
    expect(fields.credits).toHaveLength(1);
    expect(fields.creditsLeftOut).toBe(0);
  });
});
