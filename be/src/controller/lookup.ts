import type { NextFunction, Request, Response } from 'express';
import { NotFoundError, ValidationError } from '../common/errorHandler.js';
import { parseDiscogsId, parseMusicbrainzId } from '../common/fields.js';
import { routeParam } from '../common/utils.js';
import { prisma } from '../database.js';
import { getDiscogsReleaseService, lookupSourcesService, searchDiscogsService } from '../service/discogs.js';
import { getGroupMembersService, getReleaseService, searchReleasesService, type SearchInput } from '../service/lookup.js';

// validateQuery has already refused unknown, repeated and nested params.
const text = (req: Request, name: string) => {
  const value = req.query[name];
  return typeof value === 'string' ? value.trim() || undefined : undefined;
};

// What to search on (#16), checked before the first call out, so a bad
// request never spends a rate limit.
const searchInput = async (req: Request): Promise<SearchInput> => {
  const [labelId, catalogNumber, barcode, artist, title] =
    ['labelId', 'catalogNumber', 'barcode', 'artist', 'title'].map((name) => text(req, name));
  if (!catalogNumber && !barcode && !title) throw new ValidationError('Give a catalogNumber, a barcode or a title to search on.');
  let labelName: string | undefined;
  if (labelId) {
    const label = await prisma.label.findUnique({ where: { id: labelId }, select: { name: true } });
    if (!label) throw new ValidationError('labelId does not exist.');
    labelName = label.name;
  }
  return { labelName, catalogNumber, barcode, artist, title };
};

// Candidates for the confirm screen. An object, not a bare list: which
// attempt found them is part of the answer ("nothing on that catalog number;
// these match the title").
export const searchMusicbrainz = async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ message: 'MusicBrainz candidates', data: await searchReleasesService(await searchInput(req)), status: 200 });
  } catch (error) {
    next(error);
  }
};

export const getMusicbrainzRelease = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseMusicbrainzId(routeParam(req.params.id), 'id')!;
    const record = await getReleaseService(id);
    if (!record) throw new NotFoundError(`MusicBrainz release ${id} not found.`);
    res.json({ message: 'MusicBrainz release', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

// A group's members for its confirm screen (#170).
export const getMusicbrainzArtist = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseMusicbrainzId(routeParam(req.params.id), 'id')!;
    const record = await getGroupMembersService(id);
    if (!record) throw new NotFoundError(`MusicBrainz artist ${id} not found.`);
    res.json({ message: 'MusicBrainz artist', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

// Which sources this server can search (#169): the FE hides Discogs without a token.
export const listLookupSources = (_req: Request, res: Response) => {
  res.json({ message: 'Lookup sources', data: lookupSourcesService(), status: 200 });
};

export const searchDiscogs = async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ message: 'Discogs candidates', data: await searchDiscogsService(await searchInput(req)), status: 200 });
  } catch (error) {
    next(error);
  }
};

export const getDiscogsRelease = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = parseDiscogsId(routeParam(req.params.id), 'id')!;
    const record = await getDiscogsReleaseService(id);
    if (!record) throw new NotFoundError(`Discogs release ${id} not found.`);
    res.json({ message: 'Discogs release', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};
