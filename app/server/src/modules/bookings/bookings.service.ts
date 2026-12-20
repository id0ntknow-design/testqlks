import { Prisma } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { bumpSearchVersion } from '../../lib/redis.js';
import { withDeadlockRetry } from '../../lib/retry.js';
import { assertHotelOwnership, type AuthUser } from '../../middlewares/auth.js';
import type {
  BookingHoldInput,
  BookingQuoteInput,
  ListMyBookingsQuery,
  ListPartnerBookingsQuery,
  TodayCheckinsQuery,
} from './bookings.schema.js';

export interface BookingQuoteDto {
  hotelId: string;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  totalAmount: number;
}

export interface BookingHoldDto {
  bookingId: string;
  bookingCode: string;
  status: string;
  totalAmount: number;
  holdExpiresAt: string | null;
}

export interface BookingPaymentDto {
  paymentId: string;
  bookingId: string;
  status: string;
  paymentStatus: string;
}

export interface BookingCancelDto {
  bookingId: string;
  status: string;
  refundAmount: number;
}

export interface TodayCheckinItemDto {
  bookingId: string;
  bookingCode: string;
  status: string;
  hotelId: string;
  hotelCode: string;
  hotelName: string;
  customerName: string;
  checkInDate: string;
  checkOutDate: string;
  guestCount: number;
  totalAmount: number;
  roomsNeeded: number;
}

function serializeItemsForSp(items: Array<{ roomTypeId: bigint; quantity: number }>): string {
  return JSON.stringify(
    items.map((item) => ({
      room_type_id: item.roomTypeId.toString(),
      quantity: item.quantity,
    })),
  );
}

/** Calculates a multi-room-type booking quote via PostgreSQL `fn_calculate_booking_quote`. */
export async function quoteBooking(input: BookingQuoteInput): Promise<BookingQuoteDto> {
  const itemsJson = serializeItemsForSp(input.items);
  const rows = await prisma.$queryRaw<
    Array<{ total_amount: Prisma.Decimal | number | string; nights: number }>
  >`
    SELECT total_amount, nights
    FROM fn_calculate_booking_quote(
      ${input.hotelId}::bigint,
      ${itemsJson}::jsonb,
      ${input.checkInDate}::date,
      ${input.checkOutDate}::date
    )
  `;

  const row = rows[0];
  if (!row) {
    throw new AppError(500, 'QUOTE_FAILED', 'Failed to compute booking quote');
  }

  return {
    hotelId: input.hotelId.toString(),
    checkInDate: input.checkInDate,
    checkOutDate: input.checkOutDate,
    nights: Number(row.nights),
    totalAmount: Number(row.total_amount),
  };
}

/** Creates an atomic `HOLD` booking via `sp_create_booking_hold` and invalidates search cache. */
export async function holdBooking(
  customerId: bigint,
  input: BookingHoldInput,
): Promise<BookingHoldDto> {
  const itemsJson = serializeItemsForSp(input.items);

  const spRows = await withDeadlockRetry(() =>
    prisma.$queryRaw<Array<{ p_booking_id: bigint; p_booking_code: string }>>`
      CALL sp_create_booking_hold(
        ${customerId}::bigint,
        ${input.hotelId}::bigint,
        ${itemsJson}::jsonb,
        ${input.checkInDate}::date,
        ${input.checkOutDate}::date,
        ${input.guestCount}::smallint,
        ${input.holdMinutes}::int,
        NULL::bigint,
        NULL::varchar
      )
    `,
  );

  const created = spRows[0];
  if (!created?.p_booking_id) {
    throw new AppError(500, 'BOOKING_HOLD_FAILED', 'Stored procedure did not return bookingId');
  }

  const booking = await prisma.bookings.findUniqueOrThrow({
    where: { id: created.p_booking_id },
    select: {
      id: true,
      booking_code: true,
      status: true,
      total_amount: true,
      hold_expires_at: true,
    },
  });

  await bumpSearchVersion();

  return {
    bookingId: booking.id.toString(),
    bookingCode: booking.booking_code,
    status: booking.status,
    totalAmount: Number(booking.total_amount),
    holdExpiresAt: booking.hold_expires_at ? booking.hold_expires_at.toISOString() : null,
  };
}

/** Confirms booking payment idempotently via `sp_confirm_booking_payment` (BR01) and bumps search cache. */
export async function payBooking(
  customerId: bigint,
  bookingId: bigint,
  method: string,
  idempotencyKey: string | undefined,
): Promise<BookingPaymentDto> {
  const trimmedKey = idempotencyKey?.trim() ?? '';
  if (!trimmedKey) {
    throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');
  }
  if (trimmedKey.length > 100) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key must not exceed 100 characters');
  }

  const booking = await prisma.bookings.findUnique({
    where: { id: bookingId },
    select: { id: true, customer_id: true },
  });
  if (!booking) {
    throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  }
  if (booking.customer_id !== customerId) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own this booking');
  }

  const spRows = await withDeadlockRetry(() =>
    prisma.$queryRaw<Array<{ p_payment_id: bigint }>>`
      CALL sp_confirm_booking_payment(
        ${bookingId}::bigint,
        ${method}::varchar,
        ${trimmedKey}::varchar,
        NULL::bigint
      )
    `,
  );

  const paymentRow = spRows[0];
  if (!paymentRow?.p_payment_id) {
    throw new AppError(500, 'PAYMENT_FAILED', 'Stored procedure did not return paymentId');
  }

  await bumpSearchVersion();

  const [updatedBooking, payment] = await Promise.all([
    prisma.bookings.findUniqueOrThrow({
      where: { id: bookingId },
      select: { status: true },
    }),
    prisma.payments.findUniqueOrThrow({
      where: { id: paymentRow.p_payment_id },
      select: { id: true, status: true },
    }),
  ]);

  return {
    paymentId: payment.id.toString(),
    bookingId: bookingId.toString(),
    status: updatedBooking.status,
    paymentStatus: payment.status,
  };
}

/** Cancels a pre-check-in booking via `sp_cancel_booking` (BR01 customer or hotel partner) and bumps search cache. */
export async function cancelBooking(
  actor: AuthUser,
  bookingId: bigint,
  reason: string,
  idempotencyKey: string | null,
): Promise<BookingCancelDto> {
  if (idempotencyKey !== null && idempotencyKey.length > 100) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key must not exceed 100 characters');
  }

  const booking = await prisma.bookings.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      customer_id: true,
      hotels: { select: { partner_id: true } },
    },
  });
  if (!booking) {
    throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  }

  const isCustomerOwner = actor.role === 'CUSTOMER' && booking.customer_id === actor.id;
  const isPartnerOwner = actor.role === 'PARTNER' && booking.hotels.partner_id === actor.id;
  if (!isCustomerOwner && !isPartnerOwner) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to cancel this booking');
  }

  const spRows = await withDeadlockRetry(() =>
    prisma.$queryRaw<Array<{ p_refund_amount: Prisma.Decimal | number | string | null }>>`
      CALL sp_cancel_booking(
        ${bookingId}::bigint,
        ${actor.id}::bigint,
        ${reason}::text,
        ${idempotencyKey}::varchar,
        NULL::numeric
      )
    `,
  );

  await bumpSearchVersion();

  return {
    bookingId: bookingId.toString(),
    status: 'CANCELLED',
    refundAmount: Number(spRows[0]?.p_refund_amount ?? 0),
  };
}

/** Lists paginated bookings belonging to the authenticated customer (omits `stay_period`). */
export async function listMyBookings(customerId: bigint, query: ListMyBookingsQuery) {
  const where: Prisma.bookingsWhereInput = {
    customer_id: customerId,
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.bookings.count({ where }),
    prisma.bookings.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip,
      take: query.pageSize,
      select: {
        id: true,
        booking_code: true,
        hotel_id: true,
        check_in_date: true,
        check_out_date: true,
        guest_count: true,
        status: true,
        total_amount: true,
        hold_expires_at: true,
        cancelled_at: true,
        created_at: true,
        hotels: {
          select: {
            id: true,
            code: true,
            name: true,
            address: true,
            star_rating: true,
          },
        },
        booking_items_booking_items_booking_idTobookings: {
          orderBy: { line_no: 'asc' },
          select: {
            line_no: true,
            room_type_id: true,
            assigned_room_id: true,
            quantity: true,
            nights: true,
            unit_price_avg: true,
            line_total: true,
            is_active_stay: true,
            room_types: {
              select: { code: true, name: true },
            },
          },
        },
        reviews: {
          select: { id: true, rating: true },
        },
      },
    }),
  ]);

  return {
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
    items: rows.map((row) => ({
      id: row.id.toString(),
      bookingCode: row.booking_code,
      hotelId: row.hotel_id.toString(),
      hotel: {
        id: row.hotels.id.toString(),
        code: row.hotels.code,
        name: row.hotels.name,
        address: row.hotels.address,
        starRating: row.hotels.star_rating,
      },
      checkInDate: row.check_in_date.toISOString().slice(0, 10),
      checkOutDate: row.check_out_date.toISOString().slice(0, 10),
      guestCount: row.guest_count,
      status: row.status,
      totalAmount: Number(row.total_amount),
      holdExpiresAt: row.hold_expires_at ? row.hold_expires_at.toISOString() : null,
      cancelledAt: row.cancelled_at ? row.cancelled_at.toISOString() : null,
      createdAt: row.created_at.toISOString(),
      items: row.booking_items_booking_items_booking_idTobookings.map((item) => ({
        lineNo: item.line_no,
        roomTypeId: item.room_type_id.toString(),
        roomTypeCode: item.room_types.code,
        roomTypeName: item.room_types.name,
        assignedRoomId: item.assigned_room_id !== null ? item.assigned_room_id.toString() : null,
        quantity: item.quantity,
        nights: item.nights,
        unitPriceAvg: Number(item.unit_price_avg),
        lineTotal: Number(item.line_total),
        isActiveStay: item.is_active_stay,
      })),
      review: row.reviews
        ? { id: row.reviews.id.toString(), rating: row.reviews.rating }
        : null,
    })),
  };
}

/** Fetches booking details (`items` without `stay_period`, `nightRates`, `payments`) enforcing BR01. */
export async function getBookingDetail(actor: AuthUser, bookingId: bigint) {
  const booking = await prisma.bookings.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      booking_code: true,
      customer_id: true,
      hotel_id: true,
      policy_id: true,
      check_in_date: true,
      check_out_date: true,
      guest_count: true,
      status: true,
      free_cancel_hours_snapshot: true,
      penalty_percent_snapshot: true,
      total_amount: true,
      hold_expires_at: true,
      cancelled_at: true,
      cancel_reason: true,
      created_at: true,
      updated_at: true,
      users: {
        select: { id: true, full_name: true, email: true, phone: true },
      },
      hotels: {
        select: {
          id: true,
          partner_id: true,
          code: true,
          name: true,
          address: true,
          star_rating: true,
        },
      },
      cancellation_policies: {
        select: { id: true, name: true },
      },
      booking_items_booking_items_booking_idTobookings: {
        orderBy: { line_no: 'asc' },
        select: {
          line_no: true,
          room_type_id: true,
          assigned_room_id: true,
          quantity: true,
          nights: true,
          unit_price_avg: true,
          line_total: true,
          is_active_stay: true,
          room_types: {
            select: { code: true, name: true },
          },
          rooms: {
            select: { id: true, room_number: true, floor: true },
          },
        },
      },
      booking_night_rates: {
        orderBy: [{ room_type_id: 'asc' }, { stay_date: 'asc' }],
        select: {
          room_type_id: true,
          stay_date: true,
          quantity: true,
          nightly_price_snapshot: true,
        },
      },
      payments: {
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          payment_type: true,
          method: true,
          amount: true,
          status: true,
          idempotency_key: true,
          paid_at: true,
          created_at: true,
        },
      },
      reviews: {
        select: {
          id: true,
          rating: true,
          comment: true,
          created_at: true,
        },
      },
    },
  });

  if (!booking) {
    throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  }

  const allowed =
    actor.role === 'ADMIN' ||
    (actor.role === 'CUSTOMER' && booking.customer_id === actor.id) ||
    (actor.role === 'PARTNER' && booking.hotels.partner_id === actor.id);

  if (!allowed) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this booking');
  }

  let totalCharged = 0;
  let totalRefunded = 0;
  for (const pay of booking.payments) {
    if (pay.status === 'SUCCESS') {
      if (pay.payment_type === 'CHARGE') totalCharged += Number(pay.amount);
      if (pay.payment_type === 'REFUND') totalRefunded += Number(pay.amount);
    }
  }

  return {
    id: booking.id.toString(),
    bookingCode: booking.booking_code,
    customerId: booking.customer_id.toString(),
    customer: {
      id: booking.users.id.toString(),
      fullName: booking.users.full_name,
      email: booking.users.email,
      phone: booking.users.phone,
    },
    hotelId: booking.hotel_id.toString(),
    hotel: {
      id: booking.hotels.id.toString(),
      code: booking.hotels.code,
      name: booking.hotels.name,
      address: booking.hotels.address,
      starRating: booking.hotels.star_rating,
    },
    policySnapshot: {
      policyId: booking.policy_id.toString(),
      name: booking.cancellation_policies.name,
      freeCancelHours: booking.free_cancel_hours_snapshot,
      penaltyPercent: Number(booking.penalty_percent_snapshot),
    },
    checkInDate: booking.check_in_date.toISOString().slice(0, 10),
    checkOutDate: booking.check_out_date.toISOString().slice(0, 10),
    guestCount: booking.guest_count,
    status: booking.status,
    totalAmount: Number(booking.total_amount),
    totalCharged,
    totalRefunded,
    holdExpiresAt: booking.hold_expires_at ? booking.hold_expires_at.toISOString() : null,
    cancelledAt: booking.cancelled_at ? booking.cancelled_at.toISOString() : null,
    cancelReason: booking.cancel_reason,
    createdAt: booking.created_at.toISOString(),
    updatedAt: booking.updated_at.toISOString(),
    items: booking.booking_items_booking_items_booking_idTobookings.map((item) => ({
      lineNo: item.line_no,
      roomTypeId: item.room_type_id.toString(),
      roomTypeCode: item.room_types.code,
      roomTypeName: item.room_types.name,
      assignedRoomId: item.assigned_room_id !== null ? item.assigned_room_id.toString() : null,
      assignedRoom: item.rooms
        ? {
            id: item.rooms.id.toString(),
            roomNumber: item.rooms.room_number,
            floor: item.rooms.floor,
          }
        : null,
      quantity: item.quantity,
      nights: item.nights,
      unitPriceAvg: Number(item.unit_price_avg),
      lineTotal: Number(item.line_total),
      isActiveStay: item.is_active_stay,
    })),
    nightRates: booking.booking_night_rates.map((nr) => ({
      roomTypeId: nr.room_type_id.toString(),
      stayDate: nr.stay_date.toISOString().slice(0, 10),
      quantity: nr.quantity,
      nightlyPriceSnapshot: Number(nr.nightly_price_snapshot),
    })),
    payments: booking.payments.map((pay) => ({
      id: pay.id.toString(),
      paymentType: pay.payment_type,
      method: pay.method,
      amount: Number(pay.amount),
      status: pay.status,
      idempotencyKey: pay.idempotency_key,
      paidAt: pay.paid_at ? pay.paid_at.toISOString() : null,
      createdAt: pay.created_at.toISOString(),
    })),
    review: booking.reviews
      ? {
          id: booking.reviews.id.toString(),
          rating: booking.reviews.rating,
          comment: booking.reviews.comment,
          createdAt: booking.reviews.created_at.toISOString(),
        }
      : null,
  };
}

interface Q16TodayCheckinRow {
  booking_id: bigint;
  booking_code: string;
  status: string;
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  customer_name: string;
  check_in_date: Date;
  check_out_date: Date;
  guest_count: number;
  total_amount: Prisma.Decimal | number | string;
  rooms_needed: number;
}

/** Lists `CONFIRMED` check-ins for today (or specified date) belonging to the partner (Q16, BR01). */
export async function listPartnerTodayCheckins(
  partnerId: bigint,
  query: TodayCheckinsQuery,
): Promise<TodayCheckinItemDto[]> {
  if (query.hotelId !== undefined) {
    await assertHotelOwnership(partnerId, query.hotelId);
  }

  const hotelFilter =
    query.hotelId !== undefined ? Prisma.sql`AND h.id = ${query.hotelId}::bigint` : Prisma.empty;
  const dateFilter =
    query.date !== undefined
      ? Prisma.sql`AND b.check_in_date = ${query.date}::date`
      : Prisma.sql`AND b.check_in_date = CURRENT_DATE`;

  const rows = await prisma.$queryRaw<Q16TodayCheckinRow[]>`
    SELECT
      b.id AS booking_id,
      b.booking_code,
      b.status,
      h.id AS hotel_id,
      h.code AS hotel_code,
      h.name AS hotel_name,
      u.full_name AS customer_name,
      b.check_in_date,
      b.check_out_date,
      b.guest_count,
      b.total_amount,
      COUNT(bi.line_no)::int AS rooms_needed
    FROM bookings b
    JOIN hotels h ON h.id = b.hotel_id
    JOIN users u ON u.id = b.customer_id
    JOIN booking_items bi ON bi.booking_id = b.id
    WHERE h.partner_id = ${partnerId}::bigint
      AND b.status = 'CONFIRMED'
      ${hotelFilter}
      ${dateFilter}
    GROUP BY b.id, b.booking_code, b.status, h.id, h.code, h.name, u.full_name, b.check_in_date, b.check_out_date, b.guest_count, b.total_amount
    ORDER BY b.booking_code ASC
  `;

  return rows.map((row) => ({
    bookingId: row.booking_id.toString(),
    bookingCode: row.booking_code,
    status: row.status,
    hotelId: row.hotel_id.toString(),
    hotelCode: row.hotel_code,
    hotelName: row.hotel_name,
    customerName: row.customer_name,
    checkInDate: row.check_in_date.toISOString().slice(0, 10),
    checkOutDate: row.check_out_date.toISOString().slice(0, 10),
    guestCount: Number(row.guest_count),
    totalAmount: Number(row.total_amount),
    roomsNeeded: Number(row.rooms_needed),
  }));
}

/** Lists paginated bookings across hotels owned by the partner (BR01, omits `stay_period`). */
export async function listPartnerBookings(
  partnerId: bigint,
  query: ListPartnerBookingsQuery,
) {
  if (query.hotelId !== undefined) {
    await assertHotelOwnership(partnerId, query.hotelId);
  }

  const where: Prisma.bookingsWhereInput = {
    hotels: {
      partner_id: partnerId,
      ...(query.hotelId !== undefined ? { id: query.hotelId } : {}),
    },
    ...(query.status !== undefined ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.bookings.count({ where }),
    prisma.bookings.findMany({
      where,
      orderBy: [{ check_in_date: 'asc' }, { id: 'desc' }],
      skip,
      take: query.pageSize,
      select: {
        id: true,
        booking_code: true,
        hotel_id: true,
        check_in_date: true,
        check_out_date: true,
        guest_count: true,
        status: true,
        total_amount: true,
        hold_expires_at: true,
        cancelled_at: true,
        created_at: true,
        users: {
          select: { id: true, full_name: true, email: true, phone: true },
        },
        hotels: {
          select: { id: true, code: true, name: true },
        },
        booking_items_booking_items_booking_idTobookings: {
          orderBy: { line_no: 'asc' },
          select: {
            line_no: true,
            room_type_id: true,
            assigned_room_id: true,
            quantity: true,
            nights: true,
            unit_price_avg: true,
            line_total: true,
            is_active_stay: true,
            room_types: {
              select: { code: true, name: true },
            },
            rooms: {
              select: { id: true, room_number: true, floor: true },
            },
          },
        },
      },
    }),
  ]);

  return {
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
    items: rows.map((row) => ({
      id: row.id.toString(),
      bookingCode: row.booking_code,
      hotelId: row.hotel_id.toString(),
      hotel: {
        id: row.hotels.id.toString(),
        code: row.hotels.code,
        name: row.hotels.name,
      },
      customer: {
        id: row.users.id.toString(),
        fullName: row.users.full_name,
        email: row.users.email,
        phone: row.users.phone,
      },
      checkInDate: row.check_in_date.toISOString().slice(0, 10),
      checkOutDate: row.check_out_date.toISOString().slice(0, 10),
      guestCount: row.guest_count,
      status: row.status,
      totalAmount: Number(row.total_amount),
      holdExpiresAt: row.hold_expires_at ? row.hold_expires_at.toISOString() : null,
      cancelledAt: row.cancelled_at ? row.cancelled_at.toISOString() : null,
      createdAt: row.created_at.toISOString(),
      items: row.booking_items_booking_items_booking_idTobookings.map((item) => ({
        lineNo: item.line_no,
        roomTypeId: item.room_type_id.toString(),
        roomTypeCode: item.room_types.code,
        roomTypeName: item.room_types.name,
        assignedRoomId: item.assigned_room_id !== null ? item.assigned_room_id.toString() : null,
        assignedRoom: item.rooms
          ? {
              id: item.rooms.id.toString(),
              roomNumber: item.rooms.room_number,
              floor: item.rooms.floor,
            }
          : null,
        quantity: item.quantity,
        nights: item.nights,
        unitPriceAvg: Number(item.unit_price_avg),
        lineTotal: Number(item.line_total),
        isActiveStay: item.is_active_stay,
      })),
    })),
  };
}

async function assertPartnerOwnsBooking(partnerId: bigint, bookingId: bigint): Promise<void> {
  const booking = await prisma.bookings.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      hotels: { select: { partner_id: true } },
    },
  });
  if (!booking) {
    throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  }
  if (booking.hotels.partner_id !== partnerId) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own the hotel for this booking');
  }
}

/** Atomically assigns physical rooms and checks in a `CONFIRMED` booking via `sp_check_in_booking` (BR01 + GiST). */
export async function checkInBooking(
  partnerId: bigint,
  bookingId: bigint,
  roomIds: bigint[],
): Promise<{ bookingId: string; status: string; assignedRoomIds: string[] }> {
  await assertPartnerOwnsBooking(partnerId, bookingId);

  const roomIdTextArray = roomIds.map((id) => id.toString());
  await withDeadlockRetry(() =>
    prisma.$executeRaw`
      CALL sp_check_in_booking(
        ${bookingId}::bigint,
        ${roomIdTextArray}::text[]::bigint[],
        ${partnerId}::bigint
      )
    `,
  );

  return {
    bookingId: bookingId.toString(),
    status: 'CHECKED_IN',
    assignedRoomIds: roomIdTextArray,
  };
}

/** Completes a `CHECKED_IN` booking and releases physical rooms via `sp_check_out_booking` (BR01). */
export async function checkOutBooking(
  partnerId: bigint,
  bookingId: bigint,
): Promise<{ bookingId: string; status: string }> {
  await assertPartnerOwnsBooking(partnerId, bookingId);

  await withDeadlockRetry(() =>
    prisma.$executeRaw`
      CALL sp_check_out_booking(
        ${bookingId}::bigint,
        ${partnerId}::bigint
      )
    `,
  );

  return {
    bookingId: bookingId.toString(),
    status: 'COMPLETED',
  };
}

/** Releases expired `HOLD`/`PENDING_PAYMENT` bookings via `sp_release_expired_holds` and bumps search cache. */
export async function releaseExpiredHolds(): Promise<{ releasedCount: number }> {
  const rows = await withDeadlockRetry(() =>
    prisma.$queryRaw<Array<{ p_released_count: number | null }>>`
      CALL sp_release_expired_holds(NULL::int)
    `,
  );

  await bumpSearchVersion();

  return {
    releasedCount: Number(rows[0]?.p_released_count ?? 0),
  };
}
