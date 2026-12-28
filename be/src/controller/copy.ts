import type { NextFunction, Request, Response } from 'express';
import { ValidationError, ConflictError, NotFoundError } from '../common/errorHandler.js';
import { routeParam } from '../common/utils.js';
import { parseAlbumFields, parseDate, parsePrice } from '../common/fields.js';
import type { NewAlbum } from '../service/album.js';
import { accessibleCollectionIds } from '../common/policy.js';
import {
  listCopiesService,
  getCopyService,
  createCopyService,
  updateCopyService,
  deleteCopyService,
} from '../service/copy.js';

// A new album sent with its copy (#123): its collection, plus the fields
// every new album takes, picked by name (#129).
const parseNewAlbum = (value: unknown): NewAlbum => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ValidationError('album must be an object.');
  const { collectionId, ...fields } = value as Record<string, unknown>;
  if (typeof collectionId !== 'string' || !collectionId) throw new ValidationError('album.collectionId is required.');
  return { collectionId, ...parseAlbumFields(fields) };
};

const isPrismaError = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === code;

export const listCopies = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Express hands a repeated param over as an array: one value each, or 406 (#126).
    const one = (name: string) => {
      const value = req.query[name];
      if (value !== undefined && typeof value !== 'string') throw new ValidationError(`${name} must be given once.`);
      return value;
    };
    const [albumId, locationId] = [one('albumId'), one('locationId')];
    const includeSublocations = one('includeSublocations') === 'true';
    if (includeSublocations && !locationId) throw new ValidationError('includeSublocations needs a locationId.');
    const scope = req.user!.isAdmin ? undefined : await accessibleCollectionIds(req.user!.id);
    const records = await listCopiesService({ albumId, locationId, includeSublocations }, scope);
    res.json({ message: 'List of copies', data: records, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const getCopy = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const record = await getCopyService(id);
    if (!record) throw new NotFoundError(`Copy id:${id} not found.`);
    res.json({ message: 'Copy by id', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const createCopy = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { albumId, album, locationId, ownerId, sourceId, dateAcquired, price, condition, matrixRunout, notes } = req.body;
    // An existing album by id, or a new one created with the copy (#123): exactly one.
    if (albumId !== undefined && album !== undefined) throw new ValidationError('Send albumId or album, not both.');
    if (!albumId && album === undefined) throw new ValidationError('albumId or album is required.');
    const newAlbum = album === undefined ? undefined : parseNewAlbum(album);
    if (!locationId) throw new ValidationError('locationId is required.');
    // Required here rather than in the column (#53): a non-null ownerId could
    // not be added to a populated table, so this is what enforces it until the
    // follow-up migration can.
    if (!ownerId) throw new ValidationError('ownerId is required.');
    const record = await createCopyService({
      ...(newAlbum ? { album: newAlbum } : { albumId }),
      locationId,
      ownerId,
      sourceId,
      dateAcquired: parseDate(dateAcquired, 'dateAcquired'),
      price: parsePrice(price),
      condition,
      matrixRunout,
      notes,
    });
    res.status(201).json({ message: 'Copy created', data: record, status: 201 });
  } catch (error) {
    if (isPrismaError(error, 'P2003')) {
      return next(new ConflictError('albumId, locationId, ownerId, or sourceId does not exist.'));
    }
    next(error);
  }
};

export const updateCopy = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const existing = await getCopyService(id);
    if (!existing) throw new NotFoundError(`Copy id:${id} not found.`);
    const { locationId, ownerId, sourceId, dateAcquired, price, condition, matrixRunout, notes } = req.body;
    const record = await updateCopyService(id, {
      locationId,
      ownerId,
      sourceId,
      dateAcquired: parseDate(dateAcquired, 'dateAcquired'),
      price: parsePrice(price),
      condition,
      matrixRunout,
      notes,
    });
    res.json({ message: 'Copy updated', data: record, status: 200 });
  } catch (error) {
    if (isPrismaError(error, 'P2003')) {
      return next(new ConflictError('locationId, ownerId, or sourceId does not exist.'));
    }
    next(error);
  }
};

export const deleteCopy = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const existing = await getCopyService(id);
    if (!existing) throw new NotFoundError(`Copy id:${id} not found.`);
    await deleteCopyService(id);
    res.json({ message: 'Copy deleted', data: null, status: 200 });
  } catch (error) {
    next(error);
  }
};
