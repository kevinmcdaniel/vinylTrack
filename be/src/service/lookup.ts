// lookup.ts - MusicBrainz releases as candidates and album fields (#16).
//
// The lookup only reads: it suggests values, and the user's confirmed choice
// goes through the ordinary album routes. Label and artists come back with the
// row of ours they match by name (ignoring case, compared in JS), or `null`
// when the confirm screen would have to offer to add one.
import { prisma } from '../database.js';
import { MAX_TRACKS } from '../common/fields.js';
import { luceneQuery, musicbrainz } from '../common/musicbrainz.js';

const COVER = 'https://coverartarchive.org/release';
const SEARCH_LIMIT = '10';

// The parts of MusicBrainz's release JSON we read. Everything is optional:
// MusicBrainz leaves out what it doesn't know.
export type MbArtistCredit = { name: string; joinphrase?: string; artist: { id: string; name: string } };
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
    tracks?: { number?: string; position?: number; title: string; length?: number | null }[];
  }[];
  'label-info'?: { 'catalog-number'?: string | null; label?: { id: string; name: string } }[];
  'artist-credit'?: MbArtistCredit[];
  'cover-art-archive'?: { front?: boolean };
  'release-group'?: { id: string; genres?: { name: string; count: number }[] };
};

type Row = { id: string; name: string };

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const blankToNull = (value: string | null | undefined) => value?.trim() || null;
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

export const toReleaseFields = (release: MbRelease, labels: Row[], artists: Row[]) => {
  const [firstLabel] = labelsOf(release);
  const year = Number.parseInt(release.date ?? '', 10);
  return {
    musicbrainzReleaseId: release.id,
    title: release.title,
    artistCredit: creditLine(release['artist-credit']),
    year: Number.isInteger(year) && year > 0 ? year : null,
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
  };
};
export type ReleaseFields = ReturnType<typeof toReleaseFields>;

export type SearchInput = { labelName?: string; catalogNumber?: string; barcode?: string; artist?: string; title?: string };
export type SearchedBy = 'catalog-number' | 'barcode' | 'artist-title';

// Tried in order until one finds something: label + catalog number pins an
// edition, a barcode nearly does, artist + title is the broad fallback. Each
// attempt is one MusicBrainz call, so at most three.
export const searchReleasesService = async (input: SearchInput) => {
  const attempts: [SearchedBy, Record<string, string | undefined>][] = [];
  if (input.catalogNumber) attempts.push(['catalog-number', { catno: input.catalogNumber, label: input.labelName }]);
  if (input.barcode) attempts.push(['barcode', { barcode: input.barcode }]);
  if (input.title) attempts.push(['artist-title', { release: input.title, artist: input.artist }]);

  for (const [searchedBy, fields] of attempts) {
    const body = (await musicbrainz().get('release', { query: luceneQuery(fields), limit: SEARCH_LIMIT })) as
      | { releases?: MbRelease[] }
      | null;
    const releases = body?.releases ?? [];
    if (releases.length) return { searchedBy, candidates: releases.map(toCandidate) };
  }
  return { searchedBy: null, candidates: [] as Candidate[] };
};

// `null` when MusicBrainz has no such release.
export const getReleaseService = async (musicbrainzReleaseId: string) => {
  const release = (await musicbrainz().get(`release/${musicbrainzReleaseId}`, {
    inc: 'artist-credits+labels+release-groups+media+genres+recordings',
  })) as MbRelease | null;
  if (!release) return null;

  const labelNames = labelsOf(release).map((l) => l.name);
  const artistNames = (release['artist-credit'] ?? []).flatMap((c) => [c.name, c.artist.name]);
  // Prisma's insensitive `equals` is ILIKE, where `_` and `%` are wildcards: a
  // prefilter only, and toReleaseFields decides the match exactly.
  const insensitive = (names: string[]) => names.map((name) => ({ name: { equals: name, mode: 'insensitive' as const } }));
  const [labels, artists] = await Promise.all([
    labelNames.length ? prisma.label.findMany({ where: { OR: insensitive(labelNames) }, select: { id: true, name: true } }) : [],
    artistNames.length ? prisma.artist.findMany({ where: { OR: insensitive(artistNames) }, select: { id: true, name: true } }) : [],
  ]);
  return toReleaseFields(release, labels, artists);
};
