import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { bumpSearchVersion, cacheDel } from '../../lib/redis.js';
import { publicHotelCacheKey } from '../hotels/hotels.service.js';
import type { CreateReviewInput, ListHotelReviewsQuery } from './reviews.schema.js';

export interface ReviewDto {
  id: string;
  bookingId: string;
  customerId: string;
  customerName?: string;
  hotelId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Creates a 1-5 star review for a completed booking owned by `customerId` (BR01 + BR12 DB trigger). */
export async function createBookingReview(
  customerId: bigint,
  bookingId: bigint,
  input: CreateReviewInput,
): Promise<ReviewDto> {
  const booking = await prisma.bookings.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      customer_id: true,
      hotel_id: true,
    },
  });

  if (!booking) {
    throw new AppError(404, 'REVIEW_BOOKING_NOT_FOUND', 'Booking not found');
  }
  if (booking.customer_id !== customerId) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own this booking');
  }

  const created = await prisma.reviews.create({
    data: {
      booking_id: booking.id,
      customer_id: customerId,
      hotel_id: booking.hotel_id,
      rating: input.rating,
      comment: input.comment ?? null,
    },
  });

  await Promise.all([
    cacheDel(publicHotelCacheKey(booking.hotel_id)),
    bumpSearchVersion(),
  ]);

  return {
    id: created.id.toString(),
    bookingId: created.booking_id.toString(),
    customerId: created.customer_id.toString(),
    hotelId: created.hotel_id.toString(),
    rating: created.rating,
    comment: created.comment,
    createdAt: created.created_at.toISOString(),
    updatedAt: created.updated_at.toISOString(),
  };
}

/** Lists public reviews for an approved active hotel ordered newest first. */
export async function listHotelReviews(hotelId: bigint, query: ListHotelReviewsQuery) {
  const hotel = await prisma.hotels.findFirst({
    where: {
      id: hotelId,
      approval_status: 'APPROVED',
      is_active: true,
    },
    select: { id: true },
  });

  if (!hotel) {
    throw new AppError(404, 'HOTEL_NOT_FOUND', 'Hotel not found or not publicly available');
  }

  const skip = (query.page - 1) * query.pageSize;

  const [agg, rows] = await Promise.all([
    prisma.reviews.aggregate({
      where: { hotel_id: hotelId },
      _count: { id: true },
      _avg: { rating: true },
    }),
    prisma.reviews.findMany({
      where: { hotel_id: hotelId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip,
      take: query.pageSize,
      select: {
        id: true,
        booking_id: true,
        customer_id: true,
        hotel_id: true,
        rating: true,
        comment: true,
        created_at: true,
        updated_at: true,
        users: {
          select: { full_name: true },
        },
      },
    }),
  ]);

  const total = agg._count.id;
  const avgRating = agg._avg.rating !== null ? Number(Number(agg._avg.rating).toFixed(2)) : 0;

  return {
    hotelId: hotelId.toString(),
    avgRating,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
    items: rows.map((row) => ({
      id: row.id.toString(),
      bookingId: row.booking_id.toString(),
      customerId: row.customer_id.toString(),
      customerName: row.users.full_name,
      hotelId: row.hotel_id.toString(),
      rating: row.rating,
      comment: row.comment,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    })),
  };
}
