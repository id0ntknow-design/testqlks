import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

export type UserRole = 'ADMIN' | 'PARTNER' | 'CUSTOMER';

export interface AuthUser {
  id: bigint;
  sub: string;
  role: UserRole;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      requestId?: string;
    }
  }
}

const VALID_ROLES = new Set<UserRole>(['ADMIN', 'PARTNER', 'CUSTOMER']);

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() ?? '';
}

function verifyToken(token: string): AuthUser {
  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET);
  } catch {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired authentication token');
  }

  if (typeof decoded !== 'object' || decoded === null) {
    throw new AppError(401, 'INVALID_TOKEN', 'Malformed authentication token payload');
  }

  const { sub, role, email } = decoded as Record<string, unknown>;
  if (
    typeof sub !== 'string' ||
    !/^\d+$/.test(sub) ||
    typeof email !== 'string' ||
    typeof role !== 'string' ||
    !VALID_ROLES.has(role as UserRole)
  ) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid authentication token claims');
  }

  const userId = BigInt(sub);
  if (userId <= 0n) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid authentication subject claim');
  }

  return {
    id: userId,
    sub,
    role: role as UserRole,
    email,
  };
}

/** Requires a valid JWT Bearer token and attaches `req.user`. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (token === null) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
  }
  if (token === '') {
    throw new AppError(401, 'INVALID_TOKEN', 'Malformed Authorization header');
  }
  req.user = verifyToken(token);
  next();
}

/** Attaches `req.user` when an Authorization header is sent; allows anonymous access otherwise. */
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (token === null) {
    next();
    return;
  }
  if (token === '') {
    throw new AppError(401, 'INVALID_TOKEN', 'Malformed Authorization header');
  }
  req.user = verifyToken(token);
  next();
}

/** Enforces that the authenticated user holds one of the permitted roles. */
export function requireRole(...roles: UserRole[]) {
  const allowed = new Set<UserRole>(roles);
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    if (!allowed.has(req.user.role)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
    }
    next();
  };
}

/** Enforces BR01 ownership: verifies `hotelId` exists and belongs to `partnerId`. */
export async function assertHotelOwnership(partnerId: bigint, hotelId: bigint): Promise<void> {
  const hotel = await prisma.hotels.findUnique({
    where: { id: hotelId },
    select: { id: true, partner_id: true },
  });

  if (!hotel) {
    throw new AppError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  if (hotel.partner_id !== partnerId) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own this hotel');
  }
}
