import type { NextFunction, Request, Response } from 'express';
import { ValidationError } from './errorHandler.js';

// Request shape checks that run first on a route, before any access guard or
// database read (#136). An unknown field, a wrong type or a repeated query
// param is a 406 naming it: never a 500 from Prisma, and never silently
// accepted. Required fields, enums and value formats stay where they are (the
// controllers and `fields.ts`); this layer only guarantees each value is the
// type the next step expects.

/**
 * What a body field may hold.
 * - `text`: a string. `text?` also allows `null`, which clears the field.
 * - `ids`: an array of strings.
 * - `parsed`: anything; a parser in `fields.ts` checks it further down
 *   (`year`, `dateAcquired`, `price`, a nested `album`).
 */
export type FieldKind = 'text' | 'text?' | 'ids' | 'parsed';
export type BodySpec = Record<string, FieldKind>;

const typeError = (field: string, kind: FieldKind) =>
  new ValidationError(kind === 'ids' ? `${field} must be a list of ids.` : `${field} must be text.`);

const fits = (value: unknown, kind: FieldKind): boolean => {
  switch (kind) {
    case 'text': return typeof value === 'string';
    case 'text?': return value === null || typeof value === 'string';
    case 'ids': return Array.isArray(value) && value.every((v) => typeof v === 'string');
    case 'parsed': return true;
  }
};

export const checkBody = (body: unknown, spec: BodySpec): void => {
  if (body === undefined || body === null) return;
  if (typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('Request body must be a JSON object.');
  const unexpected = Object.keys(body).filter((k) => !Object.hasOwn(spec, k));
  if (unexpected.length > 0) throw new ValidationError(`Unexpected field(s): ${unexpected.join(', ')}.`);
  for (const [field, value] of Object.entries(body)) {
    // `undefined` can't arrive in JSON; treat an explicit one as not sent.
    if (value !== undefined && !fits(value, spec[field]!)) throw typeError(field, spec[field]!);
  }
};

// Express 5's default (`simple`) query parser turns `?a=1&a=2` into an array;
// `?a[b]=1` stays a flat `a[b]` key, refused as unknown. So every allowed
// param must come through as one string.
export const checkQuery = (query: Request['query'], allowed: readonly string[]): void => {
  for (const [name, value] of Object.entries(query)) {
    if (!allowed.includes(name)) throw new ValidationError(`Unexpected query parameter: ${name}.`);
    if (typeof value !== 'string') throw new ValidationError(`${name} must be given once.`);
  }
};

const run = (check: (req: Request) => void) => (req: Request, _res: Response, next: NextFunction) => {
  try {
    check(req);
    next();
  } catch (error) {
    next(error);
  }
};

export const validateBody = (spec: BodySpec) => run((req) => checkBody(req.body, spec));
export const validateQuery = (...allowed: string[]) => run((req) => checkQuery(req.query, allowed));
