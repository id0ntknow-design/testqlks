import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { AppError } from '../lib/errors.js';

type RequestPart = 'body' | 'query' | 'params';

function assignRequestPart(req: Request, key: RequestPart, value: unknown): void {
  if (key === 'body') {
    req.body = value;
    return;
  }
  // Express 5 defines req.query as a prototype getter; defineProperty safely shadows it per request.
  Object.defineProperty(req, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function makeValidator(key: RequestPart, zodSchema: ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = zodSchema.safeParse(req[key]);
    if (!parsed.success) {
      next(new AppError(400, 'VALIDATION_ERROR', 'Validation failed', parsed.error.issues));
      return;
    }
    assignRequestPart(req, key, parsed.data);
    next();
  };
}

/** Validates and normalizes `req.body` against a Zod schema. */
export function validateBody(zodSchema: ZodTypeAny) {
  return makeValidator('body', zodSchema);
}

/** Validates and normalizes `req.query` against a Zod schema. */
export function validateQuery(zodSchema: ZodTypeAny) {
  return makeValidator('query', zodSchema);
}

/** Validates and normalizes `req.params` against a Zod schema. */
export function validateParams(zodSchema: ZodTypeAny) {
  return makeValidator('params', zodSchema);
}
