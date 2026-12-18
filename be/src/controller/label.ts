import type { NextFunction, Request, Response } from 'express';
import { ConflictError, NotFoundError, ValidationError } from '../common/errorHandler.js';
import { catalogKey } from '../common/catalog.js';
import { routeParam } from '../common/utils.js';
import {
  listLabelsService,
  suggestLabelsService,
  getLabelService,
  createLabelService,
  updateLabelService,
  deleteLabelService,
  addAbbreviationService,
  removeAbbreviationService,
} from '../service/label.js';

const isPrismaError = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === code;

// The route's validateBody has already made `name` a string if sent.
const requireName = (body: unknown): string => {
  const name = ((body ?? {}) as { name?: string }).name?.trim();
  if (!name) throw new ValidationError('name is required.');
  return name;
};

// With ?catalogNumber=, only the labels it suggests; without, every label.
export const listLabels = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { catalogNumber } = req.query as { catalogNumber?: string };
    const records = catalogNumber === undefined ? await listLabelsService() : await suggestLabelsService(catalogNumber);
    res.json({ message: 'List of labels', data: records, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const getLabel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const record = await getLabelService(id);
    if (!record) throw new NotFoundError(`Label id:${id} not found.`);
    res.json({ message: 'Label by id', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const createLabel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const record = await createLabelService(requireName(req.body));
    res.status(201).json({ message: 'Label created', data: record, status: 201 });
  } catch (error) {
    next(error);
  }
};

export const updateLabel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const name = requireName(req.body);
    if (!(await getLabelService(id))) throw new NotFoundError(`Label id:${id} not found.`);
    const record = await updateLabelService(id, name);
    res.json({ message: 'Label updated', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const deleteLabel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    if (!(await getLabelService(id))) throw new NotFoundError(`Label id:${id} not found.`);
    await deleteLabelService(id);
    res.json({ message: 'Label deleted', data: null, status: 200 });
  } catch (error) {
    // Backstop for an album put on the label between the count and the delete.
    if (isPrismaError(error, 'P2003')) return next(new ConflictError('Label is still used by an album.'));
    next(error);
  }
};

export const addAbbreviation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const abbreviation = ((req.body ?? {}) as { abbreviation?: string }).abbreviation?.trim();
    // Nothing left once spaces and dashes go: it could never match a catalog number.
    if (!abbreviation || !catalogKey(abbreviation)) throw new ValidationError('abbreviation is required.');
    if (!(await getLabelService(id))) throw new NotFoundError(`Label id:${id} not found.`);
    const record = await addAbbreviationService(id, abbreviation);
    res.status(201).json({ message: 'Abbreviation added', data: record, status: 201 });
  } catch (error) {
    // Still racing after the service's retries: the same text twice at once.
    if (isPrismaError(error, 'P2002')) return next(new ConflictError('That label already has that abbreviation.'));
    // Or the label deleted between the check and the insert.
    if (isPrismaError(error, 'P2003')) return next(new NotFoundError('Label not found.'));
    next(error);
  }
};

export const removeAbbreviation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [id, abbreviationId] = [routeParam(req.params.id), routeParam(req.params.abbreviationId)];
    if (!(await removeAbbreviationService(id, abbreviationId))) {
      throw new NotFoundError(`Abbreviation id:${abbreviationId} not found on label id:${id}.`);
    }
    res.json({ message: 'Abbreviation removed', data: null, status: 200 });
  } catch (error) {
    next(error);
  }
};
