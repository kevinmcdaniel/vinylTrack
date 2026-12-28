import type { NextFunction, Request, Response } from 'express';
import { ValidationError, ConflictError, NotFoundError } from '../common/errorHandler.js';
import { routeParam } from '../common/utils.js';
import { accessibleCollectionIds } from '../common/policy.js';
import { parseDiscogsId, parseMembers, parseMusicbrainzId } from '../common/fields.js';
import {
  listArtistsService,
  getArtistService,
  createArtistService,
  updateArtistService,
  deleteArtistService,
} from '../service/artist.js';

const isPrismaError = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === code;

// #168: the MusicBrainz artist this row is (#169: the Discogs one), and what
// kind of artist; #170: who is in it.
const ARTIST_KINDS = ['person', 'group', 'unknown'] as const;
const parseKind = (value: unknown) => {
  if (value === undefined) return undefined;
  if (!(ARTIST_KINDS as readonly unknown[]).includes(value)) throw new ValidationError(`kind must be one of ${ARTIST_KINDS.join(', ')}.`);
  return value as (typeof ARTIST_KINDS)[number];
};
const identity = (body: Record<string, unknown>) => ({
  musicbrainzId: parseMusicbrainzId(body.musicbrainzId, 'musicbrainzId'),
  discogsId: parseDiscogsId(body.discogsId, 'discogsId', 'artist'),
  kind: parseKind(body.kind),
  members: parseMembers(body.members),
});
// One MusicBrainz or Discogs artist is one of ours: the unique indexes refuse a second.
const duplicateId = (error: unknown) =>
  isPrismaError(error, 'P2002') ? new ConflictError('Another artist already has that musicbrainzId or discogsId.') : error;

export const listArtists = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const records = await listArtistsService();
    res.json({ message: 'List of all artists', data: records, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const getArtist = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const scope = req.user!.isAdmin ? undefined : await accessibleCollectionIds(req.user!.id);
    const record = await getArtistService(id, scope);
    if (!record) throw new NotFoundError(`Artist id:${id} not found.`);
    res.json({ message: 'Artist by id', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const createArtist = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, sortName, notes } = req.body;
    if (!name) throw new ValidationError('name is required.');
    const record = await createArtistService({ name, sortName, notes, ...identity(req.body) });
    res.status(201).json({ message: 'Artist created', data: record, status: 201 });
  } catch (error) {
    next(duplicateId(error));
  }
};

export const updateArtist = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    // Unscoped on purpose: existence check only. Artist rows are global, so a
    // caller who can see none of the artist's albums must still get 200, not 404.
    const existing = await getArtistService(id);
    if (!existing) throw new NotFoundError(`Artist id:${id} not found.`);
    const { name, sortName, notes } = req.body;
    const record = await updateArtistService(id, { name, sortName, notes, ...identity(req.body) });
    res.json({ message: 'Artist updated', data: record, status: 200 });
  } catch (error) {
    next(duplicateId(error));
  }
};

export const deleteArtist = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const existing = await getArtistService(id);
    if (!existing) throw new NotFoundError(`Artist id:${id} not found.`);
    await deleteArtistService(id);
    res.json({ message: 'Artist deleted', data: null, status: 200 });
  } catch (error) {
    // Backstop for an album credit or want item inserted between the service's
    // count and its delete; the FK refuses both (want_item since #56).
    if (isPrismaError(error, 'P2003')) return next(new ConflictError('Artist is still referenced by an album or want item.'));
    next(error);
  }
};
