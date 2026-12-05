import { Router } from 'express';
import { AppError } from '../../lib/errors.js';
import { optionalAuth, requireAuth, requireRole } from '../../middlewares/auth.js';
import { validateBody, validateParams, validateQuery } from '../../middlewares/validate.js';
import {
  bookingHoldSchema,
  bookingIdParamSchema,
  bookingQuoteSchema,
  cancelBookingSchema,
  checkInBookingSchema,
  listMyBookingsQuerySchema,
  listPartnerBookingsQuerySchema,
  payBookingSchema,
  todayCheckinsQuerySchema,
  type ListMyBookingsQuery,
  type ListPartnerBookingsQuery,
  type TodayCheckinsQuery,
} from './bookings.schema.js';
import {
  cancelBooking,
  checkInBooking,
  checkOutBooking,
  getBookingDetail,
  holdBooking,
  listMyBookings,
  listPartnerBookings,
  listPartnerTodayCheckins,
  payBooking,
  quoteBooking,
  releaseExpiredHolds,
} from './bookings.service.js';

export const bookingsRouter = Router();

bookingsRouter.post(
  '/bookings/quote',
  optionalAuth,
  validateBody(bookingQuoteSchema),
  async (req, res) => {
    const quote = await quoteBooking(req.body);
    res.status(200).json(quote);
  },
);

bookingsRouter.post(
  '/bookings/hold',
  requireAuth,
  requireRole('CUSTOMER'),
  validateBody(bookingHoldSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const held = await holdBooking(req.user.id, req.body);
    res.status(201).json(held);
  },
);

// Mounted before `/bookings/:id` so `me` is not captured as an `:id` parameter.
bookingsRouter.get(
  '/bookings/me',
  requireAuth,
  requireRole('CUSTOMER'),
  validateQuery(listMyBookingsQuerySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const query = req.query as unknown as ListMyBookingsQuery;
    const result = await listMyBookings(req.user.id, query);
    res.status(200).json(result);
  },
);

bookingsRouter.get(
  '/bookings/:id',
  requireAuth,
  requireRole('CUSTOMER', 'PARTNER', 'ADMIN'),
  validateParams(bookingIdParamSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { id: bigint };
    const detail = await getBookingDetail(req.user, params.id);
    res.status(200).json(detail);
  },
);

bookingsRouter.post(
  '/bookings/:id/pay',
  requireAuth,
  requireRole('CUSTOMER'),
  validateParams(bookingIdParamSchema),
  validateBody(payBookingSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { id: bigint };
    const idempotencyKey = req.header('idempotency-key');
    const result = await payBooking(req.user.id, params.id, req.body.method, idempotencyKey);
    res.status(200).json(result);
  },
);

bookingsRouter.post(
  '/bookings/:id/cancel',
  requireAuth,
  requireRole('CUSTOMER', 'PARTNER'),
  validateParams(bookingIdParamSchema),
  validateBody(cancelBookingSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { id: bigint };
    const idempotencyKey = req.header('idempotency-key')?.trim() || null;
    const result = await cancelBooking(req.user, params.id, req.body.reason, idempotencyKey);
    res.status(200).json(result);
  },
);

bookingsRouter.get(
  '/partner/bookings',
  requireAuth,
  requireRole('PARTNER'),
  validateQuery(listPartnerBookingsQuerySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const query = req.query as unknown as ListPartnerBookingsQuery;
    const result = await listPartnerBookings(req.user.id, query);
    res.status(200).json(result);
  },
);

bookingsRouter.get(
  '/partner/bookings/today-checkins',
  requireAuth,
  requireRole('PARTNER'),
  validateQuery(todayCheckinsQuerySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const query = req.query as unknown as TodayCheckinsQuery;
    const items = await listPartnerTodayCheckins(req.user.id, query);
    res.status(200).json({ items });
  },
);

bookingsRouter.post(
  '/partner/bookings/:id/check-in',
  requireAuth,
  requireRole('PARTNER'),
  validateParams(bookingIdParamSchema),
  validateBody(checkInBookingSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { id: bigint };
    const result = await checkInBooking(req.user.id, params.id, req.body.roomIds);
    res.status(200).json(result);
  },
);

bookingsRouter.post(
  '/partner/bookings/:id/check-out',
  requireAuth,
  requireRole('PARTNER'),
  validateParams(bookingIdParamSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { id: bigint };
    const result = await checkOutBooking(req.user.id, params.id);
    res.status(200).json(result);
  },
);

bookingsRouter.post(
  '/admin/jobs/release-expired-holds',
  requireAuth,
  requireRole('ADMIN'),
  async (_req, res) => {
    const result = await releaseExpiredHolds();
    res.status(200).json(result);
  },
);
