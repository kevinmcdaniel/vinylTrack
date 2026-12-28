// lookup.ts - MusicBrainz releases as candidates and album fields (#16), and a
// group's members (#170).
//
// The lookup only reads: it suggests values, and the user's confirmed choice
// goes through the ordinary album routes. Label and artists come back with the
// row of ours they match by name (ignoring case, compared in JS), or `null`
// when the confirm screen would have to offer to add one.
import { prisma } from '../database.js';
import { MAX_MEMBERS, MAX_TRACKS } from '../common/fields.js';
import { discogs } from '../common/discogs.js';
import { luceneQuery, musicbrainz } from '../common/musicbrainz.js';
import { UpstreamError } from '../common/errorHandler.js';

const COVER = 'https://coverartarchive.org/release';
const SEARCH_LIMIT = '10';

// The parts of MusicBrainz's release JSON we read. Everything is optional:
// MusicBrainz leaves out what it doesn't know.
export type MbArtistCredit = { name: string; joinphrase?: string; artist: { id: string; name: string } };
// A relationship (#168): to an artist (who did what), or to a work (the song,
// carrying its own composer and lyricist relationships).
export type MbRelation = {
  type: string;
  'target-type'?: string;
  attributes?: string[];
  // Only read for a group's members (#170): `backward` = the other artist is
  // in this one. Dates are a year, a month or a day.
  direction?: string;
  begin?: string | null;
  end?: string | null;
  'target-credit'?: string;
  artist?: { id: string; name: string; type?: string | null };
  work?: { title: string; relations?: MbRelation[] };
  // Only with inc=url-rels (#169).
  url?: { resource: string };
  ended?: boolean;
};
export type MbRelease = {
  id: string;
  title: string;
  date?: string;
  country?: string;
  barcode?: string | null;
  'track-count'?: number;
  media?: {
    format?: string | null;
    'track-count'?: number;
    position?: number;
    // Only with inc=recordings (#167). `number` is as printed: A1, B3, 1.
    tracks?: {
      number?: string; position?: number; title: string; length?: number | null;
      // Only with recording-level-rels (#168).
      recording?: { relations?: MbRelation[] };
    }[];
  }[];
  'label-info'?: { 'catalog-number'?: string | null; label?: { id: string; name: string } }[];
  'artist-credit'?: MbArtistCredit[];
  'cover-art-archive'?: { front?: boolean };
  'release-group'?: { id: string; genres?: { name: string; count: number }[] };
  relations?: MbRelation[];
};

export type MbArtist = { id: string; name: string; relations?: MbRelation[] };

export type Row = { id: string; name: string };
export type ArtistRow = Row & { musicbrainzId?: string | null; discogsId?: string | null; kind?: string };

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const blankToNull = (value: string | null | undefined) => value?.trim() || null;
const yearOf = (date: string | null | undefined) => {
  const year = Number.parseInt(date ?? '', 10);
  return Number.isInteger(year) && year > 0 ? year : null;
};
// MusicBrainz writes `[none]` for a release with no catalog number.
const catalogNumberOf = (value: string | null | undefined) => (value && value !== '[none]' ? value : null);

const creditLine = (credits: MbArtistCredit[] = []) => credits.map((c) => `${c.name}${c.joinphrase ?? ''}`).join('').trim();

const labelsOf = (release: MbRelease) =>
  (release['label-info'] ?? [])
    .filter((info) => info.label)
    .map((info) => ({ name: info.label!.name, catalogNumber: catalogNumberOf(info['catalog-number']) }));

const formatsOf = (release: MbRelease) =>
  [...new Set((release.media ?? []).map((m) => m.format).filter((f): f is string => !!f))];

// Our format vocabulary (LP | 45 | 78 | CD | cassette | …) from the first
// medium's; anything we have no word for is kept as MusicBrainz names it.
export const albumFormat = (media: { format?: string | null }[]): string | null => {
  const format = media.find((m) => m.format)?.format;
  if (!format) return null;
  if (/shellac/i.test(format)) return '78';
  if (/^7" vinyl$/i.test(format)) return '45';
  if (/^(12" )?vinyl$/i.test(format)) return 'LP';
  if (/^(enhanced |hd)?cd$/i.test(format)) return 'CD';
  if (/^cassette$/i.test(format)) return 'cassette';
  return format;
};

export const toCandidate = (release: MbRelease) => ({
  source: 'musicbrainz' as const,
  musicbrainzReleaseId: release.id,
  title: release.title,
  artistCredit: creditLine(release['artist-credit']),
  date: blankToNull(release.date),
  country: blankToNull(release.country),
  format: formatsOf(release).join(' + ') || null,
  labels: labelsOf(release),
  barcode: blankToNull(release.barcode),
  trackCount: release['track-count'] ?? (release.media ?? []).reduce((n, m) => n + (m['track-count'] ?? 0), 0),
  // Best effort: a release with no front image shows its alt text instead.
  coverThumbUrl: `${COVER}/${release.id}/front-250`,
});
export type Candidate = ReturnType<typeof toCandidate>;

// Release genres are thin on MusicBrainz; the release group's most-voted one
// is the useful suggestion.
const topGenre = (release: MbRelease) => {
  const [top] = [...(release['release-group']?.genres ?? [])].sort((a, b) => b.count - a.count);
  return top ? top.name.charAt(0).toUpperCase() + top.name.slice(1) : null;
};

// A release's track list as album tracks (#167): the printed number is the
// position, its leading letters the side (none on a CD), the medium the disc.
// At most MAX_TRACKS, the most an album write takes.
export const tracksOf = (release: MbRelease) =>
  (release.media ?? [])
    .flatMap((medium, i) => (medium.tracks ?? []).map((track) => {
      const position = blankToNull(track.number) ?? (track.position ? String(track.position) : null);
      const side = position?.match(/^([a-z]+)\d/i)?.[1]?.toUpperCase() ?? null;
      return { disc: medium.position ?? i + 1, side, position, title: track.title, lengthMs: track.length ?? null };
    }))
    .slice(0, MAX_TRACKS);

// Who did what (#168), from the release's own relationships (album-wide),
// each recording's (that track) and each recording's work (the song's
// writers, on that track). Types with no role of ours are left out.
export type Role = 'performer' | 'producer' | 'engineer' | 'composer' | 'lyricist' | 'arranger' | 'conductor';
const roleOf = (r: MbRelation): { role: Role; detail: string | null } | null => {
  const attrs = (r.attributes ?? []).join(', ') || null;
  switch (r.type) {
    case 'instrument': case 'performer': return { role: 'performer', detail: attrs };
    case 'vocal': return { role: 'performer', detail: attrs ?? 'vocals' };
    case 'producer': return { role: 'producer', detail: attrs };
    case 'engineer': return { role: 'engineer', detail: attrs };
    case 'recording': case 'mix': case 'mastering': case 'sound': return { role: 'engineer', detail: r.type };
    case 'arranger': case 'conductor': case 'composer': case 'lyricist': return { role: r.type, detail: attrs };
    case 'writer': return { role: 'composer', detail: 'writer' };
    default: return null;
  }
};
const kindOf = (type: string | null | undefined): 'person' | 'group' | 'unknown' =>
  type === 'Person' ? 'person' : type && /^(group|orchestra|choir)$/i.test(type) ? 'group' : 'unknown';

export type ReleaseCredit = { musicbrainzId: string; role: Role; detail: string | null; creditedAs: string | null; track: number | null };
export type ReleasePerson = { musicbrainzId: string; name: string; kind: 'person' | 'group' | 'unknown' };

// A producer, engineer, arranger or conductor on every track is one album-wide
// credit, and an album-wide credit drops the same one on each track; performers
// stay per track, which is how the album page tells who sits a track out.
export const settleCredits = <C extends { role: Role; detail: string | null; track: number | null }>(
  raw: C[], personOf: (credit: C) => string, trackCount: number,
): C[] => {
  const key = (c: C) => [personOf(c), c.role, c.detail ?? ''].join('\u0000');
  const albumWide = new Set(raw.filter((c) => c.track === null).map(key));
  const onTracks = new Map<string, Set<number>>();
  for (const c of raw) if (c.track !== null) onTracks.set(key(c), (onTracks.get(key(c)) ?? new Set()).add(c.track));
  const collapse = new Set<Role>(['producer', 'engineer', 'arranger', 'conductor']);
  const credits: C[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    const k = key(c);
    const everyTrack = trackCount > 0 && onTracks.get(k)?.size === trackCount;
    const credit = c.track !== null && (albumWide.has(k) || (collapse.has(c.role) && everyTrack)) ? { ...c, track: null } : c;
    const at = `${k}\u0000${credit.track}`;
    if (seen.has(at)) continue;
    seen.add(at);
    credits.push(credit);
  }
  return credits;
};

// Track indexes count tracksOf's list, so a credit on a track past MAX_TRACKS
// goes with it.
export const creditsOf = (release: MbRelease): { people: ReleasePerson[]; credits: ReleaseCredit[] } => {
  const people = new Map<string, ReleasePerson>();
  const raw: ReleaseCredit[] = [];
  const add = (r: MbRelation, track: number | null) => {
    if (r['target-type'] !== 'artist' || !r.artist) return;
    const mapped = roleOf(r);
    if (!mapped) return;
    const { id, name, type } = r.artist;
    if (!people.has(id)) people.set(id, { musicbrainzId: id, name, kind: kindOf(type) });
    const printed = r['target-credit']?.trim();
    raw.push({ musicbrainzId: id, ...mapped, creditedAs: printed && printed !== name ? printed : null, track });
  };
  for (const r of release.relations ?? []) add(r, null);
  const tracks = (release.media ?? []).flatMap((m) => m.tracks ?? []).slice(0, MAX_TRACKS);
  tracks.forEach((t, i) => {
    for (const r of t.recording?.relations ?? []) {
      if (r['target-type'] === 'work') for (const w of r.work?.relations ?? []) add(w, i);
      else add(r, i);
    }
  });

  return { people: [...people.values()], credits: settleCredits(raw, (c) => c.musicbrainzId, tracks.length) };
};

// Ours for a source's artist (#168, Discogs since #169): the one with its id,
// else one with the same name and no id there yet, offered on the confirm
// screen, never assumed. A same-name artist with another id is not a match.
export const matchArtist = <S extends 'musicbrainz' | 'discogs'>(source: S, id: string, name: string, artists: ArtistRow[]) => {
  const idOf = (a: ArtistRow) => (source === 'discogs' ? a.discogsId : a.musicbrainzId);
  // `kind` is ours, so adopting a name match never overwrites one someone set.
  const byId = artists.find((a) => idOf(a) === id);
  if (byId) return { id: byId.id, name: byId.name, kind: byId.kind ?? 'unknown', by: source };
  const byName = artists.find((a) => !idOf(a) && sameName(a.name, name));
  return byName ? { id: byName.id, name: byName.name, kind: byName.kind ?? 'unknown', by: 'name' as const } : null;
};

// The same pressing on Discogs, when MusicBrainz links exactly one (#169). A
// link to a master is left out: it stands for every pressing, not this one.
export const discogsLinkOf = (release: MbRelease): string | null => {
  const ids = new Set((release.relations ?? []).flatMap((r) => {
    if (r.type !== 'discogs' || r.ended) return [];
    const id = r.url?.resource.match(/^https?:\/\/(?:www\.)?discogs\.com\/(?:[^/]+\/)?release\/([1-9]\d{0,9})(?!\d)/i)?.[1];
    return id ? [id] : [];
  }));
  return ids.size === 1 ? [...ids][0]! : null;
};

export const toReleaseFields = (release: MbRelease, labels: Row[], artists: ArtistRow[], personnelSkipped = false) => {
  const { people, credits } = personnelSkipped ? { people: [], credits: [] } : creditsOf(release);
  const [firstLabel] = labelsOf(release);
  return {
    source: 'musicbrainz' as const,
    musicbrainzReleaseId: release.id,
    title: release.title,
    artistCredit: creditLine(release['artist-credit']),
    year: yearOf(release.date),
    format: albumFormat(release.media ?? []),
    genre: topGenre(release),
    barcode: blankToNull(release.barcode),
    catalogNumber: firstLabel?.catalogNumber ?? null,
    label: firstLabel
      ? { name: firstLabel.name, match: labels.find((l) => sameName(l.name, firstLabel.name)) ?? null }
      : null,
    // One entry per credited artist. The printed credit and MusicBrainz's own
    // name can differ ("and" vs "&"); either one matching ours is a match.
    artists: (release['artist-credit'] ?? []).map((credit) => ({
      name: credit.artist.name,
      creditedAs: credit.name,
      musicbrainzId: credit.artist.id,
      match: artists.find((a) => sameName(a.name, credit.artist.name) || sameName(a.name, credit.name)) ?? null,
    })),
    coverImageUrl: release['cover-art-archive']?.front ? `${COVER}/${release.id}/front-500` : null,
    tracks: tracksOf(release),
    people: people.map((p) => ({ ...p, match: matchArtist('musicbrainz', p.musicbrainzId, p.name, artists) })),
    credits,
    // The personnel wasn't read (#168): the full read failed and the release
    // was read again without it. The confirm screen says so.
    personnelSkipped,
  };
};
export type ReleaseFields = ReturnType<typeof toReleaseFields>;

export type SearchInput = { labelName?: string; catalogNumber?: string; barcode?: string; artist?: string; title?: string };
export type SearchedBy = 'catalog-number' | 'barcode' | 'artist-title';

// Tried in order until one finds something: label + catalog number pins an
// edition, a barcode nearly does, artist + title is the broad fallback. Each
// attempt is one call out, so at most three. Both sources search this way.
export const searchInOrder = async <C>(input: SearchInput, find: (by: SearchedBy) => Promise<C[]>): Promise<{ searchedBy: SearchedBy | null; candidates: C[] }> => {
  const attempts: SearchedBy[] = [];
  if (input.catalogNumber) attempts.push('catalog-number');
  if (input.barcode) attempts.push('barcode');
  if (input.title) attempts.push('artist-title');
  for (const searchedBy of attempts) {
    const candidates = await find(searchedBy);
    if (candidates.length) return { searchedBy, candidates };
  }
  return { searchedBy: null, candidates: [] };
};

export const searchReleasesService = (input: SearchInput) =>
  searchInOrder<Candidate>(input, async (by) => {
    const fields: Record<SearchedBy, Record<string, string | undefined>> = {
      'catalog-number': { catno: input.catalogNumber, label: input.labelName },
      'barcode': { barcode: input.barcode },
      'artist-title': { release: input.title, artist: input.artist },
    };
    const body = (await musicbrainz().get('release', { query: luceneQuery(fields[by]), limit: SEARCH_LIMIT })) as
      | { releases?: MbRelease[] }
      | null;
    return (body?.releases ?? []).map(toCandidate);
  });

const BASE_INC = 'artist-credits+labels+release-groups+media+genres+recordings+url-rels';
const PERSONNEL_INC = '+artist-rels+recording-level-rels+work-rels+work-level-rels';

// The relationship includes (#168) make a much heavier read. When it fails
// upstream (a timeout, a 5xx), the release is read once more without them, so
// the fields and tracks still come; a busy queue would refuse that too, so it
// isn't retried.
const readRelease = async (musicbrainzReleaseId: string) => {
  const read = (inc: string) => musicbrainz().get(`release/${musicbrainzReleaseId}`, { inc }) as Promise<MbRelease | null>;
  try {
    return { release: await read(BASE_INC + PERSONNEL_INC), personnelSkipped: false };
  } catch (error) {
    if (!(error instanceof UpstreamError) || /busy/i.test(error.message)) throw error;
    console.warn('[lookup] release read with personnel failed; reading without it:', error.name);
    return { release: await read(BASE_INC), personnelSkipped: true };
  }
};

// Prisma's insensitive `equals` is ILIKE, where `_` and `%` are wildcards: a
// prefilter only, and the mapping decides the match exactly.
export const insensitive = (names: string[]) => names.map((name) => ({ name: { equals: name, mode: 'insensitive' as const } }));

const artistsLike = (names: string[], musicbrainzIds: string[]) =>
  prisma.artist.findMany({
    where: { OR: [...insensitive(names), { musicbrainzId: { in: musicbrainzIds } }] },
    select: { id: true, name: true, musicbrainzId: true, kind: true },
  });

// `null` when MusicBrainz has no such release.
export const getReleaseService = async (musicbrainzReleaseId: string) => {
  const { release, personnelSkipped } = await readRelease(musicbrainzReleaseId);
  if (!release) return null;

  const labelNames = labelsOf(release).map((l) => l.name);
  const { people } = creditsOf(release);
  const artistNames = [...(release['artist-credit'] ?? []).flatMap((c) => [c.name, c.artist.name]), ...people.map((p) => p.name)];
  const musicbrainzIds = people.map((p) => p.musicbrainzId);
  const [labels, artists] = await Promise.all([
    labelNames.length ? prisma.label.findMany({ where: { OR: insensitive(labelNames) }, select: { id: true, name: true } }) : [],
    artistNames.length ? artistsLike(artistNames, musicbrainzIds) : [],
  ]);
  return {
    ...toReleaseFields(release, labels, artists, personnelSkipped),
    // Nothing to follow it with on a server with no Discogs token.
    linkedDiscogsId: discogs() ? discogsLinkOf(release) : null,
  };
};

// A group's own members (#170); `forward` would be a band it is in.
const memberRelations = (artist: MbArtist) =>
  (artist.relations ?? []).flatMap((r) =>
    r.type === 'member of band' && r['target-type'] === 'artist' && r.direction === 'backward' && r.artist ? [{ ...r, artist: r.artist }] : []);

// Who is in a group (#170), one per stint, dated ones first. `eponymous` (the
// band is named after them) is about the name, not what they play. An end
// before its begin is dropped: the artist write would refuse the whole list.
export const toGroupMembers = (artist: MbArtist, artists: ArtistRow[]) => {
  const stints = memberRelations(artist)
    .map((r) => {
      const { id, name, type } = r.artist;
      const beginYear = yearOf(r.begin);
      const endYear = yearOf(r.end);
      return {
        musicbrainzId: id,
        name,
        kind: kindOf(type),
        beginYear,
        endYear: beginYear !== null && endYear !== null && endYear < beginYear ? null : endYear,
        detail: (r.attributes ?? []).filter((a) => a !== 'eponymous').join(', ') || null,
        match: matchArtist('musicbrainz', id, name, artists),
      };
    })
    .sort((a, b) => (a.beginYear ?? 10_000) - (b.beginYear ?? 10_000))
    .slice(0, MAX_MEMBERS);
  // Two different people with the name of one artist of ours: it can't be both,
  // and nothing here says which, so it is offered for neither.
  const claimed = (matchId: string) => new Set(stints.filter((s) => s.match?.id === matchId).map((s) => s.musicbrainzId)).size;
  return {
    musicbrainzId: artist.id,
    name: artist.name,
    members: stints.map((s) => (s.match?.by === 'name' && claimed(s.match.id) > 1 ? { ...s, match: null } : s)),
  };
};

// `null` when MusicBrainz has no such artist.
export const getGroupMembersService = async (musicbrainzId: string) => {
  const artist = (await musicbrainz().get(`artist/${musicbrainzId}`, { inc: 'artist-rels' })) as MbArtist | null;
  if (!artist) return null;
  const people = memberRelations(artist).map((r) => r.artist);
  const artists = people.length ? await artistsLike(people.map((p) => p.name), people.map((p) => p.id)) : [];
  return toGroupMembers(artist, artists);
};
