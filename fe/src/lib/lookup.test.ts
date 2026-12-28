import { describe, it, expect } from 'vitest';
import { lookupQuery, placeCredits, lookupQueryFrom, lookupRows, mergeRows, pickRelease, searchedByText, releasePath, sourceOfRelease } from './lookup';
import type { Album, LookupRelease } from './types';

// The MusicBrainz lookup's pure halves (#16): what to search for, and which
// incoming fields the confirm screen offers, ticked or not.

const album = (over: Partial<Album> = {}): Album => ({
  id: 'a-1', collectionId: 'c1', title: 'Moanin', format: null, year: null, genre: null, notes: null, coverImageUrl: null,
  artists: [], labelId: null, label: null, catalogNumber: null, musicbrainzReleaseId: null, barcode: null, ...over,
});

const release: LookupRelease = {
  source: 'musicbrainz', musicbrainzReleaseId: '68cf83c9-3f68-4af2-9edd-37f22d5da600',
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
  people: [],
  credits: [],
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

// #168: the release's personnel, one row.
describe('lookupRows — personnel', () => {
  const tr = (position: string, title: string) => ({ disc: 1, side: position[0]!, position, title, lengthMs: null });
  const person = (musicbrainzId: string, name: string, match: LookupRelease['people'][number]['match'] = null) =>
    ({ musicbrainzId, name, kind: 'person' as const, match });
  const withCredits: LookupRelease = {
    ...release,
    tracks: [tr('A1', 'Moanin’'), tr('A2', 'Are You Real?')],
    people: [
      person('mb-morgan', 'Lee Morgan', { id: 'ar-m', name: 'Lee Morgan', kind: 'person', by: 'musicbrainz' }),
      person('mb-golson', 'Benny Golson', { id: 'ar-g', name: 'benny golson', kind: 'unknown', by: 'name' }),
      person('mb-merritt', 'Jymie Merritt'),
      person('mb-lion', 'Alfred Lion'),
    ],
    credits: [
      { musicbrainzId: 'mb-morgan', role: 'performer', detail: 'trumpet', creditedAs: null, track: 0 },
      { musicbrainzId: 'mb-golson', role: 'composer', detail: null, creditedAs: null, track: 1 },
      { musicbrainzId: 'mb-merritt', role: 'performer', detail: 'double bass', creditedAs: null, track: 0 },
      { musicbrainzId: 'mb-lion', role: 'producer', detail: null, creditedAs: null, track: null },
    ],
  };
  const row = (a: Parameters<typeof lookupRows>[0], r = withCredits) => lookupRows(a, r).find((x) => x.key === 'credits');

  it('offers them ticked for an album with none, saying who it adds', () => {
    expect(row({ ...album({}), credits: [] })).toEqual({
      key: 'credits', name: 'Personnel', current: '', incoming: '4 credits · 4 people', ticked: true,
      note: 'will add 2: Jymie Merritt, Alfred Lion',
    });
  });

  it('offers them unticked over credits the album has', () => {
    const ours = [{ id: 'c', trackId: null, role: 'producer' as const, detail: null, creditedAs: null, source: 'manual' as const, artist: { id: 'x', name: 'X' } }];
    expect(row({ ...album({}), credits: ours })).toMatchObject({ current: '1 credit', ticked: false, note: 'will add 2: Jymie Merritt, Alfred Lion; replaces all of yours' });
  });

  it('shows no row when the album’s credits already read the same', () => {
    const ourTracks = [{ id: 't1', disc: 1, side: 'A', position: 'A1', title: 'Moanin’', lengthMs: null, notes: null },
      { id: 't2', disc: 1, side: 'A', position: 'A2', title: 'Are You Real?', lengthMs: null, notes: null }];
    const c = (name: string, role: 'performer' | 'composer' | 'producer', detail: string | null, trackId: string | null) =>
      ({ id: name + role, trackId, role, detail, creditedAs: null, source: 'musicbrainz' as const, artist: { id: name, name } });
    const ours = [c('Lee Morgan', 'performer', 'trumpet', 't1'), c('Benny Golson', 'composer', null, 't2'),
      c('Jymie Merritt', 'performer', 'double bass', 't1'), c('Alfred Lion', 'producer', null, null)];
    expect(row({ ...album({}), tracks: ourTracks, credits: ours })).toBeUndefined();
    expect(row({ ...album({}), tracks: ourTracks, credits: ours.slice(1) })).toBeDefined();
  });

  it('tells a disc 2 credit from the same number on disc 1', () => {
    const two: LookupRelease = {
      ...withCredits,
      tracks: [{ disc: 1, side: null, position: '1', title: 'One', lengthMs: null }, { disc: 2, side: null, position: '1', title: 'Two', lengthMs: null }],
      people: [person('mb-lion', 'Alfred Lion')],
      credits: [{ musicbrainzId: 'mb-lion', role: 'producer', detail: null, creditedAs: null, track: 1 }],
    };
    const ourTracks = [{ id: 'd1', disc: 1, side: null, position: '1', title: 'One', lengthMs: null, notes: null },
      { id: 'd2', disc: 2, side: null, position: '1', title: 'Two', lengthMs: null, notes: null }];
    const on = (trackId: string) => [{ id: 'c', trackId, role: 'producer' as const, detail: null, creditedAs: null, source: 'musicbrainz' as const, artist: { id: 'x', name: 'Alfred Lion' } }];
    expect(row({ ...album({}), tracks: ourTracks, credits: on('d2') }, two)).toBeUndefined();
    expect(row({ ...album({}), tracks: ourTracks, credits: on('d1') }, two)).toBeDefined();
  });

  it('shows no row when the release has no credits', () => {
    expect(row(album({}), { ...withCredits, credits: [] })).toBeUndefined();
  });
});

describe('placeCredits', () => {
  const tr = (position: string | null, title: string) => ({ disc: 1, position, title });
  const from = [tr('A1', 'Moanin’'), tr('A2', 'Are You Real?')];

  it('keeps the release’s indexes when its tracks are what gets saved', () => {
    expect(placeCredits([0, 1, null], from, from)).toEqual({ tracks: [0, 1, null] });
  });

  it('finds each track on the album’s own list by position, then title', () => {
    expect(placeCredits([0, 1, null], from, [tr('a2', 'Other'), tr(null, 'moanin’')])).toEqual({ tracks: [1, 0, null] });
  });

  it('matches a track on its own disc, never the same number on another', () => {
    const d = (disc: number, position: string, title: string) => ({ disc, position, title });
    const release = [d(1, '1', 'Opener'), d(2, '1', 'Second Opener')];
    const ours = [d(1, '1', 'opener'), d(2, '1', 'Disc Two Start')];
    expect(placeCredits([1, 0], release, ours)).toEqual({ tracks: [1, 0] });
    expect(placeCredits([1], release, [d(1, '1', 'Opener')])).toEqual({ error: 'credits-tracks' });
  });

  it('refuses a track the album doesn’t have', () => {
    expect(placeCredits([1], from, [tr('A1', 'Moanin’')])).toEqual({ error: 'credits-tracks' });
  });
});

// #169: two sources, told apart by the id alone, so no URL has to name one.
describe('lookup sources', () => {
  it('knows a Discogs release number from a MusicBrainz uuid', () => {
    expect(sourceOfRelease('1234567')).toBe('discogs');
    expect(sourceOfRelease('68cf83c9-3f68-4af2-9edd-37f22d5da600')).toBe('musicbrainz');
    expect(sourceOfRelease('nope')).toBe('musicbrainz');
    expect(releasePath('1234567')).toBe('/lookup/discogs/release/1234567');
    expect(releasePath('a/b')).toBe('/lookup/musicbrainz/release/a%2Fb');
  });
});

// #169: MusicBrainz and Discogs both have the release.
describe('mergeRows', () => {
  const { musicbrainzReleaseId: _mb, ...shared } = release;
  const track = (title: string) => ({ disc: 1, side: 'A', position: 'A1', title, lengthMs: null });
  const discogs = (over: Partial<LookupRelease> = {}): LookupRelease => ({
    ...shared, source: 'discogs', discogsReleaseId: '1234567', coverImageUrl: null, ...over,
  } as LookupRelease);
  const row = (rows: ReturnType<typeof mergeRows>, key: string) => rows.find((r) => r.key === key);

  it('offers one value where the two agree, spacing and quotes aside', () => {
    const rows = mergeRows(album(), { ...release, title: 'Moanin’ Live' }, discogs({ title: "moanin' live", catalogNumber: 'BLP-4003' }));
    expect(row(rows, 'title')!.options.map((o) => o.source)).toEqual(['musicbrainz']);
    expect(row(rows, 'title')!.agreed).toBe(true);
    expect(row(rows, 'coverImageUrl')!.agreed).toBeUndefined();
    expect(row(rows, 'catalogNumber')!.options).toEqual([{ source: 'musicbrainz', incoming: 'BLP 4003', ticked: true }]);
  });

  it('offers both where they differ, and never picks one, blank or not', () => {
    const rows = mergeRows(album(), release, discogs({ genre: 'Jazz / Hard Bop' }));
    expect(row(rows, 'genre')!.options).toEqual([
      { source: 'musicbrainz', incoming: 'Jazz', ticked: false },
      { source: 'discogs', incoming: 'Jazz / Hard Bop', ticked: false },
    ]);
  });

  it('offers the one that has a value when the other has none, ticked over a blank', () => {
    const rows = mergeRows(album(), release, discogs({ barcode: '0777' }));
    expect(row(rows, 'barcode')!.options).toEqual([{ source: 'discogs', incoming: '0777', ticked: true }]);
    expect(row(rows, 'coverImageUrl')!.options.map((o) => o.source)).toEqual(['musicbrainz']);
  });

  it('says which one already has what the album has', () => {
    const r = row(mergeRows(album({ year: 1958 }), release, discogs({ year: 1959 })), 'year')!;
    expect(r).toMatchObject({ current: '1958', sameAs: 'musicbrainz', options: [{ source: 'discogs', incoming: '1959', ticked: false }] });
    expect(row(mergeRows(album({ year: 1958 }), release, discogs()), 'year')).toBeUndefined();
  });

  it('compares track lists whole, and never calls two lots of personnel the same', () => {
    const credit = (id: object) => [{ ...id, role: 'performer', detail: 'trumpet', creditedAs: null, track: null }] as LookupRelease['credits'];
    const mb = { ...release, tracks: [track('Moanin')], people: [{ musicbrainzId: 'm', name: 'Lee Morgan', kind: 'person', match: null }], credits: credit({ musicbrainzId: 'm' }) } as LookupRelease;
    const people = [{ discogsId: '1', name: 'Lee Morgan', kind: 'unknown', match: null }] as LookupRelease['people'];
    const alike = mergeRows(album(), mb, discogs({ tracks: [track('Moanin')], people, credits: credit({ discogsId: '1' }) }));
    expect(row(alike, 'tracks')!.options).toHaveLength(1);
    expect(row(alike, 'credits')!.options.map((o) => o.source)).toEqual(['musicbrainz', 'discogs']);
    expect(row(mergeRows(album(), mb, discogs({ tracks: [track('Are You Real')] })), 'tracks')!.options).toHaveLength(2);
  });

  it('keeps the usual order of fields, whichever source brings them', () => {
    const rows = mergeRows(album(), { ...release, year: null }, discogs());
    expect(rows.map((r) => r.key)).toEqual(['title', 'year', 'format', 'genre', 'catalogNumber', 'label', 'artists', 'coverImageUrl']);
  });

  it('pickRelease takes the named fields from Discogs, and what MusicBrainz lacks', () => {
    const d = discogs({ genre: 'Jazz / Hard Bop', year: 1959, barcode: '0777', matrixRunout: 'BLP-4003-A' });
    expect(pickRelease(release, d, new Set(['genre']))).toMatchObject({
      musicbrainzReleaseId: release.musicbrainzReleaseId, genre: 'Jazz / Hard Bop', year: 1958, barcode: '0777',
      coverImageUrl: release.coverImageUrl, matrixRunout: 'BLP-4003-A',
    });
  });
});
