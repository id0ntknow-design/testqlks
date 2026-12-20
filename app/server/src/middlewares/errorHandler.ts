import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, mapDbErrorToHttp } from '../lib/errors.js';
import { toJsonSafe } from '../lib/serialize.js';

/** Assigns a request correlation ID from `x-request-id` or generates a short unique ID. */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id')?.trim();
  const requestId = incoming && incoming.length > 0 ? incoming : `req-${crypto.randomUUID().slice(0, 8)}`;
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

/** Forwards unmatched routes into the unified JSON error handler as 404 NOT_FOUND. */
export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', `Route ${req.method} ${req.originalUrl} not found`));
}

function normalizeError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }
  if (err instanceof ZodError) {
    return new AppError(400, 'VALIDATION_ERROR', 'Validation failed', err.issues);
  }
  if (err instanceof SyntaxError && 'status' in err && err.status === 400) {
    return new AppError(400, 'INVALID_JSON', 'Malformed JSON request body');
  }
  return mapDbErrorToHttp(err);
}

/** Serializes all application, validation, and PostgreSQL errors into the unified JSON error envelope. */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const appError = normalizeError(err);

  const errorPayload: Record<string, unknown> = {
    code: appError.code,
    message: appError.message,
    requestId: req.requestId ?? 'req-unknown',
  };

  if (appError.details !== undefined) {
    errorPayload.details = toJsonSafe(appError.details);
  }

  res.status(appError.status).json({ error: errorPayload });
}
