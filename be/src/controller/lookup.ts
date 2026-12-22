import type { NextFunction, Request, Response } from 'express';
import { NotFoundError, ValidationError } from '../common/errorHandler.js';
import { parseMusicbrainzId } from '../common/fields.js';
import { routeParam } from '../common/utils.js';
import { prisma } from '../database.js';
import { getGroupMembersService, getReleaseService, searchReleasesService } from '../service/lookup.js';

// validateQuery has already refused unknown, repeated and nested params.
const text = (req: Request, name: string) => {
  const value = req.query[name];
  return typeof value === 'string' ? value.trim() || undefined : undefined;
};

// Candidates for the confirm screen (#16). Everything is checked before the
// first MusicBrainz call, so a bad request never spends the rate limit.
export const searchMusicbrainz = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [labelId, catalogNumber, barcode, artist, title] =
      ['labelId', 'catalogNumber', 'barcode', 'artist', 'title'].map((name) => text(req, name));
    if (!catalogNumber && !barcode && !title) throw new ValidationError('Give a catalogNumber, a barcode or a title to search on.');
    let labelName: string | undefined;
    if (labelId) {
      const label = await prisma.label.findUnique({ where: { id: labelId }, select: { name: true } });
      if (!label) throw new ValidationError('labelId does not exist.');
      labelName = label.name;
    }
    // An object, not a bare list: which attempt found them is part of the
    // answer ("nothing on that catalog number; these match the title").
    const result = await searchReleasesService({ labelName, catalogNumber, barcode, artist, title });
    res.json({ message: 'MusicBrainz candidates', data: result, status: 200 });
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
