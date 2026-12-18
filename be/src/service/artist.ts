import { prisma } from '../database.js';
import { ConflictError } from '../common/errorHandler.js';

export const listArtistsService = async () => {
  return prisma.artist.findMany({ orderBy: { name: 'asc' } });
};

// The artist row itself is global and unscoped (see policy.ts) — any active
// user can read it. Its *linked albums* are not: an album belongs to exactly
// one collection, so the list is filtered to the caller's accessible
// collections (undefined = admin, unfiltered). Each album carries its
// collection so the UI can label which one a result came from (#7).
export const getArtistService = async (id: string, accessibleCollectionIds?: string[]) => {
  const artist = await prisma.artist.findUnique({
    where: { id },
    include: {
      albums: {
        where: accessibleCollectionIds
          ? { album: { collectionId: { in: accessibleCollectionIds } } }
          : {},
        include: { album: { include: { collection: { select: { id: true, name: true } } }, omit: { catalogNumberKey: true } } },
      },
    },
  });
  if (!artist) return null;
  const { albums, ...rest } = artist;
  return { ...rest, albums: albums.map((a) => a.album), appearances: await appearancesOf(id, accessibleCollectionIds), memberOf: [] };
};

type Appearance = {
  album: { id: string; title: string; format: string | null; year: number | null; collection: { id: string; name: string } };
  roles: { role: string; detail: string | null; tracks: string[] }[];
};

// What an artist is credited on (#168): one entry per album, by title, each
// role + detail once with the tracks it covers (by position, else title; []
// = the whole album). Same scope as the albums above: a collection the caller
// can't see never shows, not even as a count.
const appearancesOf = async (artistId: string, accessibleCollectionIds?: string[]): Promise<Appearance[]> => {
  const credits = await prisma.credit.findMany({
    where: { artistId, ...(accessibleCollectionIds ? { album: { collectionId: { in: accessibleCollectionIds } } } : {}) },
    select: {
      role: true, detail: true,
      track: { select: { position: true, title: true } },
      album: { select: { id: true, title: true, format: true, year: true, collection: { select: { id: true, name: true } } } },
    },
    orderBy: [{ album: { title: 'asc' } }, { albumId: 'asc' }, { sortOrder: 'asc' }],
  });
  const byAlbum = new Map<string, Appearance>();
  for (const { album, role, detail, track } of credits) {
    const entry = byAlbum.get(album.id) ?? { album, roles: [] };
    byAlbum.set(album.id, entry);
    let line = entry.roles.find((r) => r.role === role && r.detail === detail);
    if (!line) entry.roles.push(line = { role, detail, tracks: [] });
    if (track) line.tracks.push(track.position ?? track.title);
  }
  return [...byAlbum.values()];
};

type ArtistData = { sortName?: string; notes?: string; musicbrainzId?: string | null; kind?: 'person' | 'group' | 'unknown' };

export const createArtistService = async (data: ArtistData & { name: string }) => {
  return prisma.artist.create({ data });
};

export const updateArtistService = async (
  id: string,
  data: ArtistData & { name?: string },
) => {
  return prisma.artist.update({ where: { id }, data });
};

// #36: refused while anything references the artist. Same reasoning as
// deleteAlbumService — an album credit or a want item is data someone else
// depends on. The FK restricts both (want_item since #56); the counts are here
// for the message.
export const deleteArtistService = async (id: string) => {
  return prisma.$transaction(async (tx) => {
    const [albums, wants, credits] = await Promise.all([
      tx.album_artist.count({ where: { artistId: id } }),
      tx.want_item.count({ where: { artistId: id } }),
      tx.credit.count({ where: { artistId: id } }),
    ]);
    const blockers = [
      albums && `${albums} ${albums === 1 ? 'album' : 'albums'}`,
      wants && `${wants} want ${wants === 1 ? 'item' : 'items'}`,
      credits && `${credits} ${credits === 1 ? 'credit' : 'credits'}`,
    ].filter(Boolean);
    if (blockers.length) throw new ConflictError(`Artist is still referenced by ${blockers.join(' and ')}.`);
    return tx.artist.delete({ where: { id } });
  });
};
