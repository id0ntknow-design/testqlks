import { z } from 'zod';

export const HOTEL_APPROVAL_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
] as const;

/** Validates `:id` route param as a positive BigInt. */
export const hotelIdParamSchema = z.object({
  id: z.coerce.bigint().positive(),
});

/** Validates `POST /api/v1/partner/profile` body. */
export const upsertPartnerProfileSchema = z.object({
  businessName: z.string().trim().min(2).max(200),
  taxCode: z.string().trim().min(5).max(50),
  contactPhone: z.string().trim().min(8).max(20),
});

/** Validates `POST /api/v1/partner/hotels` body. */
export const createPartnerHotelSchema = z.object({
  locationId: z.coerce.bigint().positive(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(200),
  address: z.string().trim().min(5).max(300),
  description: z.string().trim().max(5000).nullable().optional(),
  starRating: z.coerce.number().int().min(1).max(5),
  amenityIds: z.array(z.coerce.bigint().positive()).optional().default([]),
});

/** Validates `PATCH /api/v1/partner/hotels/:id` body. */
export const updatePartnerHotelSchema = z
  .object({
    locationId: z.coerce.bigint().positive().optional(),
    name: z.string().trim().min(2).max(200).optional(),
    address: z.string().trim().min(5).max(300).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    starRating: z.coerce.number().int().min(1).max(5).optional(),
    isActive: z.boolean().optional(),
    amenityIds: z.array(z.coerce.bigint().positive()).optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one field must be provided for update',
  });

/** Validates `GET /api/v1/admin/hotels` query params. */
export const adminListHotelsQuerySchema = z.object({
  approvalStatus: z.enum(HOTEL_APPROVAL_STATUSES).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

/** Validates `PATCH /api/v1/admin/hotels/:id/approval` body. */
export const adminApproveHotelSchema = z.object({
  approvalStatus: z.enum(HOTEL_APPROVAL_STATUSES),
  isActive: z.boolean().optional(),
});

export type UpsertPartnerProfileInput = z.infer<typeof upsertPartnerProfileSchema>;
export type CreatePartnerHotelInput = z.infer<typeof createPartnerHotelSchema>;
export type UpdatePartnerHotelInput = z.infer<typeof updatePartnerHotelSchema>;
export type AdminListHotelsQuery = z.infer<typeof adminListHotelsQuerySchema>;
export type AdminApproveHotelInput = z.infer<typeof adminApproveHotelSchema>;
