import { z } from 'zod';
import { isoDateSchema } from '../../lib/dates.js';

const amenityCodesTransform = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((raw) => {
    if (!raw) return [];
    const parts = Array.isArray(raw) ? raw.flatMap((s) => s.split(',')) : raw.split(',');
    const normalized = parts.map((code) => code.trim().toUpperCase()).filter(Boolean);
    return Array.from(new Set(normalized)).sort();
  });

const bypassCacheTransform = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .optional()
  .default(false)
  .transform((value) => value === true || value === 'true' || value === '1');

/** Validates `GET /api/v1/hotels/search` query parameters. */
export const searchHotelsQuerySchema = z
  .object({
    locationCode: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .transform((value) => value.toUpperCase())
      .optional(),
    checkIn: isoDateSchema,
    checkOut: isoDateSchema,
    guests: z.coerce.number().int().min(1).max(100).default(1),
    roomsNeeded: z.coerce.number().int().min(1).max(50).default(1),
    amenityCodes: amenityCodesTransform,
    starRating: z.coerce.number().int().min(1).max(5).optional(),
    bypassCache: bypassCacheTransform,
  })
  .refine((data) => data.checkOut > data.checkIn, {
    message: 'checkOut must be after checkIn',
    path: ['checkOut'],
  });

export type SearchHotelsQuery = z.infer<typeof searchHotelsQuerySchema>;
