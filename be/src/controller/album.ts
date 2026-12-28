import type { NextFunction, Request, Response } from 'express';
import { ValidationError, ConflictError, NotFoundError } from '../common/errorHandler.js';
import { routeParam } from '../common/utils.js';
import { parseBarcode, parseCatalogNumber, parseCredits, parseDiscogsId, parseMusicbrainzId, parseTracks, parseYear } from '../common/fields.js';
import { accessibleCollectionIds } from '../common/policy.js';
import {
  listAlbumsService,
  getAlbumService,
  createAlbumService,
  findAlbumMatchesService,
  updateAlbumService,
  deleteAlbumService,
} from '../service/album.js';

const isPrismaError = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === code;

export const listAlbums = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { collectionId, artistId, format, genre, q, includeCopies } = req.query as Record<string, string>;
    const scope = req.user!.isAdmin ? undefined : await accessibleCollectionIds(req.user!.id);
    const records = await listAlbumsService(
      // Anything but an explicit `true` leaves copies off — a typo in the
      // query string should give the cheap default, not the expensive one.
      { collectionId, artistId, format, genre, q, includeCopies: includeCopies === 'true' },
      scope,
    );
    res.json({ message: 'List of albums', data: records, status: 200 });
  } catch (error) {
    next(error);
  }
};

// Duplicate warning for add-copy (#123): albums in a collection that look like
// the one about to be created. Scoped like the list.
export const listAlbumMatches = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Express hands a repeated param over as an array: one value each, or 406.
    const one = (name: string) => {
      const value = req.query[name];
      if (value !== undefined && typeof value !== 'string') throw new ValidationError(`${name} must be given once.`);
      return value;
    };
    const [collectionId, title, artistIds] = [one('collectionId'), one('title'), one('artistIds')];
    const [labelId, catalogNumber] = [one('labelId'), one('catalogNumber')];
    if (!collectionId) throw new ValidationError('collectionId is required.');
    if (!title) throw new ValidationError('title is required.');
    const scope = req.user!.isAdmin ? undefined : await accessibleCollectionIds(req.user!.id);
    const ids = (artistIds ?? '').split(',').map((id) => id.trim()).filter(Boolean);
    const records = await findAlbumMatchesService({ collectionId, title, artistIds: ids, labelId, catalogNumber }, scope);
    res.json({ message: 'Album matches', data: records, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const getAlbum = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const record = await getAlbumService(id);
    if (!record) throw new NotFoundError(`Album id:${id} not found.`);
    res.json({ message: 'Album by id', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const createAlbum = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { collectionId, title, format, year, genre, notes, coverImageUrl, artistIds, labelId, catalogNumber, musicbrainzReleaseId, discogsReleaseId, barcode, tracks, credits } = req.body;
    if (!collectionId) throw new ValidationError('collectionId is required.');
    if (!title) throw new ValidationError('title is required.');
    const record = await createAlbumService({
      collectionId, title, format, year: parseYear(year), genre, notes, coverImageUrl, artistIds,
      labelId, catalogNumber: parseCatalogNumber(catalogNumber),
      musicbrainzReleaseId: parseMusicbrainzId(musicbrainzReleaseId), discogsReleaseId: parseDiscogsId(discogsReleaseId),
      barcode: parseBarcode(barcode),
      tracks: parseTracks(tracks),
      credits: parseCredits(credits),
    });
    res.status(201).json({ message: 'Album created', data: record, status: 201 });
  } catch (error) {
    if (isPrismaError(error, 'P2003')) return next(new ConflictError('collectionId or one of artistIds does not exist.'));
    next(error);
  }
};

export const updateAlbum = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const existing = await getAlbumService(id);
    if (!existing) throw new NotFoundError(`Album id:${id} not found.`);
    const { title, format, year, genre, notes, coverImageUrl, artistIds, labelId, catalogNumber, musicbrainzReleaseId, discogsReleaseId, barcode, tracks, credits } = req.body;
    const record = await updateAlbumService(id, {
      title, format, year: parseYear(year), genre, notes, coverImageUrl, artistIds,
      labelId, catalogNumber: parseCatalogNumber(catalogNumber),
      musicbrainzReleaseId: parseMusicbrainzId(musicbrainzReleaseId), discogsReleaseId: parseDiscogsId(discogsReleaseId),
      barcode: parseBarcode(barcode),
      tracks: parseTracks(tracks),
      credits: parseCredits(credits),
    });
    res.json({ message: 'Album updated', data: record, status: 200 });
  } catch (error) {
    if (isPrismaError(error, 'P2003')) return next(new ConflictError('one of artistIds does not exist.'));
    next(error);
  }
};

export const deleteAlbum = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const existing = await getAlbumService(id);
    if (!existing) throw new NotFoundError(`Album id:${id} not found.`);
    await deleteAlbumService(id);
    res.json({ message: 'Album deleted', data: null, status: 200 });
  } catch (error) {
    // Backstop for a copy or want item inserted between the service's count and
    // its delete; the FK refuses both (want_item since #56).
    if (isPrismaError(error, 'P2003')) return next(new ConflictError('Album is still referenced by a copy or want item.'));
    next(error);
  }
};
