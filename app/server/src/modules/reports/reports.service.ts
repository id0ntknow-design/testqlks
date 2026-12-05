import { Prisma } from '@prisma/client';
import { isValidIsoDate } from '../../lib/dates.js';
import { prisma } from '../../lib/prisma.js';
import { assertHotelOwnership } from '../../middlewares/auth.js';
import type {
  AdminAuditLogsQuery,
  PartnerHotelReportQuery,
  PartnerOccupancyQuery,
} from './reports.schema.js';

interface DailyOccupancyRow {
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  stay_date: Date;
  total_allotment: number;
  booked_count: number;
  held_count: number;
  available_rooms: number;
  occupancy_rate_pct: Prisma.Decimal | number | string | null;
}

interface SoldOutRoomTypeRow {
  hotel_id: bigint;
  hotel_code: string;
  room_type_id: bigint;
  room_type_code: string;
  room_type_name: string;
  sold_out_days: number;
}

interface PaymentSummaryViewRow {
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  partner_id: bigint;
  active_or_completed_bookings: number;
  total_charged: Prisma.Decimal | number | string;
  total_refunded: Prisma.Decimal | number | string;
  net_collected: Prisma.Decimal | number | string;
}

interface MonthlyPaymentRow {
  pay_month: Date;
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  total_charged: Prisma.Decimal | number | string;
  total_refunded: Prisma.Decimal | number | string;
  net_collected: Prisma.Decimal | number | string;
}

interface DailyCumulativeRow {
  hotel_id: bigint;
  hotel_code: string;
  pay_date: Date;
  daily_net: Prisma.Decimal | number | string;
  cumulative_net: Prisma.Decimal | number | string;
}

interface CancelStatsRow {
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  total_orders: number;
  cancelled_orders: number;
  cancel_rate_pct: Prisma.Decimal | number | string | null;
}

interface MonthlyOccupancyRow {
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  stay_month: Date;
  total_allotment: number;
  total_booked: number;
  occupancy_pct: Prisma.Decimal | number | string | null;
}

interface UnreviewedBookingRow {
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  booking_id: bigint;
  booking_code: string;
  check_out_date: Date;
}

function buildHotelFilter(column: string, hotelId?: bigint): Prisma.Sql {
  if (hotelId === undefined) return Prisma.empty;
  return Prisma.sql`AND ${Prisma.raw(column)} = ${hotelId}::bigint`;
}

/** Returns partner occupancy metrics from `v_hotel_daily_occupancy` + `Q09` (BR01). */
export async function getPartnerOccupancyReport(
  partnerId: bigint,
  query: PartnerOccupancyQuery,
) {
  if (query.hotelId !== undefined) {
    await assertHotelOwnership(partnerId, query.hotelId);
  }

  const hotelFilter = buildHotelFilter('h.id', query.hotelId);
  const fromFilter =
    query.from !== undefined ? Prisma.sql`AND v.stay_date >= ${query.from}::date` : Prisma.empty;
  const toFilter =
    query.to !== undefined ? Prisma.sql`AND v.stay_date <= ${query.to}::date` : Prisma.empty;

  const [dailyRows, soldOutRows] = await Promise.all([
    prisma.$queryRaw<DailyOccupancyRow[]>`
      SELECT
        v.hotel_id,
        v.hotel_code,
        v.hotel_name,
        v.stay_date,
        v.total_allotment,
        v.booked_count,
        v.held_count,
        v.available_rooms,
        v.occupancy_rate_pct
      FROM v_hotel_daily_occupancy v
      JOIN hotels h ON h.id = v.hotel_id
      WHERE h.partner_id = ${partnerId}::bigint
        ${hotelFilter}
        ${fromFilter}
        ${toFilter}
      ORDER BY v.stay_date ASC, v.hotel_code ASC
    `,
    prisma.$queryRaw<SoldOutRoomTypeRow[]>`
      SELECT
        h.id AS hotel_id,
        h.code AS hotel_code,
        rt.id AS room_type_id,
        rt.code AS room_type_code,
        rt.name AS room_type_name,
        COUNT(*) FILTER (
          WHERE ri.is_closed = FALSE
            AND ri.total_allotment > 0
            AND ri.booked_count = ri.total_allotment
        )::int AS sold_out_days
      FROM room_inventory ri
      JOIN room_types rt ON rt.id = ri.room_type_id
      JOIN hotels h ON h.id = rt.hotel_id
      WHERE h.partner_id = ${partnerId}::bigint
        ${hotelFilter}
        AND ri.stay_date >= DATE_TRUNC('month', CURRENT_DATE)::date
        AND ri.stay_date < (DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month')::date
      GROUP BY h.id, h.code, rt.id, rt.code, rt.name
      ORDER BY sold_out_days DESC, h.code ASC, rt.code ASC
    `,
  ]);

  return {
    dailyOccupancy: dailyRows.map((row) => ({
      hotelId: row.hotel_id.toString(),
      hotelCode: row.hotel_code,
      hotelName: row.hotel_name,
      stayDate: row.stay_date.toISOString().slice(0, 10),
      totalAllotment: Number(row.total_allotment),
      bookedCount: Number(row.booked_count),
      heldCount: Number(row.held_count),
      availableRooms: Number(row.available_rooms),
      occupancyRatePct:
        row.occupancy_rate_pct !== null ? Number(row.occupancy_rate_pct) : 0,
    })),
    soldOutRoomTypes: soldOutRows.map((row) => ({
      hotelId: row.hotel_id.toString(),
      hotelCode: row.hotel_code,
      roomTypeId: row.room_type_id.toString(),
      roomTypeCode: row.room_type_code,
      roomTypeName: row.room_type_name,
      soldOutDays: Number(row.sold_out_days),
    })),
  };
}

/** Returns partner payment summaries from `v_hotel_payment_summary` + `Q08` + `Q10` (BR01). */
export async function getPartnerPaymentsReport(
  partnerId: bigint,
  query: PartnerHotelReportQuery,
) {
  if (query.hotelId !== undefined) {
    await assertHotelOwnership(partnerId, query.hotelId);
  }

  const viewHotelFilter = buildHotelFilter('hotel_id', query.hotelId);
  const hotelFilter = buildHotelFilter('h.id', query.hotelId);

  const [summaryRows, monthlyRows, cumulativeRows] = await Promise.all([
    prisma.$queryRaw<PaymentSummaryViewRow[]>`
      SELECT
        hotel_id,
        hotel_code,
        hotel_name,
        partner_id,
        active_or_completed_bookings::int,
        total_charged,
        total_refunded,
        net_collected
      FROM v_hotel_payment_summary
      WHERE partner_id = ${partnerId}::bigint
        ${viewHotelFilter}
      ORDER BY net_collected DESC, hotel_code ASC
    `,
    prisma.$queryRaw<MonthlyPaymentRow[]>`
      WITH booking_pay_agg AS (
        SELECT
          DATE_TRUNC('month', COALESCE(p.paid_at, p.created_at))::date AS pay_month,
          b.hotel_id,
          COALESCE(SUM(p.amount) FILTER (WHERE p.payment_type = 'CHARGE' AND p.status = 'SUCCESS'), 0)::numeric(18, 0) AS charged_amt,
          COALESCE(SUM(p.amount) FILTER (WHERE p.payment_type = 'REFUND' AND p.status = 'SUCCESS'), 0)::numeric(18, 0) AS refunded_amt
        FROM payments p
        JOIN bookings b ON b.id = p.booking_id
        GROUP BY DATE_TRUNC('month', COALESCE(p.paid_at, p.created_at))::date, b.hotel_id
      )
      SELECT
        bpa.pay_month,
        h.id AS hotel_id,
        h.code AS hotel_code,
        h.name AS hotel_name,
        bpa.charged_amt AS total_charged,
        bpa.refunded_amt AS total_refunded,
        (bpa.charged_amt - bpa.refunded_amt) AS net_collected
      FROM booking_pay_agg bpa
      JOIN hotels h ON h.id = bpa.hotel_id
      WHERE h.partner_id = ${partnerId}::bigint
        ${hotelFilter}
      ORDER BY bpa.pay_month DESC, net_collected DESC, h.code ASC
    `,
    prisma.$queryRaw<DailyCumulativeRow[]>`
      WITH daily_hotel_net AS (
        SELECT
          h.id AS hotel_id,
          h.code AS hotel_code,
          DATE_TRUNC('day', COALESCE(p.paid_at, p.created_at))::date AS pay_date,
          SUM(CASE WHEN p.payment_type = 'CHARGE' THEN p.amount ELSE -p.amount END)::numeric(18, 0) AS daily_net
        FROM payments p
        JOIN bookings b ON b.id = p.booking_id
        JOIN hotels h ON h.id = b.hotel_id
        WHERE p.status = 'SUCCESS'
          AND h.partner_id = ${partnerId}::bigint
          ${hotelFilter}
        GROUP BY h.id, h.code, DATE_TRUNC('day', COALESCE(p.paid_at, p.created_at))::date
      )
      SELECT
        hotel_id,
        hotel_code,
        pay_date,
        daily_net,
        SUM(daily_net) OVER (
          PARTITION BY hotel_id
          ORDER BY pay_date ASC
          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        )::numeric(18, 0) AS cumulative_net
      FROM daily_hotel_net
      ORDER BY hotel_code ASC, pay_date ASC
    `,
  ]);

  return {
    hotelSummaries: summaryRows.map((row) => ({
      hotelId: row.hotel_id.toString(),
      hotelCode: row.hotel_code,
      hotelName: row.hotel_name,
      partnerId: row.partner_id.toString(),
      activeOrCompletedBookings: Number(row.active_or_completed_bookings),
      totalCharged: Number(row.total_charged),
      totalRefunded: Number(row.total_refunded),
      netCollected: Number(row.net_collected),
    })),
    monthlyBreakdown: monthlyRows.map((row) => ({
      payMonth: row.pay_month.toISOString().slice(0, 10),
      hotelId: row.hotel_id.toString(),
      hotelCode: row.hotel_code,
      hotelName: row.hotel_name,
      totalCharged: Number(row.total_charged),
      totalRefunded: Number(row.total_refunded),
      netCollected: Number(row.net_collected),
    })),
    dailyCumulative: cumulativeRows.map((row) => ({
      hotelId: row.hotel_id.toString(),
      hotelCode: row.hotel_code,
      payDate: row.pay_date.toISOString().slice(0, 10),
      dailyNet: Number(row.daily_net),
      cumulativeNet: Number(row.cumulative_net),
    })),
  };
}

/** Returns partner operational overview (`Q13` cancel rate, `Q14` monthly occupancy, `Q17` unreviewed completed bookings) (BR01). */
export async function getPartnerOverviewReport(
  partnerId: bigint,
  query: PartnerHotelReportQuery,
) {
  if (query.hotelId !== undefined) {
    await assertHotelOwnership(partnerId, query.hotelId);
  }

  const hotelFilter = buildHotelFilter('h.id', query.hotelId);

  const [cancelRows, monthlyRows, unreviewedRows] = await Promise.all([
    prisma.$queryRaw<CancelStatsRow[]>`
      WITH hotel_cancel_stats AS (
        SELECT
          h.id AS hotel_id,
          h.code AS hotel_code,
          h.name AS hotel_name,
          COUNT(b.id)::int AS total_orders,
          COUNT(b.id) FILTER (WHERE b.status = 'CANCELLED')::int AS cancelled_orders
        FROM hotels h
        JOIN bookings b ON b.hotel_id = h.id
        WHERE h.partner_id = ${partnerId}::bigint
          ${hotelFilter}
        GROUP BY h.id, h.code, h.name
        HAVING COUNT(b.id) >= 1
      )
      SELECT
        hotel_id,
        hotel_code,
        hotel_name,
        total_orders,
        cancelled_orders,
        ROUND(cancelled_orders::numeric * 100.0 / NULLIF(total_orders, 0), 2) AS cancel_rate_pct
      FROM hotel_cancel_stats
      ORDER BY cancel_rate_pct DESC, total_orders DESC, hotel_code ASC
    `,
    prisma.$queryRaw<MonthlyOccupancyRow[]>`
      SELECT
        h.id AS hotel_id,
        h.code AS hotel_code,
        h.name AS hotel_name,
        DATE_TRUNC('month', ri.stay_date)::date AS stay_month,
        SUM(ri.total_allotment)::int AS total_allotment,
        SUM(ri.booked_count)::int AS total_booked,
        ROUND(SUM(ri.booked_count)::numeric * 100.0 / NULLIF(SUM(ri.total_allotment), 0), 2) AS occupancy_pct
      FROM hotels h
      JOIN room_types rt ON rt.hotel_id = h.id
      JOIN room_inventory ri ON ri.room_type_id = rt.id
      WHERE h.partner_id = ${partnerId}::bigint
        ${hotelFilter}
      GROUP BY h.id, h.code, h.name, DATE_TRUNC('month', ri.stay_date)::date
      ORDER BY stay_month DESC, occupancy_pct DESC, h.code ASC
    `,
    prisma.$queryRaw<UnreviewedBookingRow[]>`
      SELECT
        h.id AS hotel_id,
        h.code AS hotel_code,
        h.name AS hotel_name,
        b.id AS booking_id,
        b.booking_code,
        b.check_out_date
      FROM bookings b
      JOIN hotels h ON h.id = b.hotel_id
      LEFT JOIN reviews r ON r.booking_id = b.id
      WHERE h.partner_id = ${partnerId}::bigint
        ${hotelFilter}
        AND b.status = 'COMPLETED'
        AND r.id IS NULL
      ORDER BY h.code ASC, b.check_out_date DESC, b.id DESC
    `,
  ]);

  return {
    cancellationStats: cancelRows.map((row) => ({
      hotelId: row.hotel_id.toString(),
      hotelCode: row.hotel_code,
      hotelName: row.hotel_name,
      totalOrders: Number(row.total_orders),
      cancelledOrders: Number(row.cancelled_orders),
      cancelRatePct: row.cancel_rate_pct !== null ? Number(row.cancel_rate_pct) : 0,
    })),
    monthlyOccupancy: monthlyRows.map((row) => ({
      hotelId: row.hotel_id.toString(),
      hotelCode: row.hotel_code,
      hotelName: row.hotel_name,
      stayMonth: row.stay_month.toISOString().slice(0, 10),
      totalAllotment: Number(row.total_allotment),
      totalBooked: Number(row.total_booked),
      occupancyPct: row.occupancy_pct !== null ? Number(row.occupancy_pct) : 0,
    })),
    unreviewedCompletedBookings: unreviewedRows.map((row) => ({
      hotelId: row.hotel_id.toString(),
      hotelCode: row.hotel_code,
      hotelName: row.hotel_name,
      bookingId: row.booking_id.toString(),
      bookingCode: row.booking_code,
      checkOutDate: row.check_out_date.toISOString().slice(0, 10),
    })),
  };
}

function extractAuditState(data: Prisma.JsonValue | null): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const rec = data as Record<string, unknown>;
  if (typeof rec.status === 'string') return rec.status;
  if (typeof rec.approval_status === 'string') return rec.approval_status;
  return null;
}

function parseBoundaryDate(value: string, bound: 'start' | 'end'): Date {
  if (isValidIsoDate(value)) {
    return new Date(`${value}T${bound === 'start' ? '00:00:00.000Z' : '23:59:59.999Z'}`);
  }
  return new Date(value);
}

/** Queries paginated `audit_logs` for ADMIN with entity, actor, action, and date-range filters (`Q20`). */
export async function listAdminAuditLogs(query: AdminAuditLogsQuery) {
  const createdAtFilter: Prisma.DateTimeFilter = {};
  if (query.from !== undefined) {
    createdAtFilter.gte = parseBoundaryDate(query.from, 'start');
  }
  if (query.to !== undefined) {
    createdAtFilter.lte = parseBoundaryDate(query.to, 'end');
  }

  const where: Prisma.audit_logsWhereInput = {
    ...(query.entityType !== undefined ? { entity_type: query.entityType } : {}),
    ...(query.entityId !== undefined ? { entity_id: query.entityId } : {}),
    ...(query.actorId !== undefined ? { actor_id: query.actorId } : {}),
    ...(query.action !== undefined ? { action: query.action.toUpperCase() } : {}),
    ...(query.from !== undefined || query.to !== undefined ? { created_at: createdAtFilter } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.audit_logs.count({ where }),
    prisma.audit_logs.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip,
      take: query.pageSize,
      include: {
        users: {
          select: {
            full_name: true,
            email: true,
            role: true,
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
      actorId: row.actor_id !== null ? row.actor_id.toString() : null,
      actorName: row.users?.full_name ?? 'SYSTEM',
      actorEmail: row.users?.email ?? null,
      actorRole: row.users?.role ?? null,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      oldState: extractAuditState(row.old_data),
      newState: extractAuditState(row.new_data),
      oldData: row.old_data,
      newData: row.new_data,
      createdAt: row.created_at.toISOString(),
    })),
  };
}
