import express, { type Request } from 'express';
import { listAlbums, listAlbumMatches, getAlbum, createAlbum, updateAlbum, deleteAlbum } from '../controller/album.js';
import { requireActiveUser } from '../common/authorize.js';
import { collectionIdInBody, requireCollectionAccess, requireCollectionAccessForCreate } from '../common/policy.js';
import { routeParam } from '../common/utils.js';
import { prisma } from '../database.js';
import { validateBody, validateQuery } from '../common/validate.js';

const resolveByAlbumId = async (req: Request) => {
  const album = await prisma.album.findUnique({ where: { id: routeParam(req.params.id) }, select: { collectionId: true } });
  return album?.collectionId ?? null;
};

const albumFields = { title: 'text', format: 'text?', year: 'parsed', genre: 'text?', notes: 'text?', coverImageUrl: 'text?', artistIds: 'ids', labelId: 'text?', catalogNumber: 'text?', musicbrainzReleaseId: 'parsed', discogsReleaseId: 'parsed', barcode: 'parsed', tracks: 'parsed', credits: 'parsed' } as const;

export const albumRoute = express.Router();

albumRoute.use(requireActiveUser);

albumRoute.get('/', validateQuery('collectionId', 'artistId', 'format', 'genre', 'q', 'includeCopies'), listAlbums);
// Before /:id, or 'matches' would be read as an album id.
albumRoute.get('/matches', validateQuery('collectionId', 'title', 'artistIds', 'labelId', 'catalogNumber'), listAlbumMatches);
albumRoute.get('/:id', requireCollectionAccess(resolveByAlbumId), getAlbum);
albumRoute.post('/', validateBody({ collectionId: 'text', ...albumFields }), requireCollectionAccessForCreate(collectionIdInBody), createAlbum);
albumRoute.patch('/:id', validateBody(albumFields), requireCollectionAccess(resolveByAlbumId), updateAlbum);
albumRoute.delete('/:id', requireCollectionAccess(resolveByAlbumId), deleteAlbum);
