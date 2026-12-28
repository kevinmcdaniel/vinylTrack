import { ValidationError } from './errorHandler.js';
import { assertOnlyFields } from './utils.js';

// Typed body fields that used to reach Prisma as-is, where a wrong type came
// back 500. Each parser leaves `undefined` (not sent) and `null` (clear it)
// alone, and throws a 406 naming the field for anything else it can't use.

const isUnset = (value: unknown): value is undefined | null => value === undefined || value === null;

// album.year is an Int column; a release year is a whole number, 1–9999.
export const parseYear = (value: unknown): number | null | undefined => {
  if (isUnset(value)) return value;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 9999) {
    throw new ValidationError('year must be a whole number between 1 and 9999.');
  }
  return value;
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/;

// copy.dateAcquired: `YYYY-MM-DD` (stored as midnight UTC) or a full ISO
// timestamp. The calendar date is checked too, since `Date` would quietly roll
// 2024-02-31 over into March.
export const parseDate = (value: unknown, field: string): Date | null | undefined => {
  if (isUnset(value)) return value;
  const match = typeof value === 'string' ? DATE.exec(value) : null;
  const invalid = () => new ValidationError(`${field} must be a date (YYYY-MM-DD) or an ISO timestamp.`);
  if (!match) throw invalid();
  const [, y, m, d, time] = match;
  const day = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (day.getUTCFullYear() !== Number(y) || day.getUTCMonth() !== Number(m) - 1 || day.getUTCDate() !== Number(d)) {
    throw invalid();
  }
  if (!time) return day;
  const stamp = new Date(value as string);
  if (Number.isNaN(stamp.getTime())) throw invalid();
  return stamp;
};

// copy.price is Decimal(10, 2): at most 8 digits before the point and 2 after,
// never negative. Returned as a string so Prisma stores the exact decimal.
const PRICE = /^\d{1,8}(\.\d{1,2})?$/;

export const parsePrice = (value: unknown): string | null | undefined => {
  if (isUnset(value)) return value;
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string' || !PRICE.test(text)) {
    throw new ValidationError('price must be a non-negative amount with at most 2 decimal places.');
  }
  return text;
};

// A new album sent inside another request (found-it today, #129 item 2).
// Picked field by field and type-checked: a request object spread into
// Prisma `data` could choose the collection or write relations
// (`copies: { connect }`). Anything not listed here is a 406.
const ALBUM_FIELDS = [
  'title', 'format', 'year', 'genre', 'notes', 'coverImageUrl', 'artistIds', 'labelId', 'catalogNumber',
  'musicbrainzReleaseId', 'discogsReleaseId', 'barcode', 'tracks', 'credits',
] as const;
export type AlbumFields = {
  title: string; format?: string; year?: number | null; genre?: string; notes?: string; coverImageUrl?: string; artistIds?: string[];
  labelId?: string | null; catalogNumber?: string | null; musicbrainzReleaseId?: string | null; discogsReleaseId?: string | null;
  barcode?: string | null;
  tracks?: TrackInput[];
  credits?: CreditInput[];
};

// One track as an album write carries it (#167). Order is the list's order.
export type TrackInput = { disc: number; side: string | null; position: string | null; title: string; lengthMs: number | null; notes: string | null };
const TRACK_FIELDS = ['disc', 'side', 'position', 'title', 'lengthMs', 'notes'] as const;
export const MAX_TRACKS = 200;

// An album's track list (#167), always the whole list: undefined leaves it
// alone, null or [] clears it. Text is trimmed and a blank side, position or
// notes is null; the title is required. Each refusal names the track.
export const parseTracks = (value: unknown, field = 'tracks'): TrackInput[] | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${field} must be a list of tracks.`);
  if (value.length > MAX_TRACKS) throw new ValidationError(`${field}: at most ${MAX_TRACKS} tracks.`);
  return value.map((track: unknown, i) => {
    const at = `${field}[${i}]`;
    if (typeof track !== 'object' || track === null || Array.isArray(track)) throw new ValidationError(`${at} must be an object.`);
    assertOnlyFields(track, TRACK_FIELDS, (m) => new ValidationError(`${at}: ${m}`));
    const { disc, side, position, title, lengthMs, notes } = track as Record<string, unknown>;
    const text = (v: unknown, name: string) => {
      if (isUnset(v)) return null;
      if (typeof v !== 'string') throw new ValidationError(`${at}.${name} must be text.`);
      return v.trim() || null;
    };
    const count = (v: unknown, name: string, min: number) => {
      if (isUnset(v)) return null;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > 2_147_483_647) {
        throw new ValidationError(`${at}.${name} must be a whole number of at least ${min}.`);
      }
      return v;
    };
    const name = text(title, 'title');
    if (!name) throw new ValidationError(`${at}.title is required.`);
    return {
      disc: count(disc, 'disc', 1) ?? 1,
      side: text(side, 'side'),
      position: text(position, 'position'),
      title: name,
      lengthMs: count(lengthMs, 'lengthMs', 0),
      notes: text(notes, 'notes'),
    };
  });
};

// album.catalogNumber (#164): kept as typed, trimmed; blank clears it. Never
// checked against the label's abbreviations.
export const parseCatalogNumber = (value: unknown, field = 'catalogNumber'): string | null | undefined => {
  if (isUnset(value)) return value;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text.`);
  return value.trim() || null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// album.musicbrainzReleaseId (#16): a MusicBrainz release MBID, stored lowercase.
export const parseMusicbrainzId = (value: unknown, field = 'musicbrainzReleaseId'): string | null | undefined => {
  if (isUnset(value)) return value;
  const id = typeof value === 'string' ? value.trim().toLowerCase() : null;
  if (id === '') return null;
  if (id === null || !UUID.test(id)) throw new ValidationError(`${field} must be a MusicBrainz id (a uuid).`);
  return id;
};

// album.discogsReleaseId and artist.discogsId (#169): Discogs' numbers, kept
// as text.
export const parseDiscogsId = (value: unknown, field = 'discogsReleaseId', what: 'release' | 'artist' = 'release'): string | null | undefined => {
  if (isUnset(value)) return value;
  const id = typeof value === 'string' ? value.trim() : null;
  if (id === '') return null;
  if (id === null || !/^[1-9]\d{0,9}$/.test(id)) throw new ValidationError(`${field} must be a Discogs ${what} number, as text.`);
  return id;
};

// album.barcode (#16, #17): kept as printed, trimmed; blank clears it. Text,
// never a number, which would drop a UPC's leading zero.
export const parseBarcode = (value: unknown, field = 'barcode'): string | null | undefined => {
  if (isUnset(value)) return value;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text.`);
  return value.trim() || null;
};

// One credit as an album write carries it (#168). `track` is an index into
// the album's track list as read (disc, then order) after the write; none
// means the whole album. Whether the artist and track exist is checked where
// the album is written.
export const CREDIT_ROLES = ['performer', 'producer', 'engineer', 'composer', 'lyricist', 'arranger', 'conductor', 'other'] as const;
export const CREDIT_SOURCES = ['musicbrainz', 'discogs', 'manual'] as const;
export type CreditInput = {
  artistId: string; role: (typeof CREDIT_ROLES)[number]; detail: string | null; creditedAs: string | null;
  source: (typeof CREDIT_SOURCES)[number]; track: number | null;
};
const CREDIT_FIELDS = ['artistId', 'role', 'detail', 'creditedAs', 'source', 'track'] as const;
export const MAX_CREDITS = 2000;

// An album's credits (#168), always the whole list: undefined leaves them
// alone, null or [] clears them. Each refusal names the credit.
export const parseCredits = (value: unknown, field = 'credits'): CreditInput[] | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${field} must be a list of credits.`);
  if (value.length > MAX_CREDITS) throw new ValidationError(`${field}: at most ${MAX_CREDITS} credits.`);
  return value.map((credit: unknown, i) => {
    const at = `${field}[${i}]`;
    if (typeof credit !== 'object' || credit === null || Array.isArray(credit)) throw new ValidationError(`${at} must be an object.`);
    assertOnlyFields(credit, CREDIT_FIELDS, (m) => new ValidationError(`${at}: ${m}`));
    const { artistId, role, detail, creditedAs, source, track } = credit as Record<string, unknown>;
    const text = (v: unknown, name: string) => {
      if (isUnset(v)) return null;
      if (typeof v !== 'string') throw new ValidationError(`${at}.${name} must be text.`);
      return v.trim() || null;
    };
    const id = text(artistId, 'artistId');
    if (!id) throw new ValidationError(`${at}.artistId is required.`);
    if (typeof role !== 'string' || !(CREDIT_ROLES as readonly string[]).includes(role)) {
      throw new ValidationError(`${at}.role must be one of ${CREDIT_ROLES.join(', ')}.`);
    }
    if (!isUnset(source) && !(CREDIT_SOURCES as readonly unknown[]).includes(source)) {
      throw new ValidationError(`${at}.source must be one of ${CREDIT_SOURCES.join(', ')}.`);
    }
    if (!isUnset(track) && (typeof track !== 'number' || !Number.isInteger(track) || track < 0)) {
      throw new ValidationError(`${at}.track must be a track's place in the list, from 0.`);
    }
    return {
      artistId: id,
      role: role as CreditInput['role'],
      detail: text(detail, 'detail'),
      creditedAs: text(creditedAs, 'creditedAs'),
      source: (isUnset(source) ? 'manual' : source) as CreditInput['source'],
      track: isUnset(track) ? null : (track as number),
    };
  });
};

// One stint in a group as an artist write carries it (#170). Whether memberId
// exists is checked where the artist is written.
export type MemberInput = {
  memberId: string | null; memberName: string; memberMusicbrainzId: string | null;
  beginYear: number | null; endYear: number | null; detail: string | null; source: (typeof CREDIT_SOURCES)[number];
};
const MEMBER_FIELDS = ['memberId', 'memberName', 'memberMusicbrainzId', 'beginYear', 'endYear', 'detail', 'source'] as const;
export const MAX_MEMBERS = 500;

// A group's members (#170), always the whole list: undefined leaves them
// alone, null or [] clears them. Each refusal names the member.
export const parseMembers = (value: unknown, field = 'members'): MemberInput[] | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${field} must be a list of members.`);
  if (value.length > MAX_MEMBERS) throw new ValidationError(`${field}: at most ${MAX_MEMBERS} members.`);
  return value.map((member: unknown, i) => {
    const at = `${field}[${i}]`;
    if (typeof member !== 'object' || member === null || Array.isArray(member)) throw new ValidationError(`${at} must be an object.`);
    assertOnlyFields(member, MEMBER_FIELDS, (m) => new ValidationError(`${at}: ${m}`));
    const sent = member as Record<string, unknown>;
    const text = (name: string) => {
      const v = sent[name];
      if (isUnset(v)) return null;
      if (typeof v !== 'string') throw new ValidationError(`${at}.${name} must be text.`);
      return v.trim() || null;
    };
    const year = (name: string) => {
      const v = sent[name];
      if (isUnset(v)) return null;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 9999) {
        throw new ValidationError(`${at}.${name} must be a whole number between 1 and 9999.`);
      }
      return v;
    };
    const memberName = text('memberName');
    if (!memberName) throw new ValidationError(`${at}.memberName is required.`);
    const beginYear = year('beginYear');
    const endYear = year('endYear');
    if (beginYear !== null && endYear !== null && endYear < beginYear) throw new ValidationError(`${at}.endYear is before beginYear.`);
    const { source } = sent;
    if (!isUnset(source) && !(CREDIT_SOURCES as readonly unknown[]).includes(source)) {
      throw new ValidationError(`${at}.source must be one of ${CREDIT_SOURCES.join(', ')}.`);
    }
    return {
      memberId: text('memberId'),
      memberName,
      memberMusicbrainzId: parseMusicbrainzId(sent.memberMusicbrainzId, `${at}.memberMusicbrainzId`) ?? null,
      beginYear,
      endYear,
      detail: text('detail'),
      source: (isUnset(source) ? 'manual' : source) as MemberInput['source'],
    };
  });
};

export const parseAlbumFields = (value: unknown, field = 'album'): AlbumFields => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ValidationError(`${field} must be an object.`);
  assertOnlyFields(value, ALBUM_FIELDS, (m) => new ValidationError(`${field}: ${m}`));
  const { title, format, year, genre, notes, coverImageUrl, artistIds, labelId, catalogNumber, musicbrainzReleaseId, discogsReleaseId, barcode, tracks, credits } =
    value as Record<string, unknown>;
  if (artistIds !== undefined && !(Array.isArray(artistIds) && artistIds.every((id) => typeof id === 'string'))) {
    throw new ValidationError(`${field}.artistIds must be a list of ids.`);
  }
  if (typeof title !== 'string' || !title.trim()) throw new ValidationError(`${field}.title is required.`);
  const text = (v: unknown, name: string) => {
    if (isUnset(v)) return undefined;
    if (typeof v !== 'string') throw new ValidationError(`${field}.${name} must be text.`);
    return v;
  };
  return {
    title: title.trim(),
    format: text(format, 'format'),
    year: parseYear(year),
    genre: text(genre, 'genre'),
    notes: text(notes, 'notes'),
    coverImageUrl: text(coverImageUrl, 'coverImageUrl'),
    artistIds: artistIds as string[] | undefined,
    // Whether the label exists is checked where the album is written.
    labelId: text(labelId, 'labelId'),
    catalogNumber: parseCatalogNumber(catalogNumber, `${field}.catalogNumber`),
    musicbrainzReleaseId: parseMusicbrainzId(musicbrainzReleaseId, `${field}.musicbrainzReleaseId`),
    discogsReleaseId: parseDiscogsId(discogsReleaseId, `${field}.discogsReleaseId`),
    barcode: parseBarcode(barcode, `${field}.barcode`),
    tracks: parseTracks(tracks, `${field}.tracks`),
    credits: parseCredits(credits, `${field}.credits`),
  };
};

// A source's own fields (#151), for create and update. Text is trimmed; a blank
// city or state clears it, but a name can never be blank.
export const parseSourceFields = (body: unknown): { name?: string; city?: string | null; state?: string | null } => {
  assertOnlyFields(body, ['name', 'city', 'state'], (m) => new ValidationError(m));
  const fields = (body ?? {}) as Record<string, unknown>;
  const text = (name: string) => {
    const value = fields[name];
    if (isUnset(value)) return value;
    if (typeof value !== 'string') throw new ValidationError(`${name} must be text.`);
    return value.trim() || null;
  };
  const name = text('name');
  if (name === null) throw new ValidationError('name is required.');
  return { name, city: text('city'), state: text('state') };
};
