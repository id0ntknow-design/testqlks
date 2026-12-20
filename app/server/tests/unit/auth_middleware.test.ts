import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/lib/prisma.js';
import {
  assertHotelOwnership,
  optionalAuth,
  requireAuth,
  requireRole,
} from '../../src/middlewares/auth.js';
import { errorHandler, requestIdMiddleware } from '../../src/middlewares/errorHandler.js';
import { validateParams, validateQuery } from '../../src/middlewares/validate.js';

function signTestToken(
  payload: Record<string, unknown>,
  options: jwt.SignOptions = { expiresIn: '1h' },
): string {
  return jwt.sign(payload, env.JWT_SECRET, options);
}

function buildMiddlewareProbeApp() {
  const probe = express();
  probe.use(requestIdMiddleware);
  probe.use(express.json());

  probe.get('/protected', requireAuth, (req, res) => {
    res.json({
      user: req.user
        ? {
            id: req.user.id.toString(),
            sub: req.user.sub,
            role: req.user.role,
            email: req.user.email,
          }
        : null,
    });
  });

  probe.get('/optional', optionalAuth, (req, res) => {
    res.json({
      user: req.user
        ? {
            id: req.user.id.toString(),
            role: req.user.role,
            email: req.user.email,
          }
        : null,
    });
  });

  probe.get('/partner-only', requireAuth, requireRole('PARTNER'), (req, res) => {
    res.json({ ok: true, role: req.user?.role });
  });

  probe.get(
    '/items/:id',
    validateParams(z.object({ id: z.coerce.bigint().positive() })),
    validateQuery(z.object({ page: z.coerce.number().int().positive().default(1) })),
    (req, res) => {
      const params = req.params as unknown as { id: bigint };
      const query = req.query as unknown as { page: number };
      res.json({ id: params.id.toString(), page: query.page });
    },
  );

  probe.use(errorHandler);
  return probe;
}

describe('JWT Auth, RBAC & Validation Middlewares', () => {
  const probeApp = buildMiddlewareProbeApp();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects missing Authorization header with 401 UNAUTHORIZED', async () => {
    const res = await request(probeApp).get('/protected');

    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(typeof res.body.error.requestId).toBe('string');
  });

  it('rejects invalid or expired JWT with 401 INVALID_TOKEN', async () => {
    const expiredToken = signTestToken(
      { sub: '5', role: 'CUSTOMER', email: 'expired@example.vn' },
      { expiresIn: -10 },
    );

    const invalidRes = await request(probeApp)
      .get('/protected')
      .set('Authorization', 'Bearer not-a-valid-jwt');
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.body.error.code).toBe('INVALID_TOKEN');

    const expiredRes = await request(probeApp)
      .get('/protected')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('INVALID_TOKEN');
  });

  it('populates req.user when valid JWT { sub, role, email } is provided', async () => {
    const token = signTestToken({ sub: '42', role: 'CUSTOMER', email: 'khach@example.vn' });

    const res = await request(probeApp)
      .get('/protected')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      id: '42',
      sub: '42',
      role: 'CUSTOMER',
      email: 'khach@example.vn',
    });
  });

  it('allows anonymous requests through optionalAuth and populates req.user when token present', async () => {
    const anonRes = await request(probeApp).get('/optional');
    expect(anonRes.status).toBe(200);
    expect(anonRes.body.user).toBeNull();

    const token = signTestToken({ sub: '7', role: 'PARTNER', email: 'partner@example.vn' });
    const authRes = await request(probeApp)
      .get('/optional')
      .set('Authorization', `Bearer ${token}`);
    expect(authRes.status).toBe(200);
    expect(authRes.body.user).toEqual({
      id: '7',
      role: 'PARTNER',
      email: 'partner@example.vn',
    });
  });

  it('blocks CUSTOMER token calling PARTNER-only route with 403 FORBIDDEN', async () => {
    const customerToken = signTestToken({
      sub: '8',
      role: 'CUSTOMER',
      email: 'customer@example.vn',
    });

    const res = await request(probeApp)
      .get('/partner-only')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('allows PARTNER token calling PARTNER-only route', async () => {
    const partnerToken = signTestToken({
      sub: '2',
      role: 'PARTNER',
      email: 'partner@example.vn',
    });

    const res = await request(probeApp)
      .get('/partner-only')
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, role: 'PARTNER' });
  });

  it('enforces BR01 hotel ownership in assertHotelOwnership', async () => {
    vi.spyOn(prisma.hotels, 'findUnique')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: BigInt(10), partner_id: BigInt(99) } as never)
      .mockResolvedValueOnce({ id: BigInt(10), partner_id: BigInt(2) } as never);

    await expect(assertHotelOwnership(BigInt(2), BigInt(999))).rejects.toMatchObject({
      status: 404,
      code: 'HOTEL_NOT_FOUND',
    });

    await expect(assertHotelOwnership(BigInt(2), BigInt(10))).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });

    await expect(assertHotelOwnership(BigInt(2), BigInt(10))).resolves.toBeUndefined();
  });

  it('validates req.params and req.query cleanly under Express 5', async () => {
    const okRes = await request(probeApp).get('/items/15?page=3');
    expect(okRes.status).toBe(200);
    expect(okRes.body).toEqual({ id: '15', page: 3 });

    const badRes = await request(probeApp).get('/items/not-a-number?page=-1');
    expect(badRes.status).toBe(400);
    expect(badRes.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('Auth Endpoints & OpenAPI /api-docs', () => {
  const app = createApp();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /api/v1/health returns service status and GET /api-docs.json returns OpenAPI 3.0.3', async () => {
    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');

    const docsRes = await request(app).get('/api-docs.json');
    expect(docsRes.status).toBe(200);
    expect(docsRes.body.openapi).toBe('3.0.3');
    expect(docsRes.body.paths).toHaveProperty('/api/v1/auth/register');
    expect(docsRes.body.paths).toHaveProperty('/api/v1/auth/login');
    expect(docsRes.body.paths).toHaveProperty('/api/v1/auth/me');
    expect(docsRes.body.components?.securitySchemes).toHaveProperty('bearerAuth');

    const uiRes = await request(app).get('/api-docs/');
    expect(uiRes.status).toBe(200);
    expect(uiRes.text).toContain('Swagger UI');
  });

  it('returns unified 404 NOT_FOUND JSON envelope for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(typeof res.body.error.requestId).toBe('string');
  });

  it('POST /api/v1/auth/register blocks self-registration with ADMIN role (400)', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'fake.admin@example.vn',
      password: 'Password@123',
      fullName: 'Fake Admin',
      phone: '0912345678',
      role: 'ADMIN',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('supports register -> duplicate conflict -> login -> GET /me with real bcrypt & JWT', async () => {
    interface StoredUser {
      id: bigint;
      email: string;
      password_hash: string;
      full_name: string;
      phone: string | null;
      role: string;
      is_active: boolean;
      created_at: Date;
      partner_profiles_partner_profiles_user_idTousers: null;
    }

    const usersByEmail = new Map<string, StoredUser>();
    let nextId = 100n;

    vi.spyOn(prisma.users, 'findUnique').mockImplementation((async (args: {
      where: { email?: string; id?: bigint };
    }) => {
      if (args.where.email) {
        return (usersByEmail.get(args.where.email) ?? null) as never;
      }
      if (args.where.id !== undefined) {
        for (const u of usersByEmail.values()) {
          if (u.id === args.where.id) return u as never;
        }
      }
      return null as never;
    }) as never);

    vi.spyOn(prisma.users, 'create').mockImplementation((async (args: {
      data: {
        email: string;
        password_hash: string;
        full_name: string;
        phone: string | null;
        role: string;
      };
    }) => {
      nextId += 1n;
      const stored: StoredUser = {
        id: nextId,
        email: args.data.email,
        password_hash: args.data.password_hash,
        full_name: args.data.full_name,
        phone: args.data.phone,
        role: args.data.role,
        is_active: true,
        created_at: new Date('2026-12-05T08:00:00.000Z'),
        partner_profiles_partner_profiles_user_idTousers: null,
      };
      usersByEmail.set(stored.email, stored);
      return stored as never;
    }) as never);

    const registerRes = await request(app).post('/api/v1/auth/register').send({
      email: 'Khach.Moi@example.vn',
      password: 'Password@123',
      fullName: 'Nguyễn Minh Khôi',
      phone: '0912345678',
      role: 'CUSTOMER',
    });

    expect(registerRes.status).toBe(201);
    expect(registerRes.body.user).toMatchObject({
      id: '101',
      email: 'khach.moi@example.vn',
      fullName: 'Nguyễn Minh Khôi',
      role: 'CUSTOMER',
    });
    expect(typeof registerRes.body.accessToken).toBe('string');

    const dupRes = await request(app).post('/api/v1/auth/register').send({
      email: 'khach.moi@example.vn',
      password: 'Password@123',
      fullName: 'Duplicate',
      role: 'CUSTOMER',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('EMAIL_ALREADY_EXISTS');

    const badLoginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'khach.moi@example.vn',
      password: 'WrongPassword@123',
    });
    expect(badLoginRes.status).toBe(401);
    expect(badLoginRes.body.error.code).toBe('INVALID_CREDENTIALS');

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'khach.moi@example.vn',
      password: 'Password@123',
    });
    expect(loginRes.status).toBe(200);
    expect(typeof loginRes.body.accessToken).toBe('string');

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body).toEqual({
      id: '101',
      email: 'khach.moi@example.vn',
      fullName: 'Nguyễn Minh Khôi',
      phone: '0912345678',
      role: 'CUSTOMER',
      isActive: true,
      createdAt: '2026-12-05T08:00:00.000Z',
      partnerProfile: null,
    });
  });

  it('rejects deactivated user on POST /api/v1/auth/login with 403 USER_INACTIVE', async () => {
    vi.spyOn(prisma.users, 'findUnique').mockResolvedValueOnce({
      id: BigInt(9),
      email: 'blocked@example.vn',
      password_hash: '$2b$10$unused',
      full_name: 'Blocked User',
      phone: null,
      role: 'CUSTOMER',
      is_active: false,
    } as never);

    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'blocked@example.vn',
      password: 'Password@123',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('USER_INACTIVE');
  });

  it('authenticates seeded demo placeholder accounts with DEMO_SEED_PASSWORD when ALLOW_DEMO_SEED_LOGIN=true', async () => {
    vi.spyOn(prisma.users, 'findUnique').mockResolvedValue({
      id: BigInt(1),
      email: 'admin@hotelota.vn',
      password_hash: '$2b$10$demoHashAdmin0000000000000000000000000000000000001',
      full_name: 'Quản trị viên Hệ thống',
      phone: '0901000001',
      role: 'ADMIN',
      is_active: true,
    } as never);

    const badRes = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@hotelota.vn',
      password: 'WrongPassword',
    });
    expect(badRes.status).toBe(401);

    const okRes = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@hotelota.vn',
      password: env.DEMO_SEED_PASSWORD,
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.user).toMatchObject({
      email: 'admin@hotelota.vn',
      role: 'ADMIN',
    });
  });
});
