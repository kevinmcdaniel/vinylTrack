import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { albumFormat, toCandidate, toReleaseFields, tracksOf, type MbRelease } from '../service/lookup.js';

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
