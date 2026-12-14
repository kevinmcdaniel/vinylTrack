import type { NextFunction, Request, Response } from 'express';
import { ConflictError, NotFoundError, ValidationError } from '../common/errorHandler.js';
import { parseSourceFields } from '../common/fields.js';
import { routeParam } from '../common/utils.js';
import {
  listSourcesService,
  getSourceService,
  createSourceService,
  updateSourceService,
  deleteSourceService,
} from '../service/source.js';

const isPrismaError = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === code;

export const listSources = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const records = await listSourcesService();
    res.json({ message: 'List of sources', data: records, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const getSource = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const record = await getSourceService(id);
    if (!record) throw new NotFoundError(`Source id:${id} not found.`);
    res.json({ message: 'Source by id', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const createSource = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, ...place } = parseSourceFields(req.body);
    if (!name) throw new ValidationError('name is required.');
    const record = await createSourceService({ name, ...place });
    res.status(201).json({ message: 'Source created', data: record, status: 201 });
  } catch (error) {
    next(error);
  }
};

export const updateSource = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const existing = await getSourceService(id);
    if (!existing) throw new NotFoundError(`Source id:${id} not found.`);
    const record = await updateSourceService(existing, parseSourceFields(req.body));
    res.json({ message: 'Source updated', data: record, status: 200 });
  } catch (error) {
    next(error);
  }
};

export const deleteSource = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeParam(req.params.id);
    const existing = await getSourceService(id);
    if (!existing) throw new NotFoundError(`Source id:${id} not found.`);
    await deleteSourceService(id);
    res.json({ message: 'Source deleted', data: null, status: 200 });
  } catch (error) {
    // Backstop for a copy inserted between the service's count and its delete.
    if (isPrismaError(error, 'P2003')) return next(new ConflictError('Source is still referenced by a copy.'));
    next(error);
  }
};
