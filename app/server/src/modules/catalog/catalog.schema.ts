import { z } from 'zod';

export const LOCATION_LEVELS = ['COUNTRY', 'PROVINCE', 'DISTRICT', 'AREA'] as const;
export const AMENITY_CATEGORIES = [
  'GENERAL',
  'ROOM',
  'DINING',
  'WELLNESS',
  'BUSINESS',
  'ACCESSIBILITY',
] as const;

/** Validates `:id` route param as a positive BigInt. */
export const catalogIdParamSchema = z.object({
  id: z.coerce.bigint().positive(),
});

/** Validates `POST /api/v1/admin/locations` body. */
export const createLocationSchema = z.object({
  parentId: z.coerce.bigint().positive().nullable().optional(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(150),
  level: z.enum(LOCATION_LEVELS),
});

/** Validates `PATCH /api/v1/admin/locations/:id` body. */
export const updateLocationSchema = z
  .object({
    parentId: z.coerce.bigint().positive().nullable().optional(),
    code: z
      .string()
      .trim()
      .min(2)
      .max(50)
      .transform((value) => value.toUpperCase())
      .optional(),
    name: z.string().trim().min(2).max(150).optional(),
    level: z.enum(LOCATION_LEVELS).optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one field must be provided for update',
  });

/** Validates `POST /api/v1/admin/amenities` body. */
export const createAmenitySchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  category: z.enum(AMENITY_CATEGORIES),
});

/** Validates `PATCH /api/v1/admin/amenities/:id` body. */
export const updateAmenitySchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(50)
      .transform((value) => value.toUpperCase())
      .optional(),
    name: z.string().trim().min(2).max(120).optional(),
    category: z.enum(AMENITY_CATEGORIES).optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one field must be provided for update',
  });

export type CreateLocationInput = z.infer<typeof createLocationSchema>;
export type UpdateLocationInput = z.infer<typeof updateLocationSchema>;
export type CreateAmenityInput = z.infer<typeof createAmenitySchema>;
export type UpdateAmenityInput = z.infer<typeof updateAmenitySchema>;
