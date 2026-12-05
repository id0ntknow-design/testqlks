import { z } from 'zod';

/** Validates `:id` route param as a positive BigInt. */
export const reviewTargetIdParamSchema = z.object({
  id: z.coerce.bigint().positive(),
});

/** Validates `POST /api/v1/bookings/:id/review` request body. */
export const createReviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).nullable().optional(),
});

/** Validates `GET /api/v1/hotels/:id/reviews` query params. */
export const listHotelReviewsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type ListHotelReviewsQuery = z.infer<typeof listHotelReviewsQuerySchema>;
