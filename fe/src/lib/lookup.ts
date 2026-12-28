import { formatTracks } from './tracks';
import type { Album, Credit, LookupCandidate, LookupRelease, LookupSearchedBy, LookupSource, PersonRef, Track } from './types';

/**
 * The lookup's pure halves (#16; Discogs since #169): what the search starts from, and
 * which incoming fields the confirm screen offers. Nothing here writes; the
 * user's ticked fields go through the ordinary album update.
 */

export const SOURCE_NAMES: Record<LookupSource, string> = { musicbrainz: 'MusicBrainz', discogs: 'Discogs' };

/** A Discogs release is a number and a MusicBrainz one a uuid, so an id says whose it is. */
export const isDiscogsId = (id: string) => /^[1-9]\d{0,9}$/.test(id);
export const sourceOfRelease = (id: string): LookupSource => (isDiscogsId(id) ? 'discogs' : 'musicbrainz');
export const releasePath = (id: string) => `/lookup/${sourceOfRelease(id)}/release/${encodeURIComponent(id)}`;
export const releaseIdOf = (from: LookupCandidate | LookupRelease): string => from.discogsReleaseId ?? from.musicbrainzReleaseId;
export const discogsReleaseUrl = (id: string) => `https://www.discogs.com/release/${encodeURIComponent(id)}`;
/** A credited person's id at their source, and the field of ours that keeps it. */
export const personId = (person: PersonRef): string => person.discogsId ?? person.musicbrainzId;
export const artistIdField = (source: LookupSource) => (source === 'discogs' ? 'discogsId' : 'musicbrainzId');
/** The album or form field a source's release id goes in. */
export const releaseField = (source: LookupSource) => (source === 'discogs' ? 'discogsReleaseId' : 'musicbrainzReleaseId');

export type LookupQuery = { labelId: string; catalogNumber: string; barcode: string; artist: string; title: string };
type Params = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value.trim() : '');

/** The search form's values straight from the URL: a collection's lookup (add-copy) has no album to start from. */
export function lookupQueryFrom(params: Params): LookupQuery {
  return {
    labelId: one(params.labelId), catalogNumber: one(params.catalogNumber), barcode: one(params.barcode),
    artist: one(params.artist), title: one(params.title),
  };
}

/**
 * The search form's values: the album's own until the form has been sent
 * (`searched=1`), then exactly what was sent, so clearing a field sticks.
 */
export function lookupQuery(album: Album, params: Params): LookupQuery {
  if (one(params.searched) === '1') return lookupQueryFrom(params);
  return {
    labelId: album.labelId ?? '',
    catalogNumber: album.catalogNumber ?? '',
    barcode: album.barcode ?? '',
    artist: album.artists[0]?.name ?? '',
    title: album.title,
  };
}

export const canSearch = (q: LookupQuery) => !!(q.catalogNumber || q.barcode || q.title);

/** In the order the confirm screens list them. */
export const LOOKUP_FIELDS = ['title', 'year', 'format', 'genre', 'barcode', 'catalogNumber', 'label', 'artists', 'coverImageUrl', 'tracks', 'credits'] as const;
export type LookupField = (typeof LOOKUP_FIELDS)[number];
export type LookupRow = { key: LookupField; name: string; current: string; incoming: string; ticked: boolean; note?: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const names = (list: { name: string }[]) => list.map((a) => a.name).join(', ');

/**
 * One row per field the release has a value for that differs from the album's.
 * A row starts ticked only when the album has nothing there: filling a blank
 * is safe, replacing what someone typed is a choice.
 */
export function lookupRows(album: Album & { tracks?: Track[]; credits?: Credit[] }, release: LookupRelease): LookupRow[] {
  const rows: LookupRow[] = [];
  const add = (key: LookupField, name: string, current: string, incoming: string, note?: string) => {
    if (!incoming || same(current, incoming)) return;
    rows.push({ key, name, current, incoming, ticked: current === '', ...(note ? { note } : {}) });
  };

  add('title', 'Title', album.title, release.title);
  add('year', 'Year', album.year?.toString() ?? '', release.year?.toString() ?? '');
  add('format', 'Format', album.format ?? '', release.format ?? '');
  add('genre', 'Genre', album.genre ?? '', release.genre ?? '');
  add('barcode', 'Barcode', album.barcode ?? '', release.barcode ?? '');
  add('catalogNumber', 'Catalog number', album.catalogNumber ?? '', release.catalogNumber ?? '');

  const label = release.label;
  if (label && !(label.match && label.match.id === album.labelId)) {
    add('label', 'Label', album.label?.name ?? '', label.name, label.match ? `matches ${label.match.name}` : `will add ${label.name}`);
  }

  const incomingIds = release.artists.map((a) => a.match?.id);
  const sameArtists = incomingIds.every(Boolean)
    && incomingIds.length === album.artists.length
    && album.artists.every((a) => incomingIds.includes(a.id));
  if (release.artists.length && !sameArtists) {
    const matched = release.artists.filter((a) => a.match).map((a) => a.match!);
    const added = release.artists.filter((a) => !a.match);
    const note = [matched.length ? `matches ${names(matched)}` : '', added.length ? `will add ${names(added)}` : '']
      .filter(Boolean).join('; ');
    // Compared as a list, so a different line-up whose names read the same still shows.
    const current = names(album.artists);
    const incoming = names(release.artists);
    rows.push({ key: 'artists', name: 'Artists', current, incoming, ticked: current === '', note });
  }

  add('coverImageUrl', 'Cover', album.coverImageUrl ?? '', release.coverImageUrl ?? '');

  // The whole track list (#167), one row. Replacing tracks someone typed is
  // never silent: it starts unticked and says so.
  const ours = album.tracks ?? [];
  if (release.tracks.length && formatTracks(ours.map((t) => ({ ...t, notes: null }))) !== formatTracks(release.tracks.map((t) => ({ ...t, notes: null })))) {
    const count = (n: number) => (n === 1 ? '1 track' : `${n} tracks`);
    rows.push({
      key: 'tracks', name: 'Tracks', current: ours.length ? count(ours.length) : '', incoming: count(release.tracks.length),
      ticked: ours.length === 0, ...(ours.length ? { note: 'replaces all of yours' } : {}),
    });
  }

  // Who played on it (#168), one row: ticked over no credits, else it says it
  // replaces them. Left out when the album's already read the same.
  const theirs = release.credits ?? [];
  const mine = album.credits ?? [];
  if (theirs.length && !sameCredits(mine, ours, release)) {
    const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
    const added = (release.people ?? []).filter((p) => !p.match);
    const note = [added.length ? `will add ${added.length}: ${names(added)}` : '', mine.length ? 'replaces all of yours' : '']
      .filter(Boolean).join('; ');
    rows.push({
      key: 'credits', name: 'Personnel', current: mine.length ? plural(mine.length, 'credit') : '',
      incoming: `${plural(theirs.length, 'credit')} · ${plural((release.people ?? []).length, 'person').replace('persons', 'people')}`,
      ticked: mine.length === 0, ...(note ? { note } : {}),
    });
  }
  return rows;
}

export type LookupOption = { source: LookupSource; incoming: string; ticked: boolean; note?: string };
export type MergedRow = {
  key: LookupField; name: string; current: string; options: LookupOption[];
  /** The source that has what the album has, when only the other differs. */
  sameAs?: LookupSource;
  /** Both sources have the one value offered. */
  agreed?: true;
};

const has = (release: LookupRelease, key: LookupField) => {
  const value = release[key];
  return Array.isArray(value) ? value.length > 0 : !!value;
};
const trackText = (release: LookupRelease) => formatTracks(release.tracks.map((t) => ({ ...t, notes: null })));
// Straight and curly quotes, and a catalog number's or barcode's spacing, are not a disagreement.
const plain = (value: string) => value.trim().toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const agree = (key: LookupField, a: LookupRow, b: LookupRow, mb: LookupRelease, discogs: LookupRelease) => {
  // Each source's people carry its own ids, so one lot is never the other.
  if (key === 'credits') return false;
  if (key === 'tracks') return trackText(mb) === trackText(discogs);
  if (key === 'catalogNumber' || key === 'barcode') return a.incoming.replace(/[\s-]/g, '').toLowerCase() === b.incoming.replace(/[\s-]/g, '').toLowerCase();
  return plain(a.incoming) === plain(b.incoming);
};

/**
 * `lookupRows` for a release both sources have (#169). Where they agree, or
 * only one has a value, that is one option, ticked as usual. Where they differ
 * there are two and neither is ticked: whose wins is always the user's call.
 */
export function mergeRows(album: Album & { tracks?: Track[]; credits?: Credit[] }, mb: LookupRelease, discogs: LookupRelease): MergedRow[] {
  const theirs = { musicbrainz: lookupRows(album, mb), discogs: lookupRows(album, discogs) };
  return LOOKUP_FIELDS.flatMap((key): MergedRow[] => {
    const a = theirs.musicbrainz.find((r) => r.key === key);
    const b = theirs.discogs.find((r) => r.key === key);
    const row = a ?? b;
    if (!row) return [];
    const option = (source: LookupSource, r: LookupRow, ticked = r.ticked): LookupOption =>
      ({ source, incoming: r.incoming, ticked, ...(r.note ? { note: r.note } : {}) });
    const base = { key, name: row.name, current: row.current };
    if (a && b && !agree(key, a, b, mb, discogs)) return [{ ...base, options: [option('musicbrainz', a, false), option('discogs', b, false)] }];
    if (a) return [{ ...base, options: [option('musicbrainz', a)], ...(b ? { agreed: true as const } : {}), ...(!b && has(discogs, key) ? { sameAs: 'discogs' } : {}) }];
    return [{ ...base, options: [option('discogs', b!)], ...(has(mb, key) ? { sameAs: 'musicbrainz' } : {}) }];
  });
}

/** `?from=genre,tracks`: the fields to take from Discogs, unknown names dropped. */
export const parseFrom = (from: string): Set<LookupField> => {
  const asked = from.split(',');
  return new Set(LOOKUP_FIELDS.filter((key) => asked.includes(key)));
};

/**
 * One release out of two for add-copy (#169): MusicBrainz's, with the fields
 * the user picked from Discogs and any MusicBrainz has nothing for.
 */
export function pickRelease(mb: LookupRelease, discogs: LookupRelease, fromDiscogs: Set<LookupField>): LookupRelease {
  const of = <K extends LookupField>(key: K): LookupRelease[K] => (fromDiscogs.has(key) || !has(mb, key) ? discogs : mb)[key];
  return {
    ...mb,
    title: of('title'), year: of('year'), format: of('format'), genre: of('genre'), barcode: of('barcode'),
    catalogNumber: of('catalogNumber'), label: of('label'), artists: of('artists'), tracks: of('tracks'),
    matrixRunout: discogs.matrixRunout,
  };
}

// The album's credits and the release's, as name + role + detail + disc +
// track position, compared as sets.
function sameCredits(mine: Credit[], ourTracks: Track[], release: LookupRelease): boolean {
  if (mine.length !== release.credits.length) return false;
  const where = (t: { disc: number; position: string | null; title: string }) => `${t.disc}:${t.position ?? t.title}`;
  const at = new Map(ourTracks.map((t) => [t.id, where(t)]));
  const sig = (name: string, role: string, detail: string | null, where: string) => [name.trim().toLowerCase(), role, detail ?? '', where].join('|');
  const ours = new Set(mine.map((c) => sig(c.artist.name, c.role, c.detail, c.trackId ? at.get(c.trackId) ?? '?' : '')));
  const name = new Map(release.people.map((p) => [personId(p), p.match?.name ?? p.name]));
  return release.credits.every((c) => {
    const t = c.track === null ? undefined : release.tracks[c.track];
    return ours.has(sig(name.get(personId(c)) ?? '', c.role, c.detail, t ? where(t) : ''));
  });
}

/**
 * The release's credit track indexes on the list the album will have (#168):
 * the release's own when its tracks are applied, else the album's, found on
 * the same disc by position, then title. A track the album lacks refuses the lot, rather than
 * dropping someone's credit.
 */
export function placeCredits(
  tracks: (number | null)[],
  from: { disc: number; position: string | null; title: string }[],
  onto: { disc: number; position: string | null; title: string }[],
): { tracks: (number | null)[] } | { error: 'credits-tracks' } {
  if (from === onto) return { tracks };
  const norm = (v: string | null) => (v ?? '').trim().toLowerCase();
  const out: (number | null)[] = [];
  for (const i of tracks) {
    if (i === null) { out.push(null); continue; }
    const t = from[i];
    let at = t?.position ? onto.findIndex((o) => o.disc === t.disc && norm(o.position) === norm(t.position)) : -1;
    if (at < 0 && t) at = onto.findIndex((o) => o.disc === t.disc && norm(o.title) === norm(t.title));
    if (at < 0) return { error: 'credits-tracks' };
    out.push(at);
  }
  return { tracks: out };
}

export function searchedByText(by: LookupSearchedBy | null): string {
  if (by === 'catalog-number') return 'by catalog number';
  if (by === 'barcode') return 'by barcode';
  if (by === 'artist-title') return 'by artist and title';
  return '';
}
