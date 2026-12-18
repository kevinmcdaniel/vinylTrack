import type { NextFunction, Request, Response } from 'express';

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

// An outside service (MusicBrainz, #16) is down, slow or refusing us: worth
// trying again later, and nothing the caller sent was wrong.
export class UpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpstreamError';
  }
}

export const errorHandler = (err: Error, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof AuthError) {
    res.status(401).json({ data: null, message: err.message, status: 401 });
  } else if (err instanceof ForbiddenError) {
    res.status(403).json({ data: null, message: err.message, status: 403 });
  } else if (err instanceof ValidationError) {
    res.status(406).json({ data: {}, message: err.message, status: 406 });
  } else if (err instanceof ConflictError) {
    res.status(409).json({ data: {}, message: err.message, status: 409 });
  } else if (err instanceof NotFoundError) {
    res.status(404).json({ data: null, message: err.message, status: 404 });
  } else if (err instanceof UpstreamError) {
    res.status(503).json({ data: null, message: err.message, status: 503 });
  } else {
    console.error('default error handler:', err);
    res.status(500).json({ data: {}, message: 'Internal server error', status: 500 });
  }
};
