import { z } from 'zod';
import { isoDateSchema } from '../../lib/dates.js';

export const BOOKING_STATUSES = [
  'HOLD',
  'PENDING_PAYMENT',
  'CONFIRMED',
  'CHECKED_IN',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
] as const;

export const PAYMENT_METHODS = [
  'MOCK_CARD',
  'MOCK_BANK_TRANSFER',
  'MOCK_WALLET',
] as const;

const bookingItemInputSchema = z.object({
  roomTypeId: z.coerce.bigint().positive(),
  quantity: z.coerce.number().int().positive(),
});

/** Validates `:id` route param as a positive BigInt. */
export const bookingIdParamSchema = z.object({
  id: z.coerce.bigint().positive(),
});

/** Validates `POST /api/v1/bookings/quote` request body. */
export const bookingQuoteSchema = z
  .object({
    hotelId: z.coerce.bigint().positive(),
    checkInDate: isoDateSchema,
    checkOutDate: isoDateSchema,
    items: z.array(bookingItemInputSchema).min(1),
  })
  .refine((data) => data.checkOutDate > data.checkInDate, {
    message: 'checkOutDate must be after checkInDate',
    path: ['checkOutDate'],
  });

/** Validates `POST /api/v1/bookings/hold` request body. */
export const bookingHoldSchema = z
  .object({
    hotelId: z.coerce.bigint().positive(),
    checkInDate: isoDateSchema,
    checkOutDate: isoDateSchema,
    guestCount: z.coerce.number().int().positive().max(100),
    holdMinutes: z.coerce.number().int().min(1).max(120).optional().default(15),
    items: z.array(bookingItemInputSchema).min(1),
  })
  .refine((data) => data.checkOutDate > data.checkInDate, {
    message: 'checkOutDate must be after checkInDate',
    path: ['checkOutDate'],
  });

/** Validates `POST /api/v1/bookings/:id/pay` request body (defaults to `MOCK_CARD` when bodyless). */
export const payBookingSchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z.object({
    method: z.enum(PAYMENT_METHODS).default('MOCK_CARD'),
  }),
);

/** Validates `POST /api/v1/bookings/:id/cancel` request body (defaults reason when bodyless). */
export const cancelBookingSchema = z.preprocess(
  (val) => (val === undefined ? {} : val),
  z.object({
    reason: z.string().trim().min(1).max(1000).optional().default('Khách hàng yêu cầu hủy đơn'),
  }),
);

/** Validates `POST /api/v1/partner/bookings/:id/check-in` request body. */
export const checkInBookingSchema = z.object({
  roomIds: z.array(z.coerce.bigint().positive()).min(1),
});

/** Validates `GET /api/v1/bookings/me` query params. */
export const listMyBookingsQuerySchema = z.object({
  status: z.enum(BOOKING_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** Validates `GET /api/v1/partner/bookings/today-checkins` query params. */
export const todayCheckinsQuerySchema = z.object({
  hotelId: z.coerce.bigint().positive().optional(),
  date: isoDateSchema.optional(),
});

/** Validates `GET /api/v1/partner/bookings` query params. */
export const listPartnerBookingsQuerySchema = z.object({
  hotelId: z.coerce.bigint().positive().optional(),
  status: z.enum(BOOKING_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type BookingQuoteInput = z.infer<typeof bookingQuoteSchema>;
export type BookingHoldInput = z.infer<typeof bookingHoldSchema>;
export type PayBookingInput = z.infer<typeof payBookingSchema>;
export type CancelBookingInput = z.infer<typeof cancelBookingSchema>;
export type CheckInBookingInput = z.infer<typeof checkInBookingSchema>;
export type ListMyBookingsQuery = z.infer<typeof listMyBookingsQuerySchema>;
export type TodayCheckinsQuery = z.infer<typeof todayCheckinsQuerySchema>;
export type ListPartnerBookingsQuery = z.infer<typeof listPartnerBookingsQuerySchema>;
