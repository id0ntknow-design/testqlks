import { Router } from 'express';
import { AppError } from '../../lib/errors.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { validateBody, validateParams, validateQuery } from '../../middlewares/validate.js';
import {
  adminApproveHotelSchema,
  adminListHotelsQuerySchema,
  createPartnerHotelSchema,
  hotelIdParamSchema,
  updatePartnerHotelSchema,
  upsertPartnerProfileSchema,
} from './hotels.schema.js';
import {
  approveHotel,
  createPartnerHotel,
  getPublicHotelDetail,
  listAdminHotels,
  listPartnerHotels,
  updatePartnerHotel,
  upsertPartnerProfile,
} from './hotels.service.js';

export const hotelsRouter = Router();

hotelsRouter.get(
  '/hotels/:id',
  validateParams(hotelIdParamSchema),
  async (req, res) => {
    const params = req.params as unknown as { id: bigint };
    const detail = await getPublicHotelDetail(params.id);
    res.status(200).json(detail);
  },
);

hotelsRouter.post(
  '/partner/profile',
  requireAuth,
  requireRole('PARTNER'),
  validateBody(upsertPartnerProfileSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const result = await upsertPartnerProfile(req.user.id, req.body);
    res.status(result.created ? 201 : 200).json(result.profile);
  },
);

hotelsRouter.get(
  '/partner/hotels',
  requireAuth,
  requireRole('PARTNER'),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const items = await listPartnerHotels(req.user.id);
    res.status(200).json({ items });
  },
);

hotelsRouter.post(
  '/partner/hotels',
  requireAuth,
  requireRole('PARTNER'),
  validateBody(createPartnerHotelSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const created = await createPartnerHotel(req.user.id, req.body);
    res.status(201).json(created);
  },
);

hotelsRouter.patch(
  '/partner/hotels/:id',
  requireAuth,
  requireRole('PARTNER'),
  validateParams(hotelIdParamSchema),
  validateBody(updatePartnerHotelSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { id: bigint };
    const updated = await updatePartnerHotel(req.user.id, params.id, req.body);
    res.status(200).json(updated);
  },
);

hotelsRouter.get(
  '/admin/hotels',
  requireAuth,
  requireRole('ADMIN'),
  validateQuery(adminListHotelsQuerySchema),
  async (req, res) => {
    const query = req.query as unknown as {
      approvalStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
      isActive?: boolean;
    };
    const items = await listAdminHotels(query);
    res.status(200).json({ items });
  },
);

hotelsRouter.patch(
  '/admin/hotels/:id/approval',
  requireAuth,
  requireRole('ADMIN'),
  validateParams(hotelIdParamSchema),
  validateBody(adminApproveHotelSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { id: bigint };
    const updated = await approveHotel(req.user.id, params.id, req.body);
    res.status(200).json(updated);
  },
);
