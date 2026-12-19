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

/** What an album write sends (#168): `track` is a place in the track list as read, null = whole album. */
export type CreditPayload = {
  artistId: string; role: CreditRole; detail: string | null; creditedAs: string | null;
  source: Credit['source']; track: number | null;
};
export type TrackRef = { position: string | null; title: string };
/** A parsed credit: our artist, or a new one the line asked for with a leading `+`. */
export type ParsedCredit = Omit<CreditPayload, 'artistId'> & ({ artistId: string } | { newArtist: string });
export type CreditTextError = 'no-artist' | 'unknown-artist' | 'ambiguous-artist' | 'bad-role' | 'unknown-track';

const ROLES = Object.keys(ROLE_LABELS) as CreditRole[];
const trackLabel = (t: TrackRef, i: number) => t.position ?? `#${i + 1}`;

/**
 * An album's credits as album edit's text box holds them (#168): one line
 * per person + role + detail, `Lee Morgan | performer | trumpet | A1, A2`,
 * tracks by position (`#3` without one), none for the whole album. The
 * printed name and source aren't in the text; parseCreditText keeps them.
 */
export const formatCredits = (credits: Credit[], tracks: (TrackRef & { id: string })[]): string => {
  const labels = new Map(tracks.map((t, i) => [t.id, trackLabel(t, i)]));
  const lines: { key: string; parts: string[]; tracks: string[] }[] = [];
  for (const c of credits) {
    const key = [c.artist.id, c.role, c.detail ?? '', c.trackId ? 't' : 'a'].join('\u0000');
    let line = lines.find((l) => l.key === key);
    if (!line) lines.push(line = { key, parts: [c.artist.name, c.role, c.detail ?? ''], tracks: [] });
    const at = c.trackId && labels.get(c.trackId);
    if (at && !line.tracks.includes(at)) line.tracks.push(at);
  }
  return lines.map(({ parts, tracks: on }) => {
    const all = on.length ? [...parts, on.join(', ')] : parts[2] ? parts : parts.slice(0, 2);
    return all.map((p, i) => (i === 0 ? p : p ? ` | ${p}` : ' |')).join('');
  }).join('\n');
};

/**
 * Album edit's credits text back into a write (#168). Names match our
 * artists ignoring case; two with one name take the one already credited
 * here, else the line is refused. A name we don't have is refused too unless
 * the line starts with `+`, which asks for a new artist: nobody is ever made
 * from a typo. A line that matches an existing credit keeps its printed
 * name and source; anything else is `manual`.
 */
export const parseCreditText = (
  text: string,
  { artists, tracks, existing }: { artists: { id: string; name: string }[]; tracks: TrackRef[]; existing: Credit[] },
): { credits: ParsedCredit[] } | { error: CreditTextError; line: number } => {
  const credits: ParsedCredit[] = [];
  const lines = text.split(/\r?\n/);
  for (const [i, raw] of lines.entries()) {
    const line = i + 1;
    if (!raw.trim()) continue;
    const [nameText = '', roleText = '', detailText = '', trackText = ''] = raw.split('|').map((p) => p.trim());
    const asNew = nameText.startsWith('+');
    const name = (asNew ? nameText.slice(1) : nameText).trim();
    if (!name) return { error: 'no-artist', line };
    const named = artists.filter((a) => a.name.trim().toLowerCase() === name.toLowerCase());
    const credited = named.filter((a) => existing.some((c) => c.artist.id === a.id));
    const artist = named.length === 1 ? named[0] : credited.length === 1 ? credited[0] : undefined;
    if (!artist && (named.length || !asNew)) return { error: named.length ? 'ambiguous-artist' : 'unknown-artist', line };
    const role = ROLES.find((r) => r === roleText.toLowerCase());
    if (!role) return { error: 'bad-role', line };
    const detail = detailText || null;
    const kept = artist && existing.find((c) => c.artist.id === artist.id && c.role === role && c.detail === detail);
    const who = artist ? { artistId: artist.id } : { newArtist: name };
    const base = { ...who, role, detail, creditedAs: kept?.creditedAs ?? null, source: kept?.source ?? 'manual' as const };
    const refs = trackText.split(',').map((t) => t.trim()).filter(Boolean);
    if (!refs.length) credits.push({ ...base, track: null });
    for (const ref of refs) {
      const lower = ref.toLowerCase();
      const byNumber = /^#\d+$/.test(ref) ? Number(ref.slice(1)) - 1 : -1;
      let at = tracks.findIndex((t) => t.position?.toLowerCase() === lower);
      if (at < 0 && byNumber >= 0 && byNumber < tracks.length) at = byNumber;
      if (at < 0) at = tracks.findIndex((t) => t.title.trim().toLowerCase() === lower);
      if (at < 0) return { error: 'unknown-track', line };
      credits.push({ ...base, track: at });
    }
  }
  return { credits };
};

/** Album edit's refusals for the credits box, the line read back only as digits. */
export const creditErrorMessages = (line: unknown): Record<string, string> => {
  const at = typeof line === 'string' && /^\d{1,4}$/.test(line) ? `Credit line ${line}` : 'A credit line';
  return {
    'credits-no-artist': `${at} has no name.`,
    'credits-unknown-artist': `${at} names someone we don’t have. Check the spelling. Put + before the name to add them as a new artist.`,
    'credits-ambiguous-artist': `${at} names more than one of our artists. Rename one so they differ.`,
    'credits-bad-role': `${at} needs a role: ${ROLES.join(', ')}.`,
    'credits-unknown-track': `${at} names a track this album doesn’t have.`,
  };
};
