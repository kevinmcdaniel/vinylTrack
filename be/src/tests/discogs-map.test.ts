import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { discogsFormat, discogsTracks, matrixRunoutOf, toDiscogsCandidate, toDiscogsFields, type DiscogsRelease } from '../service/discogs.js';

// Discogs' JSON as candidates and album fields (#169): the same shapes as
// MusicBrainz's, tagged `discogs`, with no image from Discogs anywhere.

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/discogs/${name}`, import.meta.url), 'utf8'));
const search = fixture('search.json');
const release: DiscogsRelease = fixture('release.json');

describe('toDiscogsCandidate', () => {
  it('splits artist from title and leaves the images behind', () => {
    const candidate = toDiscogsCandidate(search.results[0]);
    expect(candidate).toEqual({
      source: 'discogs', discogsReleaseId: '1234567', title: "Moanin' - Live", artistCredit: 'Art Blakey & The Jazz Messengers',
      date: '1958', country: 'US', format: 'Vinyl, LP, Album, Mono', labels: [{ name: 'Blue Note', catalogNumber: 'BLP 4003' }],
      barcode: null, trackCount: null, coverThumbUrl: null,
    });
  });

  it('copes with what Discogs leaves out', () => {
    expect(toDiscogsCandidate(search.results[1])).toMatchObject({
      title: 'Untitled', artistCredit: '', date: null, country: null, labels: [{ name: 'Not On Label', catalogNumber: null }],
    });
  });
});

describe('toDiscogsFields', () => {
  const fields = toDiscogsFields(release, [{ id: 'l1', name: 'blue note' }], [{ id: 'a2', name: 'Jazz Messengers' }]);

  it('maps the album fields', () => {
    expect(fields).toMatchObject({
      source: 'discogs', discogsReleaseId: '1234567', title: "Moanin'", artistCredit: 'Art Blakey & Jazz Messengers',
      year: 1958, format: 'LP', genre: 'Jazz / Hard Bop', barcode: '0 7777-84003 1', catalogNumber: 'BLP 4003',
      label: { name: 'Blue Note', match: { id: 'l1', name: 'blue note' } }, coverImageUrl: null,
    });
  });

  // As release 27372600 lists them: the label's number, then the one printed.
  it('takes the fullest form of the first catalog number, on the same label', () => {
    const of = (...labels: [string, string][]) =>
      toDiscogsFields({ id: 1, title: 't', labels: labels.map(([name, catno]) => ({ name, catno })) }, [], []).catalogNumber;
    expect(of(['Blue Note', '4003'], ['Blue Note', 'BLP 4003'])).toBe('BLP 4003');
    expect(of(['Blue Note', 'BLP-4003'], ['Blue Note', 'BLP 4003'])).toBe('BLP-4003');
    expect(of(['EMI', 'CDNOW 1'], ['Virgin', 'X CDNOW 1'], ['EMI', '50999 2 36511 2 8'])).toBe('CDNOW 1');
    expect(of(['EMI', 'none'], ['EMI', 'none yet'])).toBeNull();
  });

  it('drops the number Discogs adds to a shared name, and matches either name', () => {
    expect(fields.artists).toEqual([
      { name: 'Art Blakey', creditedAs: 'Art Blakey', discogsId: '1', match: null },
      { name: 'The Jazz Messengers', creditedAs: 'Jazz Messengers', discogsId: '2', match: { id: 'a2', name: 'Jazz Messengers' } },
    ]);
  });

  it('matches an album artist by Discogs id before name, and never one with another id', () => {
    const match = (...ours: object[]) => toDiscogsFields(release, [], ours as never).artists[0]!.match;
    expect(match({ id: 'n', name: 'Art Blakey' }, { id: 'i', name: 'A. Blakey', discogsId: '1' })).toEqual({ id: 'i', name: 'A. Blakey' });
    expect(match({ id: 'n', name: 'Art Blakey', discogsId: '77' })).toBeNull();
  });

  it('brings no image', () => {
    expect(JSON.stringify(fields)).not.toContain('i.discogs.com');
  });

  it('reads year 0 as unknown', () => {
    expect(toDiscogsFields({ ...release, year: 0 }, [], []).year).toBeNull();
  });

  it('survives a release with only an id and a title', () => {
    expect(toDiscogsFields({ id: 1, title: 'x' }, [], [])).toMatchObject({
      artistCredit: '', year: null, format: null, genre: null, barcode: null, catalogNumber: null, label: null, artists: [], tracks: [], matrixRunout: null,
    });
  });
});

describe('matrixRunoutOf', () => {
  it('is one line per etching, with where it is when Discogs says', () => {
    expect(matrixRunoutOf(release)).toBe('Side A, etched: BLP-4003-A RVG\nBLP-4003-B RVG');
  });
});

describe('discogsFormat', () => {
  it.each([
    ['Vinyl', ['LP', 'Album'], 'LP'],
    ['Vinyl', ['12"', '45 RPM'], 'LP'],
    ['Vinyl', ['7"', '45 RPM', 'Single'], '45'],
    ['Vinyl', ['10"', '78 RPM'], '78'],
    ['Vinyl', ['10"', 'LP'], '10" Vinyl'],
    ['Shellac', ['10"'], '78'],
    ['CD', ['Album'], 'CD'],
    ['CDr', [], 'CDr'],
    ['Cassette', ['Album'], 'cassette'],
    ['File', ['MP3', 'Album'], 'mp3'],
    ['File', ['FLAC'], 'flac'],
  ])('%s %j is %s', (name, descriptions, expected) => {
    expect(discogsFormat([{ name, descriptions }])).toBe(expected);
  });
  it('looks past a box to what is in it', () => {
    expect(discogsFormat([{ name: 'Box Set' }, { name: 'Vinyl', descriptions: ['LP'] }])).toBe('LP');
  });
  it('is null with none', () => { expect(discogsFormat([])).toBeNull(); });
});

describe('discogsTracks', () => {
  const at = (position: string) => discogsTracks([{ position, type_: 'track', title: 't', duration: '' }])[0]!;

  it('drops headings and opens up an index into its parts', () => {
    expect(discogsTracks(release.tracklist)).toEqual([
      { disc: 1, side: 'A', position: 'A1', title: "Moanin'", lengthMs: 575_000 },
      { disc: 1, side: 'A', position: 'A2', title: 'Are You Real', lengthMs: null },
      { disc: 1, side: 'B', position: null, title: 'The Drum Thunder Suite: Drum Thunder', lengthMs: 120_000 },
      { disc: 1, side: 'B', position: null, title: 'The Drum Thunder Suite: Cry A Blue Tear', lengthMs: null },
      { disc: 1, side: 'B', position: 'B2', title: 'Come Rain Or Come Shine', lengthMs: 3_946_000 },
    ]);
  });

  it('keeps an index that has its own position as one track', () => {
    expect(discogsTracks([{ position: 'A1', type_: 'index', title: 'Medley', duration: '', sub_tracks: [{ position: '', type_: 'track', title: 'x' }] }]))
      .toEqual([{ disc: 1, side: 'A', position: 'A1', title: 'Medley', lengthMs: null }]);
  });

  it.each([
    ['3', { disc: 1, side: null, position: '3' }],
    ['A', { disc: 1, side: 'A', position: 'A' }],
    ['2-3', { disc: 2, side: null, position: '3' }],
    ['CD2-11', { disc: 2, side: null, position: '11' }],
    ['', { disc: 1, side: null, position: null }],
    ['DVD', { disc: 1, side: null, position: null }],
    ['0-1', { disc: 1, side: null, position: '1' }],
  ])('reads position %j', (position, expected) => {
    expect(at(position)).toMatchObject(expected);
  });

  // As release 4892644 (a four-CD box) numbers them.
  it('reads `2.3` as disc 2 only when there is more than one disc', () => {
    const list = [{ position: '2.3', type_: 'track', title: 't' }];
    expect(discogsTracks(list, [{ name: 'CD', qty: '4' }, { name: 'Box Set', qty: '1' }])).toMatchObject([{ disc: 2, position: '3' }]);
    expect(discogsTracks(list, [{ name: 'CD', qty: '1' }, { name: 'Box Set', qty: '1' }])).toMatchObject([{ disc: 1, position: null }]);
    expect(discogsTracks(list)).toMatchObject([{ disc: 1, position: null }]);
  });

  it('keeps discs together in order and stops at 200', () => {
    const list = Array.from({ length: 250 }, (_, i) => ({ position: String(i + 1), type_: 'track', title: 't' }));
    expect(discogsTracks(list)).toHaveLength(200);
  });
});
