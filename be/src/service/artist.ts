import { prisma } from '../database.js';
import type { Prisma } from '../generated/client/client.js';
import { ConflictError, ValidationError } from '../common/errorHandler.js';
import type { MemberInput } from '../common/fields.js';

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
      // Who is in this group, as written, and the groups this artist is in,
      // earliest first (#170). Artists are global, so neither is scoped.
      members: {
        orderBy: { sortOrder: 'asc' },
        select: {
          member: { select: { id: true, name: true } },
          memberName: true, memberMusicbrainzId: true, beginYear: true, endYear: true, detail: true, source: true,
        },
      },
      memberOf: {
        orderBy: [{ beginYear: { sort: 'asc', nulls: 'last' } }, { group: { name: 'asc' } }, { sortOrder: 'asc' }],
        select: { group: { select: { id: true, name: true } }, beginYear: true, endYear: true, detail: true },
      },
    },
  });
  if (!artist) return null;
  const { albums, members, memberOf, ...rest } = artist;
  return {
    ...rest,
    albums: albums.map((a) => a.album),
    appearances: await appearancesOf(id, accessibleCollectionIds),
    members: members.map(({ member, ...m }) => ({ artist: member, ...m })),
    memberOf: memberOf.map(({ group, ...m }) => ({ artist: group, ...m })),
  };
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

type ArtistData = {
  sortName?: string; notes?: string; musicbrainzId?: string | null; discogsId?: string | null; kind?: 'person' | 'group' | 'unknown'; members?: MemberInput[];
};

// Replaces a group's members (#170), inside the artist's own write. A row
// with a MusicBrainz id and no artist takes ours with that id, if there is one.
const replaceMembers = async (tx: Prisma.TransactionClient, groupId: string, members: MemberInput[]) => {
  const memberIds = members.flatMap((m) => m.memberId ?? []);
  const musicbrainzIds = members.flatMap((m) => m.memberMusicbrainzId ?? []);
  const artists = await tx.artist.findMany({
    where: { OR: [{ id: { in: memberIds } }, { musicbrainzId: { in: musicbrainzIds } }] },
    select: { id: true, musicbrainzId: true },
  });
  const known = new Map(artists.map((a) => [a.id, a.musicbrainzId]));
  const byMusicbrainzId = new Map(artists.map((a) => [a.musicbrainzId, a.id]));
  const data = members.map((m, i) => {
    if (m.memberId && !known.has(m.memberId)) throw new ValidationError(`members[${i}].memberId does not exist.`);
    // The two ids must be one person: ours with no id yet is fine.
    const theirs = m.memberId && known.get(m.memberId);
    if (theirs && m.memberMusicbrainzId && theirs !== m.memberMusicbrainzId) {
      throw new ValidationError(`members[${i}].memberMusicbrainzId is not that of its memberId.`);
    }
    const memberId = m.memberId ?? (m.memberMusicbrainzId ? byMusicbrainzId.get(m.memberMusicbrainzId) ?? null : null);
    if (memberId === groupId) throw new ValidationError(`members[${i}].memberId is the group itself.`);
    return { ...m, memberId, groupId, sortOrder: i };
  });
  await tx.artist_member.deleteMany({ where: { groupId } });
  await tx.artist_member.createMany({ data });
};

// What follows any artist write (#170): its members when sent, then the
// member rows elsewhere that were waiting for its MusicBrainz id.
const afterWrite = async (
  tx: Prisma.TransactionClient,
  artist: { id: string; kind: string; musicbrainzId: string | null },
  members: MemberInput[] | undefined,
) => {
  if (members) await replaceMembers(tx, artist.id, members);
  if (artist.kind === 'person' && (await tx.artist_member.count({ where: { groupId: artist.id } }))) {
    throw new ValidationError("A person can't have members.");
  }
  if (artist.musicbrainzId) {
    await tx.artist_member.updateMany({
      where: { memberMusicbrainzId: artist.musicbrainzId, memberId: null, groupId: { not: artist.id } },
      data: { memberId: artist.id },
    });
  }
};

export const createArtistService = async ({ members, ...data }: ArtistData & { name: string }) => {
  return prisma.$transaction(async (tx) => {
    const artist = await tx.artist.create({ data });
    await afterWrite(tx, artist, members);
    return artist;
  });
};

export const updateArtistService = async (id: string, { members, ...data }: ArtistData & { name?: string }) => {
  return prisma.$transaction(async (tx) => {
    const artist = await tx.artist.update({ where: { id }, data });
    await afterWrite(tx, artist, members);
    return artist;
  });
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
