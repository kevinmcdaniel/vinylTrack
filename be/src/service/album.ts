import { prisma } from '../database.js';
import { ConflictError, ValidationError } from '../common/errorHandler.js';
import { catalogKey } from '../common/catalog.js';
import type { Prisma } from '../generated/client/client.js';

// Every album row carries its label as { id, name } (#164), or null.
const withArtists = { artists: { include: { artist: true } }, label: { select: { id: true, name: true } } } as const;

// catalogNumberKey is a search key this service writes (#164), not part of an
// album: every album row it returns leaves it out.
const omitCatalogKey = { catalogNumberKey: true } as const;

type LabelFields = { labelId?: string | null; catalogNumber?: string | null };

// An album's label and catalog number as written (#164): an unknown labelId is
// a 406, not a 500 from the FK, and catalogNumberKey follows catalogNumber
// whenever that is sent. The two are never checked against each other.
const labelData = async (db: Prisma.TransactionClient, { labelId, catalogNumber }: LabelFields) => {
  if (typeof labelId === 'string' && !(await db.label.findUnique({ where: { id: labelId }, select: { id: true } }))) {
    throw new ValidationError(`labelId ${labelId} does not exist.`);
  }
  return {
    ...(labelId !== undefined ? { labelId } : {}),
    ...(catalogNumber !== undefined ? { catalogNumber, catalogNumberKey: catalogKey(catalogNumber) } : {}),
  };
};

// A copy carries its own owner (#53), so the duplicate check can say "Alex has
// one" and still be right after the record moves — the location only says
// where it is sitting. Owner is selected down to id+name on purpose: an
// `owner` row has no email, and neither should the payload.
const withCopies = {
  copies: {
    include: {
      location: { include: { parent: true } },
      owner: { select: { id: true, name: true } },
      source: true,
    },
    // Postgres decides row order otherwise, so the two copies of a duplicate
    // could swap between identical requests. Location name is the order the
    // answer is read in ("Alex's room" before "Shelf 3"); id only breaks a tie
    // between two copies in the same place.
    orderBy: [{ location: { name: 'asc' } }, { id: 'asc' }],
  },
  // `satisfies`, not `as const`: a const-asserted orderBy array is readonly,
  // which Prisma's mutable orderBy input rejects.
} satisfies Prisma.albumInclude;

const flattenArtists = <T extends { artists: { artist: unknown }[] }>(album: T) => {
  const { artists, ...rest } = album;
  return { ...rest, artists: artists.map((a) => a.artist) };
};

const searchTerms = (q: string): Prisma.albumWhereInput[] => {
  const key = catalogKey(q);
  return [
    { title: { contains: q, mode: 'insensitive' } },
    ...(key ? [{ catalogNumberKey: { contains: key } }] : []),
    { label: { name: { contains: q, mode: 'insensitive' } } },
  ];
};

// accessibleCollectionIds: undefined = no restriction (admin caller);
// otherwise results are always confined to this set, intersected with an
// explicit collectionId filter if the caller also supplied one.
export const listAlbumsService = async (
  filters: {
    collectionId?: string;
    artistId?: string;
    format?: string;
    genre?: string;
    q?: string;
    // Opt-in (#13): answers "does anyone already own this, and where" in one
    // request instead of N+1 calls to /album/:id. Off by default so the browse
    // list (#38), which never renders copies, doesn't pay for the join.
    includeCopies?: boolean;
  },
  accessibleCollectionIds: string[] | undefined,
) => {
  const { collectionId, artistId, format, genre, q, includeCopies } = filters;
  const scopedCollectionIds = accessibleCollectionIds
    ? collectionId
      ? accessibleCollectionIds.filter((id) => id === collectionId)
      : accessibleCollectionIds
    : collectionId
      ? [collectionId]
      : undefined;
  const albums = await prisma.album.findMany({
    where: {
      ...(scopedCollectionIds ? { collectionId: { in: scopedCollectionIds } } : {}),
      ...(format ? { format } : {}),
      ...(genre ? { genre } : {}),
      ...(artistId ? { artists: { some: { artistId } } } : {}),
      // Search for the browse UI (#7): title, catalog number (by catalogKey, so
      // `cs9914` finds `CS 9914`) or label name (#164). ANDed with everything
      // above, so it can never widen the accessible-collection scope.
      ...(q ? { OR: searchTerms(q) } : {}),
    },
    // The copies come from the album relation, so they are confined to the
    // same accessible-collection scope as the album row itself — this flag
    // can add detail to a result, never a result.
    include: { ...withArtists, ...(includeCopies ? withCopies : {}) },
    omit: omitCatalogKey,
    orderBy: { title: 'asc' },
  });
  return albums.map(flattenArtists);
};

export const getAlbumService = async (id: string) => {
  const album = await prisma.album.findUnique({
    where: { id },
    include: {
      ...withArtists,
      // kind lets the UI de-emphasize condition/source for digital collections (#14).
      collection: { select: { id: true, name: true, kind: true } },
      ...withCopies,
    },
    omit: omitCatalogKey,
  });
  if (!album) return null;
  return flattenArtists(album);
};

export type NewAlbum = LabelFields & {
  collectionId: string;
  title: string;
  format?: string;
  year?: number | null;
  genre?: string;
  notes?: string;
  coverImageUrl?: string;
  artistIds?: string[];
  musicbrainzReleaseId?: string | null;
  barcode?: string | null;
};

// One album insert for every path that makes one (#123): plain create, found-it
// and add-copy, the last two inside their own transaction. Credits each artist once.
export const createAlbumWith = async (db: Prisma.TransactionClient, data: NewAlbum) => {
  const { artistIds, labelId, catalogNumber, ...albumData } = data;
  const unique = [...new Set(artistIds ?? [])];
  const album = await db.album.create({
    data: {
      ...albumData,
      ...(await labelData(db, { labelId, catalogNumber })),
      ...(unique.length ? { artists: { create: unique.map((artistId) => ({ artistId })) } } : {}),
    },
    include: withArtists,
    omit: omitCatalogKey,
  });
  return flattenArtists(album);
};

export const createAlbumService = (data: NewAlbum) => createAlbumWith(prisma, data);

// Two album rows are "the same record" (#13) when they sit in the same
// collection, their titles match ignoring case and punctuation, and they
// share an artist. Title alone would match every "Greatest Hits".
export const normalizeTitle = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The add-copy duplicate warning (#123): that rule, for an album not created
// yet. With no artists named, title alone decides: it only ever warns. Albums
// with no copies count, since a want's album is the row a new copy should reuse.
// Also a match (#164): the same label and catalog number (by catalogKey), when
// both are given, whatever the title or artists say.
// accessibleCollectionIds: undefined = admin; a collection outside it reads as no matches.
export const findAlbumMatchesService = async (
  query: { collectionId: string; title: string; artistIds: string[]; labelId?: string; catalogNumber?: string },
  accessibleCollectionIds: string[] | undefined,
) => {
  const { collectionId, title, artistIds, labelId } = query;
  if (accessibleCollectionIds && !accessibleCollectionIds.includes(collectionId)) return [];
  const key = normalizeTitle(title);
  const catalog = labelId ? catalogKey(query.catalogNumber) : null;
  if (!key && !catalog) return [];
  // With artists, the candidates are albums crediting one, or (#164) on the
  // same label and catalog number. With none, title alone decides, so every
  // album in the collection is a candidate: an empty `{}` inside Prisma's OR
  // matches nothing, so it never goes there.
  const byArtist: Prisma.albumWhereInput = { artists: { some: { artistId: { in: artistIds } } } };
  const byCatalog: Prisma.albumWhereInput | null = catalog ? { labelId, catalogNumberKey: catalog } : null;
  const narrowed = !artistIds.length ? {} : byCatalog ? { OR: [byArtist, byCatalog] } : byArtist;
  const candidates = await prisma.album.findMany({
    where: { collectionId, ...narrowed },
    select: {
      id: true,
      title: true,
      year: true,
      labelId: true,
      label: { select: { id: true, name: true } },
      catalogNumber: true,
      catalogNumberKey: true,
      artists: { select: { artist: { select: { id: true, name: true } } } },
      _count: { select: { copies: true } },
    },
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
  });
  const sharesArtist = (a: (typeof candidates)[number]) =>
    !artistIds.length || a.artists.some(({ artist }) => artistIds.includes(artist.id));
  return candidates
    .filter((a) =>
      (key && normalizeTitle(a.title) === key && sharesArtist(a))
      || (catalog && a.labelId === labelId && a.catalogNumberKey === catalog))
    .map(({ artists, _count, catalogNumberKey: _key, ...album }) => ({
      ...album, artists: artists.map((a) => a.artist), copyCount: _count.copies,
    }));
};

export const updateAlbumService = async (
  id: string,
  data: LabelFields & {
    title?: string;
    format?: string;
    year?: number | null;
    genre?: string;
    notes?: string;
    coverImageUrl?: string;
    artistIds?: string[];
    musicbrainzReleaseId?: string | null;
    barcode?: string | null;
  },
) => {
  const { artistIds, labelId, catalogNumber, ...albumData } = data;
  const album = await prisma.$transaction(async (tx) => {
    const label = await labelData(tx, { labelId, catalogNumber });
    if (artistIds) {
      await tx.album_artist.deleteMany({ where: { albumId: id } });
      await tx.album_artist.createMany({ data: artistIds.map((artistId) => ({ albumId: id, artistId })) });
    }
    return tx.album.update({ where: { id }, data: { ...albumData, ...label }, include: withArtists, omit: omitCatalogKey });
  });
  return flattenArtists(album);
};

// #36: album_artist rows are pure join rows and go with the album. Copies and
// want items are refused rather than cascaded — a copy row is acquisition
// history, and a want for a deleted album is a want for nothing. The FK
// restricts both (want_item since #56); the counts are here for the message.
export const deleteAlbumService = async (id: string) => {
  return prisma.$transaction(async (tx) => {
    const [copies, wants] = await Promise.all([
      tx.copy.count({ where: { albumId: id } }),
      tx.want_item.count({ where: { albumId: id } }),
    ]);
    const blockers = [
      copies && `${copies} ${copies === 1 ? 'copy' : 'copies'}`,
      wants && `${wants} want ${wants === 1 ? 'item' : 'items'}`,
    ].filter(Boolean);
    if (blockers.length) throw new ConflictError(`Album is still referenced by ${blockers.join(' and ')}.`);
    await tx.album_artist.deleteMany({ where: { albumId: id } });
    return tx.album.delete({ where: { id } });
  });
};
