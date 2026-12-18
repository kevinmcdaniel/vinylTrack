import { describe, it, expect } from 'vitest';
import { personnel, trackWriters, type Personnel } from './credits';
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
