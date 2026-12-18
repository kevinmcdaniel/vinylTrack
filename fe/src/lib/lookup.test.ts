import { describe, it, expect } from 'vitest';
import { lookupQuery, lookupQueryFrom, lookupRows, searchedByText } from './lookup';
import type { Album, LookupRelease } from './types';

// The MusicBrainz lookup's pure halves (#16): what to search for, and which
// incoming fields the confirm screen offers, ticked or not.

const album = (over: Partial<Album> = {}): Album => ({
  id: 'a-1', collectionId: 'c1', title: 'Moanin', format: null, year: null, genre: null, notes: null, coverImageUrl: null,
  artists: [], labelId: null, label: null, catalogNumber: null, musicbrainzReleaseId: null, barcode: null, ...over,
});

const release: LookupRelease = {
  musicbrainzReleaseId: '68cf83c9-3f68-4af2-9edd-37f22d5da600',
  title: 'Art Blakey and The Jazz Messengers',
  artistCredit: 'Art Blakey and The Jazz Messengers',
  year: 1958,
  format: 'LP',
  genre: 'Jazz',
  barcode: null,
  catalogNumber: 'BLP 4003',
  label: { name: 'Blue Note', match: { id: 'l-bn', name: 'Blue Note' } },
  artists: [{ name: 'Art Blakey & The Jazz Messengers', creditedAs: 'Art Blakey and The Jazz Messengers', musicbrainzId: 'mb-a', match: null }],
  coverImageUrl: 'https://coverartarchive.org/release/68cf83c9-3f68-4af2-9edd-37f22d5da600/front-500',
  tracks: [],
};

describe('lookupQuery', () => {
  it('starts from the album: label, catalog number, barcode, first artist, title', () => {
    expect(lookupQuery(album({
      labelId: 'l-bn', catalogNumber: 'BLP 4003', barcode: '0777', artists: [{ id: 'ar', name: 'Art Blakey', sortName: null, notes: null }],
    }), {})).toEqual({ labelId: 'l-bn', catalogNumber: 'BLP 4003', barcode: '0777', artist: 'Art Blakey', title: 'Moanin' });
  });

  it('uses the submitted form instead once it has been sent, blanks included', () => {
    expect(lookupQuery(album({ catalogNumber: 'BLP 4003' }), { searched: '1', title: ' Moanin ', catalogNumber: '' }))
      .toEqual({ labelId: '', catalogNumber: '', barcode: '', artist: '', title: 'Moanin' });
  });

  it('ignores repeated params rather than picking one', () => {
    expect(lookupQuery(album(), { searched: '1', title: ['a', 'b'] }).title).toBe('');
  });
});

describe('lookupRows', () => {
  it('offers every field, ticking the ones the album has blank', () => {
    const rows = lookupRows(album({ title: 'Moanin', year: 1958 }), release);
    expect(rows.map((r) => [r.key, r.current, r.incoming, r.ticked])).toEqual([
      ['title', 'Moanin', 'Art Blakey and The Jazz Messengers', false],
      ['format', '', 'LP', true],
      ['genre', '', 'Jazz', true],
      ['catalogNumber', '', 'BLP 4003', true],
      ['label', '', 'Blue Note', true],
      ['artists', '', 'Art Blakey & The Jazz Messengers', true],
      ['coverImageUrl', '', release.coverImageUrl, true],
    ]);
  });

  it('leaves out what MusicBrainz doesn’t have and what already matches', () => {
    const keys = lookupRows(album({ format: 'LP', genre: 'jazz' }), { ...release, coverImageUrl: null, genre: null }).map((r) => r.key);
    expect(keys).not.toContain('format');
    expect(keys).not.toContain('genre');
    expect(keys).not.toContain('coverImageUrl');
    expect(keys).not.toContain('barcode');
  });

  it('says whether the label and each artist matches one of ours or would be added', () => {
    const rows = lookupRows(album(), release);
    expect(rows.find((r) => r.key === 'label')!.note).toBe('matches Blue Note');
    expect(rows.find((r) => r.key === 'artists')!.note).toBe('will add Art Blakey & The Jazz Messengers');
    const added = lookupRows(album(), { ...release, label: { name: 'Blue Note', match: null } });
    expect(added.find((r) => r.key === 'label')!.note).toBe('will add Blue Note');
  });

  it('treats the same label and artists as already there', () => {
    const keys = lookupRows(album({
      labelId: 'l-bn', label: { id: 'l-bn', name: 'Blue Note' },
      artists: [{ id: 'ar', name: 'Art Blakey & The Jazz Messengers', sortName: null, notes: null }],
    }), { ...release, artists: [{ ...release.artists[0]!, match: { id: 'ar', name: 'Art Blakey & The Jazz Messengers' } }] })
      .map((r) => r.key);
    expect(keys).not.toContain('label');
    expect(keys).not.toContain('artists');
  });

  it('shows the year as text', () => {
    const row = lookupRows(album({ year: 1959 }), release).find((r) => r.key === 'year')!;
    expect(row).toMatchObject({ current: '1959', incoming: '1958', ticked: false });
  });
});

describe('searchedByText', () => {
  it('says which search found the candidates', () => {
    expect(searchedByText('catalog-number')).toBe('by catalog number');
    expect(searchedByText('barcode')).toBe('by barcode');
    expect(searchedByText('artist-title')).toBe('by artist and title');
    expect(searchedByText(null)).toBe('');
  });
});

describe('lookupQueryFrom', () => {
  // A collection's lookup (add-copy) has no album to start from: the query is the URL's.
  it('reads the five search fields from the URL, trimmed, ignoring repeats', () => {
    expect(lookupQueryFrom({ title: ' Moanin ', catalogNumber: 'BLP 4003', artist: ['a', 'b'] }))
      .toEqual({ labelId: '', catalogNumber: 'BLP 4003', barcode: '', artist: '', title: 'Moanin' });
  });
});

// #167: the release's track list is one row, never applied silently over ours.
describe('lookupRows — tracks', () => {
  const tracks = [
    { disc: 1, side: 'A', position: 'A1', title: 'Moanin’', lengthMs: 575000 },
    { disc: 1, side: 'B', position: 'B1', title: 'Blues March', lengthMs: 377000 },
  ];
  const withTracks = { ...release, tracks };
  const row = (a: Album & { tracks?: unknown[] }) => lookupRows(a as Album, withTracks).find((r) => r.key === 'tracks');
  const ours = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, disc: 1, side: null, position: `${i + 1}`, title: `t${i}`, lengthMs: null, notes: null }));

  it('offers the tracks ticked when the album has none', () => {
    expect(row(album({}))).toEqual({ key: 'tracks', name: 'Tracks', current: '', incoming: '2 tracks', ticked: true });
    expect(row({ ...album({}), tracks: [] })).toMatchObject({ ticked: true });
  });

  it('offers to replace the album’s own, unticked', () => {
    expect(row({ ...album({}), tracks: ours(1) })).toEqual({
      key: 'tracks', name: 'Tracks', current: '1 track', incoming: '2 tracks', ticked: false, note: 'replaces all of yours',
    });
  });

  it('has no row when the release has no tracks, or the album’s read the same', () => {
    expect(lookupRows(album({}), { ...release, tracks: [] }).some((r) => r.key === 'tracks')).toBe(false);
    const same = tracks.map((t, i) => ({ ...t, id: `t${i}`, notes: null }));
    expect(row({ ...album({}), tracks: same })).toBeUndefined();
  });
});
