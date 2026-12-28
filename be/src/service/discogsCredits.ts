// discogsCredits.ts - who played on a Discogs release (#169), as our credits.
//
// Discogs writes them as text: several roles in one line, each with its own
// wording in brackets (`Bass [Fender], Written-By`), and the tracks as a list
// of positions and ranges (`A1 to A3, B2`).
import { matchArtist, settleCredits, type ArtistRow, type Role } from './lookup.js';
import { flattenTracks, plainName, type DiscogsRelease } from './discogs.js';

export type DiscogsCreditArtist = { id?: number; name: string; anv?: string; role?: string; tracks?: string };
export type DiscogsPerson = { discogsId: string; name: string; kind: 'unknown' };
export type DiscogsCredit = { discogsId: string; role: Role; detail: string | null; creditedAs: string | null; track: number | null };
type RoleDetail = { role: Role; detail: string | null };

// The credits with a role of ours, in the words the MusicBrainz import uses.
const JOBS: Record<string, [Role, string | null]> = {
  'producer': ['producer', null], 'co-producer': ['producer', 'co-producer'], 'executive-producer': ['producer', 'executive producer'],
  'executive producer': ['producer', 'executive producer'], 'compilation producer': ['producer', 'compilation producer'],
  'reissue producer': ['producer', 'reissue producer'],
  'engineer': ['engineer', null], 'recorded by': ['engineer', 'recording'], 'mixed by': ['engineer', 'mix'],
  'mastered by': ['engineer', 'mastering'], 'remastered by': ['engineer', 'remastering'], 'lacquer cut by': ['engineer', 'lacquer cut'],
  'overdubbed by': ['engineer', 'overdubs'],
  'written-by': ['composer', 'writer'], 'written by': ['composer', 'writer'], 'songwriter': ['composer', 'writer'],
  'composed by': ['composer', null], 'music by': ['composer', null], 'score': ['composer', null],
  'lyrics by': ['lyricist', null], 'words by': ['lyricist', null], 'libretto by': ['lyricist', 'libretto'],
  'arranged by': ['arranger', null], 'orchestrated by': ['arranger', 'orchestration'],
  'conductor': ['conductor', null],
};
// They played, but not what.
const GENERIC = new Set(['performer', 'soloist', 'leader', 'featuring', 'guest', 'musician', 'band', 'ensemble', 'orchestra']);
// Everything else on https://www.discogs.com/help/creditslist outside its
// Vocals and Instruments headings, except the many ending in `By`. Left as a
// list of what to skip, so an instrument we've never heard of still counts.
const NOT_PLAYING = new Set(`
  a&r, administrator, advisor, animation, announcer, art direction, artwork, assemblage, author, authoring, beats, booking,
  booklet editor, calligraphy, camera operator, cgi artist, choreography, chorus master, cinematographer, commentator, concept,
  consultant, contractor, coordinator, copyist, costume designer, cover, creative director, crew, daw, design, design concept,
  desk-top publishing, dialog, director of photography, dj mix, dramaturge, drawing, editor, equipment, field recording,
  film director, film editor, film producer, film technician, gaffer, graphic design, graphics, grip, hair, illustration,
  image editor, instrument builder, interviewee, interviewer, lathe designer, layout, legal, lettering, lighting,
  lighting director, liner notes, lithography, logo, luthier, make-up, management, marketing, merchandising, model,
  music consultant, music director, music librarian, musical assistance, other, painting, photography, post production,
  presenter, product manager, production manager, project manager, promotion, proofreader, public relations, realization,
  recording supervisor, remix, repetiteur, research, restoration, scenographer, score editor, screen printing, screenwriter,
  set designer, sleeve, sleeve notes, sound designer, stage manager, stylist, tape op, technician, tour manager, tuner,
  typography, video director, video editor, video producer, video technician, videography, vj, vocal coach
`.split(',').map((s) => s.trim()));

// `Tenor Sax` for `Tenor Saxophone` says nothing new.
const saysTheSame = (wording: string, name: string) => {
  const words = name.toLowerCase().split(/\s+/);
  return wording.toLowerCase().split(/\s+/).every((w) => words.some((n) => n.startsWith(w)));
};

export const discogsRoles = (text: string | undefined): RoleDetail[] => {
  const roles: RoleDetail[] = [];
  let generic = false;
  // Commas inside brackets belong to the wording.
  for (const part of (text ?? '').match(/(?:[^,[]|\[[^\]]*\]?)+/g) ?? []) {
    const [, name = '', wording = ''] = part.trim().match(/^([^[]*?)\s*(?:\[([^\]]*)\]?.*)?$/) ?? [];
    const key = name.toLowerCase();
    const job = JOBS[key];
    if (!key) continue;
    if (job) roles.push({ role: job[0], detail: [job[1], wording.trim().toLowerCase()].filter(Boolean).join(', ') || null });
    else if (GENERIC.has(key)) {
      if (wording.trim()) roles.push({ role: 'performer', detail: wording.trim().toLowerCase() });
      else generic = true;
    } else if (!NOT_PLAYING.has(key) && !/ by( \(.*\))?$/.test(key)) {
      roles.push({ role: 'performer', detail: wording.trim() && !saysTheSame(wording.trim(), name) ? `${key} (${wording.trim()})` : key });
    }
  }
  if (generic && !roles.some((r) => r.role === 'performer')) roles.push({ role: 'performer', detail: null });
  return roles;
};

// The tracks a credit's text names, as indexes into the track list, given
// each track's printed positions. A bare `B1` is also its parts (`B1.1`), and
// `A` its side. `missed`: it named something that isn't in the list.
export const tracksNamed = (text: string, positions: string[][]): { at: number[]; missed: boolean } => {
  const clean = (s: string) => s.trim().toLowerCase();
  const matching = (test: (position: string) => boolean) => positions.flatMap((p, i) => (p.some((x) => test(clean(x))) ? [i] : []));
  const find = (word: string) => {
    const exact = matching((p) => p === word);
    if (exact.length) return exact;
    const next = /\d$/.test(word) ? /^[a-z.-]/ : /^\d/;
    return matching((p) => p.startsWith(word) && next.test(p.slice(word.length)));
  };
  const words = clean(text).split(/[\s,;&]+/).filter((w) => w && w !== 'and');
  const at = new Set<number>();
  let missed = false;
  for (let i = 0; i < words.length; i += 1) {
    const from = find(words[i]!);
    const isRange = words[i + 1] === 'to' && words[i + 2] !== undefined;
    const until = isRange ? find(words[i + 2]!) : from;
    if (isRange) i += 2;
    const [first] = from;
    const last = until.at(-1);
    if (first === undefined || last === undefined || last < first) missed = true;
    else if (isRange) for (let t = first; t <= last; t += 1) at.add(t);
    else for (const t of from) at.add(t);
  }
  return { at: [...at].sort((a, b) => a - b), missed };
};

// Track indexes count discogsTracks' list. `leftOut`: credits naming a track
// that list doesn't have, which are left off it rather than put on the album.
export const discogsCreditsOf = (release: DiscogsRelease): { people: DiscogsPerson[]; credits: DiscogsCredit[]; leftOut: number } => {
  const tracks = flattenTracks(release.tracklist, release.formats);
  const positions = tracks.map((t) => t.positions);
  const people = new Map<string, DiscogsPerson>();
  const raw: DiscogsCredit[] = [];
  let leftOut = 0;
  const add = (artist: DiscogsCreditArtist, on: (number | null)[]) => {
    const name = plainName(artist.name);
    if (!artist.id || /^(unknown artist|no artist|various)$/i.test(name)) return;
    const discogsId = String(artist.id);
    const printed = artist.anv ? plainName(artist.anv) : '';
    for (const role of discogsRoles(artist.role)) {
      for (const track of on) {
        if (!people.has(discogsId)) people.set(discogsId, { discogsId, name, kind: 'unknown' });
        raw.push({ discogsId, ...role, creditedAs: printed && printed !== name ? printed : null, track });
      }
    }
  };
  for (const artist of release.extraartists ?? []) {
    if (!artist.tracks?.trim()) { add(artist, [null]); continue; }
    const { at, missed } = tracksNamed(artist.tracks, positions);
    if (missed && artist.id && discogsRoles(artist.role).length) leftOut += 1;
    add(artist, at);
  }
  tracks.forEach((t, i) => t.extraartists.forEach((artist) => add(artist, [i])));
  return { people: [...people.values()], credits: settleCredits(raw, (c) => c.discogsId, tracks.length), leftOut };
};

// Two people with the name of one artist of ours: it can't be both, and
// nothing here says which, so it is offered for neither.
export const matchDiscogsPeople = (people: DiscogsPerson[], artists: ArtistRow[]) => {
  const matched = people.map((p) => ({ ...p, match: matchArtist('discogs', p.discogsId, p.name, artists) }));
  return matched.map((p) =>
    (p.match?.by === 'name' && matched.filter((o) => o.match?.id === p.match!.id).length > 1 ? { ...p, match: null } : p));
};
