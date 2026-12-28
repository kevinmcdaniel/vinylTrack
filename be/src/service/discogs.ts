// discogs.ts - Discogs releases as candidates and album fields (#169), in the
// same shapes as MusicBrainz's (lookup.ts), so one confirm screen serves both.
//
// The lookup only reads. Discogs' catalogue facts are CC0, so a confirmed
// match keeps them; its images are not, so none is ever passed on.
import { prisma } from '../database.js';
import { NotFoundError } from '../common/errorHandler.js';
import { catalogKey } from '../common/catalog.js';
import { MAX_TRACKS } from '../common/fields.js';
import { discogs } from '../common/discogs.js';
import { discogsCreditsOf, matchDiscogsPeople, type DiscogsCreditArtist } from './discogsCredits.js';
import { blankToNull, insensitive, sameName, searchInOrder, type ArtistRow, type Row, type SearchedBy, type SearchInput } from './lookup.js';

const SEARCH_LIMIT = '10';

// The parts of Discogs' JSON we read. All but the id and title are optional.
export type DiscogsResult = {
  id: number; title: string; year?: string; country?: string; format?: string[]; label?: string[]; catno?: string;
};
export type DiscogsTrack = {
  position?: string; type_?: string; title: string; duration?: string; sub_tracks?: DiscogsTrack[]; extraartists?: DiscogsCreditArtist[];
};
export type DiscogsRelease = {
  id: number;
  title: string;
  year?: number;
  artists?: { id?: number; name: string; anv?: string; join?: string }[];
  labels?: { name: string; catno?: string }[];
  formats?: { name: string; qty?: string; descriptions?: string[] }[];
  genres?: string[];
  styles?: string[];
  identifiers?: { type: string; value: string; description?: string }[];
  tracklist?: DiscogsTrack[];
  extraartists?: DiscogsCreditArtist[];
};

// Discogs numbers people and labels that share a name: `Jazz Messengers (2)`.
export const plainName = (name: string) => name.replace(/\s\(\d+\)$/, '').trim();
// Discogs writes `none` for a release with no catalog number.
const catalogNumberOf = (value: string | undefined) => (value?.trim().toLowerCase() === 'none' ? null : blankToNull(value));

// A release can list its number twice, short and as printed: `4003`, then
// `BLP 4003`. The fullest form of the first, on the same label, is the one kept.
const fullestNumber = (labels: DiscogsRelease['labels'] = []) => {
  const [first, ...rest] = labels;
  const number = catalogNumberOf(first?.catno);
  if (!first || !number) return null;
  const key = (n: string) => catalogKey(n) ?? '';
  return rest
    .filter((l) => sameName(l.name, first.name))
    .map((l) => catalogNumberOf(l.catno) ?? '')
    .reduce((best, n) => (key(n) !== key(best) && key(n).endsWith(key(best)) ? n : best), number);
};

// A search result's title is `Artist - Title`, its artists marked `*` when
// credited under another name.
export const toDiscogsCandidate = (result: DiscogsResult) => {
  const at = result.title.indexOf(' - ');
  const artists = at < 0 ? '' : result.title.slice(0, at);
  const [label] = result.label ?? [];
  return {
    source: 'discogs' as const,
    discogsReleaseId: String(result.id),
    title: at < 0 ? result.title : result.title.slice(at + 3),
    artistCredit: artists.replace(/\*/g, '').replace(/\s\(\d+\)(?=$|[\s,])/g, '').trim(),
    date: blankToNull(result.year),
    country: blankToNull(result.country),
    format: [...new Set(result.format ?? [])].join(', ') || null,
    // The other names in the list are pressing plants and the like.
    labels: label ? [{ name: plainName(label), catalogNumber: catalogNumberOf(result.catno) }] : [],
    // The list mixes barcodes with etchings, and has no track count.
    barcode: null,
    trackCount: null,
    coverThumbUrl: null,
  };
};
export type DiscogsCandidate = ReturnType<typeof toDiscogsCandidate>;

// What Discogs calls the box, beside what's in it.
const CONTAINER = /^(box set|all media)$/i;

// Our format vocabulary, as albumFormat does for MusicBrainz.
export const discogsFormat = (formats: DiscogsRelease['formats'] = []): string | null => {
  const format = formats.find((f) => !CONTAINER.test(f.name)) ?? formats[0];
  if (!format) return null;
  const has = (text: string) => (format.descriptions ?? []).some((d) => d.toLowerCase() === text);
  switch (format.name.toLowerCase()) {
    case 'shellac': return '78';
    case 'vinyl':
      if (has('78 rpm')) return '78';
      if (has('7"')) return '45';
      return has('10"') ? '10" Vinyl' : 'LP';
    case 'cd': return 'CD';
    case 'cassette': return 'cassette';
    case 'file': return has('mp3') ? 'mp3' : has('flac') ? 'flac' : format.name;
    default: return format.name;
  }
};

const lengthOf = (duration: string | undefined) => {
  const parts = duration?.trim().match(/^(?:(\d+):)?(\d+):(\d{2})$/);
  return parts ? ((Number(parts[1] ?? 0) * 60 + Number(parts[2])) * 60 + Number(parts[3])) * 1000 : null;
};

// `A1`, `3`, `A`, or with the disc in front: `2-3`, `CD2-11`, or
// `2.3` in a set of several (elsewhere a dot can mean a part). A position the
// track-list text can't read back (`B1a`, `DVD`) is left out rather than
// ending up in the title; its side is kept.
const placeOf = (raw: string | undefined, manyDiscs: boolean) => {
  const text = raw?.trim() ?? '';
  const onDisc = text.match(manyDiscs ? /^(?:cd|lp)?(\d{1,2})[-.](.+)$/i : /^(?:cd|lp)?(\d{1,2})-(.+)$/i);
  const rest = onDisc ? onDisc[2]! : text;
  return {
    disc: Math.max(1, Number(onDisc?.[1] ?? 1)),
    side: rest.match(/^([a-z]{1,2})(?:\d|$)/i)?.[1]!.toUpperCase() ?? null,
    position: /^([a-z]{0,2}\d{1,3}|[a-h])$/i.test(rest) ? rest : null,
  };
};

// The track list: headings go, and an index (a suite) becomes its parts,
// unless the index itself is what has the position. Each track keeps what the
// credits need (discogsCredits.ts): its positions as printed, and who is
// credited on it, a suite's people on every part.
export const flattenTracks = (list: DiscogsTrack[] = [], formats: DiscogsRelease['formats'] = []) => {
  const manyDiscs = formats.some((f) => !CONTAINER.test(f.name) && Number(f.qty) > 1);
  const entry = (from: DiscogsTrack[], t: DiscogsTrack, within = '') => ({
    positions: from.flatMap((x) => blankToNull(x.position) ?? []),
    extraartists: from.flatMap((x) => x.extraartists ?? []),
    track: { ...placeOf(t.position, manyDiscs), title: `${within}${t.title.trim()}`, lengthMs: lengthOf(t.duration) },
  });
  return list
    .flatMap((t) => {
      if (t.type_ === 'heading' || !t.title?.trim()) return [];
      const parts = (t.sub_tracks ?? []).filter((s) => s.title?.trim());
      return parts.length && !t.position?.trim()
        ? parts.map((s) => entry([t, s], s, `${t.title.trim()}: `))
        : [entry([t, ...parts], t)];
    })
    .slice(0, MAX_TRACKS);
};
export const discogsTracks = (list?: DiscogsTrack[], formats?: DiscogsRelease['formats']) => flattenTracks(list, formats).map((t) => t.track);

// What Discogs lists as etched in the run-out, one line each. Only ever a
// suggestion: a copy in hand can differ.
export const matrixRunoutOf = (release: DiscogsRelease) =>
  (release.identifiers ?? [])
    .filter((i) => /^matrix/i.test(i.type) && i.value?.trim())
    .map((i) => [i.description?.trim(), i.value.trim()].filter(Boolean).join(': '))
    .join('\n') || null;

const creditLine = (artists: DiscogsRelease['artists'] = []) =>
  artists.map((a, i) => {
    const join = i < artists.length - 1 ? a.join?.trim() || ',' : '';
    return `${plainName(a.anv || a.name)}${join === ',' ? ', ' : join ? ` ${join} ` : ''}`;
  }).join('').trim();

export const toDiscogsFields = (release: DiscogsRelease, labels: Row[], artists: ArtistRow[]) => {
  const { people, credits, leftOut } = discogsCreditsOf(release);
  const [firstLabel] = release.labels ?? [];
  const labelName = firstLabel && plainName(firstLabel.name);
  return {
    source: 'discogs' as const,
    discogsReleaseId: String(release.id),
    title: release.title,
    artistCredit: creditLine(release.artists),
    year: release.year || null, // 0 = unknown
    format: discogsFormat(release.formats),
    genre: [...new Set([...(release.genres ?? []), ...(release.styles ?? [])])].join(' / ') || null,
    barcode: blankToNull(release.identifiers?.find((i) => i.type === 'Barcode')?.value),
    catalogNumber: fullestNumber(release.labels),
    label: labelName ? { name: labelName, match: labels.find((l) => sameName(l.name, labelName)) ?? null } : null,
    artists: (release.artists ?? []).map((a) => {
      const name = plainName(a.name);
      const creditedAs = plainName(a.anv || a.name);
      const id = a.id ? String(a.id) : undefined;
      // By id first; a same-name artist of ours with another id is someone else.
      const match = artists.find((ours) => id && ours.discogsId === id)
        ?? artists.find((ours) => !(id && ours.discogsId) && (sameName(ours.name, name) || sameName(ours.name, creditedAs)));
      return { name, creditedAs, ...(id ? { discogsId: id } : {}), match: match ? { id: match.id, name: match.name } : null };
    }),
    coverImageUrl: null,
    tracks: discogsTracks(release.tracklist, release.formats),
    matrixRunout: matrixRunoutOf(release),
    people: matchDiscogsPeople(people, artists),
    credits,
    creditsLeftOut: leftOut,
  };
};

const client = () => {
  const found = discogs();
  if (!found) throw new NotFoundError('Discogs lookup is not set up here.');
  return found;
};

export const lookupSourcesService = () => ({ musicbrainz: true, discogs: discogs() !== null });

export const searchDiscogsService = (input: SearchInput) => {
  const from = client();
  return searchInOrder<DiscogsCandidate>(input, async (by) => {
    const fields: Record<SearchedBy, Record<string, string | undefined>> = {
      'catalog-number': { catno: input.catalogNumber, label: input.labelName },
      // Ours is kept as printed; Discogs matches on the digits.
      'barcode': { barcode: input.barcode?.replace(/[\s-]/g, '') },
      'artist-title': { release_title: input.title, artist: input.artist },
    };
    const sent = Object.entries(fields[by]).filter((f): f is [string, string] => !!f[1]);
    const body = (await from.get('database/search', { type: 'release', per_page: SEARCH_LIMIT, ...Object.fromEntries(sent) })) as
      | { results?: DiscogsResult[] }
      | null;
    return (body?.results ?? []).map(toDiscogsCandidate);
  });
};

// `null` when Discogs has no such release.
export const getDiscogsReleaseService = async (discogsReleaseId: string) => {
  const release = (await client().get(`releases/${discogsReleaseId}`)) as DiscogsRelease | null;
  if (!release) return null;
  const labelNames = (release.labels ?? []).slice(0, 1).map((l) => plainName(l.name));
  const { people } = discogsCreditsOf(release);
  const discogsIds = [...(release.artists ?? []).flatMap((a) => (a.id ? String(a.id) : [])), ...people.map((p) => p.discogsId)];
  const artistNames = [...(release.artists ?? []).flatMap((a) => [plainName(a.name), plainName(a.anv || a.name)]), ...people.map((p) => p.name)];
  const [labels, artists] = await Promise.all([
    labelNames.length ? prisma.label.findMany({ where: { OR: insensitive(labelNames) }, select: { id: true, name: true } }) : [],
    artistNames.length
      ? prisma.artist.findMany({
        where: { OR: [...insensitive(artistNames), { discogsId: { in: discogsIds } }] },
        select: { id: true, name: true, discogsId: true, kind: true },
      })
      : [],
  ]);
  return toDiscogsFields(release, labels, artists);
};
