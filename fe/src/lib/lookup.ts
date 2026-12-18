import { formatTracks } from './tracks';
import type { Album, LookupRelease, LookupSearchedBy, Track } from './types';

/**
 * The MusicBrainz lookup's pure halves (#16): what the search starts from, and
 * which incoming fields the confirm screen offers. Nothing here writes; the
 * user's ticked fields go through the ordinary album update.
 */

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

export type LookupField = 'title' | 'year' | 'format' | 'genre' | 'barcode' | 'catalogNumber' | 'label' | 'artists' | 'coverImageUrl' | 'tracks';
export type LookupRow = { key: LookupField; name: string; current: string; incoming: string; ticked: boolean; note?: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const names = (list: { name: string }[]) => list.map((a) => a.name).join(', ');

/**
 * One row per field MusicBrainz has a value for that differs from the album's.
 * A row starts ticked only when the album has nothing there: filling a blank
 * is safe, replacing what someone typed is a choice.
 */
export function lookupRows(album: Album & { tracks?: Track[] }, release: LookupRelease): LookupRow[] {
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
  return rows;
}

export function searchedByText(by: LookupSearchedBy | null): string {
  if (by === 'catalog-number') return 'by catalog number';
  if (by === 'barcode') return 'by barcode';
  if (by === 'artist-title') return 'by artist and title';
  return '';
}
