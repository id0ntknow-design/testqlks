import { Router } from 'express';
import { AppError } from '../../lib/errors.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { validateBody, validateParams, validateQuery } from '../../middlewares/validate.js';
import {
  createReviewSchema,
  listHotelReviewsQuerySchema,
  reviewTargetIdParamSchema,
  type ListHotelReviewsQuery,
} from './reviews.schema.js';
import { createBookingReview, listHotelReviews } from './reviews.service.js';

export const reviewsRouter = Router();

reviewsRouter.post(
  '/bookings/:id/review',
  requireAuth,
  requireRole('CUSTOMER'),
  validateParams(reviewTargetIdParamSchema),
  validateBody(createReviewSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { id: bigint };
    const review = await createBookingReview(req.user.id, params.id, req.body);
    res.status(201).json(review);
  },
);

reviewsRouter.get(
  '/hotels/:id/reviews',
  validateParams(reviewTargetIdParamSchema),
  validateQuery(listHotelReviewsQuerySchema),
  async (req, res) => {
    const params = req.params as unknown as { id: bigint };
    const query = req.query as unknown as ListHotelReviewsQuery;
    const result = await listHotelReviews(params.id, query);
    res.status(200).json(result);
  },
);
