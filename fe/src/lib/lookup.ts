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

export type LookupField = 'title' | 'year' | 'format' | 'genre' | 'barcode' | 'catalogNumber' | 'label' | 'artists' | 'coverImageUrl' | 'tracks' | 'credits';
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
