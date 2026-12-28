// Track lists as text (#167): one track per line, `A1 Moanin' 9:35`, read in
// the server action so the album forms work before JS loads, and written back
// out to fill the same textarea. Lenient on purpose: a refused save comes back
// with the form empty, so the only refusals are a line with no title and more
// tracks than an album write takes.

import type { Track } from './types';

export type TrackInput = { disc: number; side: string | null; position: string | null; title: string; lengthMs: number | null; notes: string | null };
export type ParsedTracks = { tracks: TrackInput[]; error?: never; line?: never } | { error: 'no-title' | 'too-many'; line: number; tracks?: never };

export const MAX_TRACKS = 200;

const DISC = /^(?:disc|cd)\s*(\d{1,2})$/i;
// A1, B12, 1, 12, AA1 (a double album's later sides), with an optional dot.
const POSITION = /^([a-z]{1,2})?(\d{1,3})\.?$/i;
// A single's side, `A`, written `A.` so a title starting with the word "A" isn't one (#169).
const SIDE_ONLY = /^([a-h])\.$/i;
const LENGTH = /^\(?(?:(\d{1,2}):)?(\d{1,3}):(\d{2})\)?$/;
const DASH = /^[-–—]$/;

const toMs = (h: string | undefined, m: string, s: string) => ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000;

export function parseTracks(text: string): ParsedTracks {
  const tracks: TrackInput[] = [];
  let disc = 1;
  const lines = text.split(/\r?\n/);
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const discLine = line.match(DISC);
    if (discLine) {
      disc = Math.max(1, Number(discLine[1]));
      continue;
    }
    const bar = line.indexOf(' | ');
    const notes = bar >= 0 ? line.slice(bar + 3).trim() || null : null;
    const words = (bar >= 0 ? line.slice(0, bar) : line).split(/\s+/).filter(Boolean);

    const first = words[0]?.match(POSITION);
    const lone = first ? null : words[0]?.match(SIDE_ONLY);
    const position = first ? `${first[1] ?? ''}${first[2]}` : lone?.[1] ?? null;
    if (position) words.shift();
    const last = words.at(-1)?.match(LENGTH);
    const lengthMs = last ? toMs(last[1], last[2]!, last[3]!) : null;
    if (last) words.pop();
    if (words.length && DASH.test(words.at(-1)!)) words.pop();

    const title = words.join(' ');
    if (!title) return { error: 'no-title', line: i + 1 };
    if (tracks.length === MAX_TRACKS) return { error: 'too-many', line: i + 1 };
    tracks.push({ disc, side: (first ?? lone)?.[1]?.toUpperCase() ?? null, position, title, lengthMs, notes });
  }
  return { tracks };
}

/** 9:35, or 1:02:03 past an hour; '' for no length. Rounded to the second. */
export function formatLength(ms: number | null): string {
  if (ms === null) return '';
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** The textarea's text for a track list: what parseTracks reads back. */
export type TrackText = Pick<TrackInput, 'disc' | 'position' | 'title' | 'lengthMs'> & { notes?: string | null };
export function formatTracks(tracks: TrackText[]): string {
  const discs = new Set(tracks.map((t) => t.disc));
  const lines: string[] = [];
  let disc: number | undefined;
  for (const t of tracks) {
    if (discs.size > 1 && t.disc !== disc) lines.push(`Disc ${t.disc}`);
    disc = t.disc;
    const place = t.position && SIDE_ONLY.test(`${t.position}.`) ? `${t.position}.` : t.position;
    const line = [place, t.title, formatLength(t.lengthMs)].filter(Boolean).join(' ');
    lines.push(t.notes ? `${line} | ${t.notes}` : line);
  }
  return lines.join('\n');
}

/**
 * The album page's groups: by side ("Side A") where the tracks have sides,
 * else by disc when there is more than one, else one unnamed group.
 */
export function sideGroups(tracks: Track[]): { name: string | null; tracks: Track[] }[] {
  const bySide = tracks.some((t) => t.side);
  const byDisc = !bySide && new Set(tracks.map((t) => t.disc)).size > 1;
  const groups: { name: string | null; tracks: Track[] }[] = [];
  for (const t of tracks) {
    const name = bySide ? (t.side ? `Side ${t.side}` : null) : byDisc ? `Disc ${t.disc}` : null;
    const group = groups.at(-1);
    if (group && group.name === name) group.tracks.push(t);
    else groups.push({ name, tracks: [t] });
  }
  return groups;
}

/**
 * The album forms' messages for a refused track list (#167). The line number
 * is the only thing read back from the URL, and only as digits.
 */
export function trackErrorMessages(line: string | string[] | undefined): Record<string, string> {
  const n = typeof line === 'string' && /^\d{1,4}$/.test(line) ? line : null;
  return {
    'tracks-no-title': n ? `Track line ${n} has no title. Every line needs one; the position and length are optional.` : 'A track line has no title.',
    'tracks-too-many': `An album can have at most ${MAX_TRACKS} tracks.`,
  };
}
