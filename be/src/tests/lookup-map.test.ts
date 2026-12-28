import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { albumFormat, creditsOf, discogsLinkOf, toCandidate, toReleaseFields, tracksOf, type MbRelease } from '../service/lookup.js';

// Mapping MusicBrainz releases to our shapes (#16), against real responses for
// Moanin' (Blue Note BLP 4003), trimmed: the search returns the 1958 LP and
// two 2009 SACD reissues.

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/musicbrainz/${name}`, import.meta.url), 'utf8'));
const search = fixture('search-blp-4003.json') as { releases: MbRelease[] };
const release = fixture('release-moanin-1958.json') as MbRelease;
const LP = '68cf83c9-3f68-4af2-9edd-37f22d5da600';

describe('albumFormat', () => {
  it.each([
    [['12" Vinyl'], 'LP'],
    [['Vinyl'], 'LP'],
    [['7" Vinyl'], '45'],
    [['Shellac', '10" Shellac'], '78'],
    [['CD'], 'CD'],
    [['Enhanced CD'], 'CD'],
    [['Cassette'], 'cassette'],
    [['Hybrid SACD (CD layer)', 'Hybrid SACD (SACD layer, 2 channels)'], 'Hybrid SACD (CD layer)'],
    [[], null],
  ])('%j → %s', (formats, expected) => {
    expect(albumFormat(formats.map((format) => ({ format })))).toBe(expected);
  });
});

describe('toCandidate', () => {
  it('maps a search hit to a short candidate row', () => {
    expect(toCandidate(search.releases[0]!)).toEqual({
      source: 'musicbrainz',
      musicbrainzReleaseId: LP,
      title: 'Art Blakey and The Jazz Messengers',
      artistCredit: 'Art Blakey and The Jazz Messengers',
      date: '1958',
      country: 'US',
      format: '12" Vinyl',
      labels: [{ name: 'Blue Note', catalogNumber: 'BLP 4003' }],
      barcode: null,
      trackCount: 6,
      coverThumbUrl: `https://coverartarchive.org/release/${LP}/front-250`,
    });
  });

  it('joins several media formats once each and keeps every label', () => {
    const sacd = toCandidate(search.releases[1]!);
    expect(sacd).toMatchObject({
      title: 'Moanin’',
      format: 'Hybrid SACD (CD layer) + Hybrid SACD (SACD layer, 2 channels)',
      barcode: '753088400360',
      // MusicBrainz's own count: both layers of the hybrid disc.
      trackCount: 16,
    });
    expect(sacd.labels).toEqual([
      { name: 'Blue Note', catalogNumber: 'BLP-4003' },
      { name: 'Analogue Productions', catalogNumber: 'CBNJ-84003-SA' },
    ]);
  });
});

describe('toReleaseFields', () => {
  const labels = [{ id: 'bn', name: 'blue note' }, { id: 'col', name: 'Columbia' }];

  it('maps the release to album fields, matching our label by name ignoring case', () => {
    expect(toReleaseFields(release, labels, [])).toEqual({
      source: 'musicbrainz',
      musicbrainzReleaseId: LP,
      title: 'Art Blakey and The Jazz Messengers',
      artistCredit: 'Art Blakey and The Jazz Messengers',
      year: 1958,
      format: 'LP',
      genre: 'Jazz',
      barcode: null,
      catalogNumber: 'BLP 4003',
      label: { name: 'Blue Note', match: { id: 'bn', name: 'blue note' } },
      artists: [{
        name: 'Art Blakey & The Jazz Messengers',
        creditedAs: 'Art Blakey and The Jazz Messengers',
        musicbrainzId: '209ddf15-ee0a-41a1-a1f5-6f4c0409d2ee',
        match: null,
      }],
      coverImageUrl: `https://coverartarchive.org/release/${LP}/front-500`,
      tracks: expect.any(Array),
      people: expect.any(Array),
      credits: expect.any(Array),
      personnelSkipped: false,
    });
  });

  it('matches an artist by its MusicBrainz name or by the credited name', () => {
    const byCredit = toReleaseFields(release, [], [{ id: 'a1', name: 'ART BLAKEY AND THE JAZZ MESSENGERS' }]);
    expect(byCredit.artists[0]!.match).toEqual({ id: 'a1', name: 'ART BLAKEY AND THE JAZZ MESSENGERS' });
    const byName = toReleaseFields(release, [], [{ id: 'a2', name: 'Art Blakey & The Jazz Messengers' }]);
    expect(byName.artists[0]!.match).toEqual({ id: 'a2', name: 'Art Blakey & The Jazz Messengers' });
  });

  it('leaves label match null when we have no such label', () => {
    expect(toReleaseFields(release, [{ id: 'col', name: 'Columbia' }], []).label).toEqual({ name: 'Blue Note', match: null });
  });

  it('has no cover when the Cover Art Archive has no front image, and no label or year when MusicBrainz has none', () => {
    const bare: MbRelease = {
      ...release, date: '', 'label-info': [{ 'catalog-number': '[none]', label: undefined }],
      'cover-art-archive': { front: false }, barcode: '', 'release-group': { id: 'rg', genres: [] },
    };
    expect(toReleaseFields(bare, labels, [])).toMatchObject({
      year: null, genre: null, barcode: null, catalogNumber: null, label: null, coverImageUrl: null,
    });
  });

  it('credits several artists with their join phrases', () => {
    const duo: MbRelease = {
      ...release,
      'artist-credit': [
        { name: 'Miles Davis', joinphrase: ' & ', artist: { id: 'm', name: 'Miles Davis' } },
        { name: 'John Coltrane', joinphrase: '', artist: { id: 'j', name: 'John Coltrane' } },
      ],
    };
    const fields = toReleaseFields(duo, [], [{ id: 'jc', name: 'john coltrane' }]);
    expect(fields.artistCredit).toBe('Miles Davis & John Coltrane');
    expect(fields.artists.map((a) => [a.name, a.match?.id ?? null])).toEqual([['Miles Davis', null], ['John Coltrane', 'jc']]);
  });
});

// #167: a release's track list as album tracks. The printed number is the
// position; its leading letters are the side; the medium is the disc.
describe('discogsLinkOf', () => {
  const link = (resource: string, over: object = {}) => ({ type: 'discogs', 'target-type': 'url', url: { resource }, ...over });
  const of = (...relations: object[]) => discogsLinkOf({ ...release, relations } as MbRelease);
  it('reads the release number from the link, however it is written', () => {
    expect(of(link('https://www.discogs.com/release/1234567'))).toBe('1234567');
    expect(of(link('http://www.discogs.com/Art-Blakey-Moanin/release/1234567'))).toBe('1234567');
    expect(of(link('https://www.discogs.com/release/1234567-Art-Blakey-Moanin'))).toBe('1234567');
  });
  it('is null without one: a master names no pressing, and an ended link is wrong', () => {
    expect(of()).toBeNull();
    expect(of(link('https://www.discogs.com/master/33335'))).toBeNull();
    expect(of(link('https://example.com/release/1234567'))).toBeNull();
    expect(of(link('https://www.discogs.com/release/1234567', { ended: true }))).toBeNull();
    expect(of({ type: 'discogs', 'target-type': 'url' })).toBeNull();
  });
  it('is null when two different releases are linked, since neither is surely this one', () => {
    expect(of(link('https://www.discogs.com/release/1'), link('https://www.discogs.com/release/2'))).toBeNull();
    expect(of(link('https://www.discogs.com/release/1'), link('http://www.discogs.com/release/1'))).toBe('1');
  });
});

describe('tracksOf', () => {
  it('maps the 1958 LP’s six tracks, sides from the printed numbers', () => {
    expect(tracksOf(release)).toEqual([
      { disc: 1, side: 'A', position: 'A1', title: 'Moanin’', lengthMs: 575000 },
      { disc: 1, side: 'A', position: 'A2', title: 'Are You Real?', lengthMs: 290000 },
      { disc: 1, side: 'A', position: 'A3', title: 'Along Came Betty', lengthMs: 371000 },
      { disc: 1, side: 'B', position: 'B1', title: 'The Drum Thunder Suite', lengthMs: 455000 },
      { disc: 1, side: 'B', position: 'B2', title: 'Blues March', lengthMs: 377000 },
      { disc: 1, side: 'B', position: 'B3', title: 'Come Rain or Come Shine', lengthMs: 347000 },
    ]);
  });

  it('gives a CD no side, numbers each disc, and a missing length null', () => {
    const cd: MbRelease = { id: 'x', title: 'x', media: [
      { position: 1, tracks: [{ number: '1', position: 1, title: 'One', length: 1000 }] },
      { position: 2, tracks: [{ number: '1', position: 1, title: 'Two', length: null }, { number: 'a2', position: 2, title: 'Odd', length: 2000 }] },
    ] };
    expect(tracksOf(cd)).toEqual([
      { disc: 1, side: null, position: '1', title: 'One', lengthMs: 1000 },
      { disc: 2, side: null, position: '1', title: 'Two', lengthMs: null },
      { disc: 2, side: 'A', position: 'a2', title: 'Odd', lengthMs: 2000 },
    ]);
  });

  it('is [] when MusicBrainz sent no tracks', () => {
    expect(tracksOf({ id: 'x', title: 'x', media: [{ format: 'CD' }] })).toEqual([]);
    expect(tracksOf({ id: 'x', title: 'x' })).toEqual([]);
  });

  it('keeps at most 200, the most an album write takes', () => {
    const many: MbRelease = { id: 'x', title: 'x', media: [{ position: 1, tracks: Array.from({ length: 250 }, (_, i) => ({ number: `${i + 1}`, position: i + 1, title: `t${i}` })) }] };
    expect(tracksOf(many)).toHaveLength(200);
  });

  it('comes with the release fields', () => {
    expect(toReleaseFields(release, [], []).tracks).toHaveLength(6);
  });
});

// #168: who played on it, from release, recording and work relationships.
const BLAKEY = '601e7466-eaf5-4a91-9909-ffd770b7e04a';
describe('creditsOf', () => {
  const { people, credits } = creditsOf(release);
  const of = (name: string) => people.find((p) => p.name === name)!;
  const on = (name: string) => credits.filter((c) => c.musicbrainzId === of(name).musicbrainzId);

  it('lists each person once, in credit order, with their kind', () => {
    expect(people.map((p) => p.name)).toEqual([
      'Alfred Lion', 'Art Blakey', 'Benny Golson', 'Jymie Merritt', 'Lee Morgan', 'Bobby Timmons',
      'Rudy van Gelder', 'Harold Arlen', 'Johnny Mercer',
    ]);
    expect(of('Lee Morgan')).toEqual({ musicbrainzId: expect.stringMatching(/^a1235272-/), name: 'Lee Morgan', kind: 'person' });
  });

  it('maps an instrument to a performer on each track, the instrument as detail', () => {
    expect(on('Lee Morgan')).toEqual([0, 1, 2, 3, 4, 5].map((track) => ({
      musicbrainzId: of('Lee Morgan').musicbrainzId, role: 'performer', detail: 'trumpet', creditedAs: null, track,
    })));
    expect(on('Art Blakey')[0]).toMatchObject({ role: 'performer', detail: 'drums (drum set)', track: 0 });
  });

  it('keeps a release-level producer once, album-wide, dropping the same on each track', () => {
    expect(on('Alfred Lion')).toEqual([{ musicbrainzId: of('Alfred Lion').musicbrainzId, role: 'producer', detail: null, creditedAs: null, track: null }]);
  });

  it('makes a recording engineer on every track one album-wide engineer, the type as detail', () => {
    expect(on('Rudy van Gelder')).toEqual([{ musicbrainzId: of('Rudy van Gelder').musicbrainzId, role: 'engineer', detail: 'recording', creditedAs: null, track: null }]);
  });

  it('puts each song’s writers on its track', () => {
    expect(on('Bobby Timmons').filter((c) => c.role === 'composer')).toEqual([expect.objectContaining({ track: 0 })]);
    expect(on('Benny Golson').filter((c) => c.role === 'composer').map((c) => c.track)).toEqual([1, 2, 3, 4]);
    expect(on('Harold Arlen')).toEqual([expect.objectContaining({ role: 'composer', track: 5 })]);
    expect(on('Johnny Mercer')).toEqual([expect.objectContaining({ role: 'lyricist', track: 5 })]);
  });

  it('has 30 performer credits and 9 others in all', () => {
    expect(credits.filter((c) => c.role === 'performer')).toHaveLength(30);
    expect(credits.filter((c) => c.role !== 'performer')).toHaveLength(9);
  });

  const rel = (type: string, extra: Record<string, unknown> = {}, artist: Record<string, unknown> = {}) =>
    ({ type, 'target-type': 'artist', attributes: [], ...extra, artist: { id: BLAKEY, name: 'X', type: 'Person', ...artist } });
  const one = (relations: unknown[], tracked = false) => {
    const r = { id: 'r', title: 't', media: [{ tracks: [{ number: 'A1', title: 'a', recording: { relations: tracked ? relations : [] } }] }], relations: tracked ? [] : relations };
    return creditsOf(r as unknown as MbRelease);
  };

  it.each([
    ['vocal with no attribute', rel('vocal'), { role: 'performer', detail: 'vocals' }],
    ['vocal with one', rel('vocal', { attributes: ['lead vocals'] }), { role: 'performer', detail: 'lead vocals' }],
    ['a plain performer', rel('performer'), { role: 'performer', detail: null }],
    ['a mix engineer', rel('mix'), { role: 'engineer', detail: 'mix' }],
    ['a mastering engineer', rel('mastering'), { role: 'engineer', detail: 'mastering' }],
    ['an engineer', rel('engineer'), { role: 'engineer', detail: null }],
    ['an executive producer', rel('producer', { attributes: ['executive'] }), { role: 'producer', detail: 'executive' }],
    ['an arranger', rel('arranger'), { role: 'arranger', detail: null }],
    ['a conductor', rel('conductor'), { role: 'conductor', detail: null }],
  ])('maps %s', (_case, relation, expected) => {
    expect(one([relation]).credits).toEqual([expect.objectContaining({ ...expected, track: null })]);
  });

  it('ignores relationship types it has no role for', () => {
    expect(one([rel('photography'), rel('design/illustration')])).toEqual({ people: [], credits: [] });
  });

  it('keeps the name as printed when it differs, and reads a group as a group', () => {
    const { people: p, credits: c } = one([rel('performer', { 'target-credit': 'The Messengers' }, { name: 'Jazz Messengers', type: 'Group' })]);
    expect(p[0]!.kind).toBe('group');
    expect(c[0]!.creditedAs).toBe('The Messengers');
    expect(one([rel('performer', { 'target-credit': 'X' })]).credits[0]!.creditedAs).toBeNull();
  });

  it('counts a work “writer” as composer, detail writer', () => {
    const work = { type: 'performance', 'target-type': 'work', work: { title: 'w', relations: [rel('writer')] } };
    expect(one([work], true).credits).toEqual([expect.objectContaining({ role: 'composer', detail: 'writer', track: 0 })]);
  });

  it('is empty for a release with no relationships', () => {
    expect(creditsOf({ id: 'r', title: 't' })).toEqual({ people: [], credits: [] });
  });
});

describe('toReleaseFields — people', () => {
  const blakey = (row: Record<string, unknown>) => toReleaseFields(release, [], [{ id: 'ours', name: 'art blakey', musicbrainzId: null, ...row }]).people.find((p) => p.name === 'Art Blakey')!;

  it('matches ours by MusicBrainz id first, whatever the name', () => {
    expect(blakey({ name: 'Buhaina', musicbrainzId: BLAKEY, kind: 'person' }).match).toEqual({ id: 'ours', name: 'Buhaina', kind: 'person', by: 'musicbrainz' });
  });

  it('offers a same-name artist with no MusicBrainz id as a name match', () => {
    expect(blakey({}).match).toEqual({ id: 'ours', name: 'art blakey', kind: 'unknown', by: 'name' });
  });

  it('never matches a same-name artist that is a different MusicBrainz artist', () => {
    expect(blakey({ musicbrainzId: '00000000-0000-4000-8000-000000000000' }).match).toBeNull();
  });
});
