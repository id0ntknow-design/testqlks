import { z } from 'zod';
import { isoDateSchema, isValidIsoDate } from '../../lib/dates.js';

const isoDateOrDateTimeSchema = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim() : val),
  z.union([isoDateSchema, z.string().datetime({ offset: true }), z.string().datetime()], {
    message: 'Must be a valid YYYY-MM-DD date or ISO-8601 timestamp',
  }),
);

/** Parses a `YYYY-MM-DD` or ISO-8601 timestamp string into a Date boundary. */
export function parseAuditBoundaryDate(value: string, bound: 'start' | 'end'): Date {
  if (isValidIsoDate(value)) {
    return new Date(`${value}T${bound === 'start' ? '00:00:00.000Z' : '23:59:59.999Z'}`);
  }
  return new Date(value);
}

/** Validates `GET /api/v1/partner/reports/occupancy` query params. */
export const partnerOccupancyQuerySchema = z
  .object({
    hotelId: z.coerce.bigint().positive().optional(),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
  })
  .refine((data) => !(data.from && data.to && data.to < data.from), {
    message: 'to must be on or after from',
    path: ['to'],
  });

/** Validates `GET /api/v1/partner/reports/payments|overview` query params. */
export const partnerHotelReportQuerySchema = z.object({
  hotelId: z.coerce.bigint().positive().optional(),
});

/** Validates `GET /api/v1/admin/audit-logs` query params. */
export const adminAuditLogsQuerySchema = z
  .object({
    entityType: z.string().trim().min(1).max(50).optional(),
    entityId: z.string().trim().min(1).max(64).optional(),
    actorId: z.coerce.bigint().positive().optional(),
    action: z.string().trim().min(1).max(50).optional(),
    from: isoDateOrDateTimeSchema.optional(),
    to: isoDateOrDateTimeSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .refine(
    (data) =>
      !(
        data.from &&
        data.to &&
        parseAuditBoundaryDate(data.to, 'end') < parseAuditBoundaryDate(data.from, 'start')
      ),
    {
      message: 'to must be on or after from',
      path: ['to'],
    },
  );

export type PartnerOccupancyQuery = z.infer<typeof partnerOccupancyQuerySchema>;
export type PartnerHotelReportQuery = z.infer<typeof partnerHotelReportQuerySchema>;
export type AdminAuditLogsQuery = z.infer<typeof adminAuditLogsQuerySchema>;
