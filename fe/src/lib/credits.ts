import type { Credit, CreditRole, Track } from './types';

type ArtistRef = Credit['artist'];

/** One person in a line-up: every instrument they're credited with, in order. */
export type PersonnelLine = { artist: ArtistRef; creditedAs: string | null; details: string[] };

export type Personnel = {
  /** Who plays on most of the album (or on all of it, album-wide). */
  lineup: PersonnelLine[];
  /** Only the tracks that differ from the line-up, in track order. */
  tracks: { label: string; adds: PersonnelLine[]; without: ArtistRef[] }[];
  /** Every other role except a track's writers (trackWriters has those). */
  others: { role: CreditRole; artist: ArtistRef; creditedAs: string | null; detail: string | null; tracks: string[] }[];
};

const label = (t: Track) => t.position ?? t.title;
const keyOf = (c: Credit) => `${c.artist.id}\u0000${c.detail ?? ''}`;

const addTo = (lines: PersonnelLine[], c: Credit) => {
  const line = lines.find((l) => l.artist.id === c.artist.id);
  if (!line) lines.push({ artist: c.artist, creditedAs: c.creditedAs, details: c.detail ? [c.detail] : [] });
  else if (c.detail && !line.details.includes(c.detail)) line.details.push(c.detail);
};

/**
 * An album's credits as the album page shows them (#168). MusicBrainz repeats
 * the band on every track, so a performer + instrument on more than half the
 * tracks (or album-wide) is the line-up, shown once; a track then lists only
 * who it adds and who of the line-up sits it out. Other roles follow, with
 * their tracks unless they cover all of them. A track's composer and lyricist
 * are left to trackWriters, which puts them on the track row.
 */
export const personnel = (credits: Credit[], tracks: Track[]): Personnel => {
  const performers = credits.filter((c) => c.role === 'performer');
  const onTracks = new Map<string, Set<string>>();
  for (const c of performers) {
    if (!c.trackId) continue;
    const set = onTracks.get(keyOf(c)) ?? new Set<string>();
    set.add(c.trackId);
    onTracks.set(keyOf(c), set);
  }
  const inLineup = (c: Credit) => !c.trackId || tracks.length === 0 || (onTracks.get(keyOf(c))?.size ?? 0) * 2 > tracks.length;

  const lineup: PersonnelLine[] = [];
  for (const c of performers) if (inLineup(c)) addTo(lineup, c);

  const lineupTrackKeys = new Map<string, ArtistRef>();
  for (const c of performers) if (c.trackId && inLineup(c)) lineupTrackKeys.set(keyOf(c), c.artist);

  const perTrack: Personnel['tracks'] = [];
  for (const t of tracks) {
    const here = performers.filter((c) => c.trackId === t.id);
    const adds: PersonnelLine[] = [];
    for (const c of here) if (!inLineup(c)) addTo(adds, c);
    const without: ArtistRef[] = [];
    for (const [key, artist] of lineupTrackKeys) {
      if (!onTracks.get(key)?.has(t.id) && !here.some((c) => c.artist.id === artist.id) && !without.some((a) => a.id === artist.id)) {
        without.push(artist);
      }
    }
    if (adds.length || without.length) perTrack.push({ label: label(t), adds, without });
  }

  const others: Personnel['others'] = [];
  const labels = new Map(tracks.map((t) => [t.id, label(t)]));
  for (const c of credits) {
    if (c.role === 'performer' || ((c.role === 'composer' || c.role === 'lyricist') && c.trackId)) continue;
    let line = others.find((o) => o.role === c.role && o.artist.id === c.artist.id && o.detail === c.detail);
    if (!line) others.push(line = { role: c.role, artist: c.artist, creditedAs: c.creditedAs, detail: c.detail, tracks: [] });
    const at = c.trackId && labels.get(c.trackId);
    if (at && !line.tracks.includes(at)) line.tracks.push(at);
  }
  for (const o of others) if (tracks.length && o.tracks.length === tracks.length) o.tracks = [];

  return { lineup, tracks: perTrack, others };
};

/** Each track's writers (#168): composers, then lyricists, each name once. */
export const trackWriters = (credits: Credit[]): Map<string, ArtistRef[]> => {
  const writers = new Map<string, ArtistRef[]>();
  for (const role of ['composer', 'lyricist'] as const) {
    for (const c of credits) {
      if (c.role !== role || !c.trackId) continue;
      const list = writers.get(c.trackId) ?? [];
      if (!list.some((a) => a.id === c.artist.id)) list.push(c.artist);
      writers.set(c.trackId, list);
    }
  }
  return writers;
};

export const ROLE_LABELS: Record<CreditRole, string> = {
  performer: 'Performer', producer: 'Producer', engineer: 'Engineer', composer: 'Composer',
  lyricist: 'Lyricist', arranger: 'Arranger', conductor: 'Conductor', other: 'Other',
};
