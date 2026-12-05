import { z } from 'zod';
import { isoDateSchema } from '../../lib/dates.js';

export const ROOM_STATUSES = [
  'AVAILABLE',
  'OCCUPIED',
  'MAINTENANCE',
  'OUT_OF_SERVICE',
] as const;

export const hotelIdSubParamSchema = z.object({
  hotelId: z.coerce.bigint().positive(),
});

export const policyParamsSchema = z.object({
  hotelId: z.coerce.bigint().positive(),
  policyId: z.coerce.bigint().positive(),
});

export const roomTypeHotelParamsSchema = z.object({
  hotelId: z.coerce.bigint().positive(),
  roomTypeId: z.coerce.bigint().positive(),
});

export const roomTypeIdParamSchema = z.object({
  roomTypeId: z.coerce.bigint().positive(),
});

export const roomParamsSchema = z.object({
  roomTypeId: z.coerce.bigint().positive(),
  roomId: z.coerce.bigint().positive(),
});

/** Validates `POST /api/v1/partner/hotels/:hotelId/policies` body. */
export const createPolicySchema = z.object({
  name: z.string().trim().min(2).max(150),
  freeCancelHours: z.coerce.number().int().min(0),
  penaltyPercent: z.coerce.number().min(0).max(100),
  isDefault: z.boolean().optional().default(false),
});

/** Validates `PATCH /api/v1/partner/hotels/:hotelId/policies/:policyId` body. */
export const updatePolicySchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    freeCancelHours: z.coerce.number().int().min(0).optional(),
    penaltyPercent: z.coerce.number().min(0).max(100).optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one field must be provided for update',
  });

/** Validates `POST /api/v1/partner/hotels/:hotelId/room-types` body. */
export const createRoomTypeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(5000).nullable().optional(),
  maxAdults: z.coerce.number().int().min(1).max(20),
  maxChildren: z.coerce.number().int().min(0).max(20).optional().default(0),
  basePrice: z.coerce.number().int().min(0),
  totalRooms: z.coerce.number().int().min(1),
  isActive: z.boolean().optional().default(true),
});

/** Validates `PATCH /api/v1/partner/hotels/:hotelId/room-types/:roomTypeId` body. */
export const updateRoomTypeSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .transform((value) => value.toUpperCase())
      .optional(),
    name: z.string().trim().min(2).max(150).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    maxAdults: z.coerce.number().int().min(1).max(20).optional(),
    maxChildren: z.coerce.number().int().min(0).max(20).optional(),
    basePrice: z.coerce.number().int().min(0).optional(),
    totalRooms: z.coerce.number().int().min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one field must be provided for update',
  });

/** Validates `POST /api/v1/partner/room-types/:roomTypeId/rooms` body. */
export const createRoomSchema = z.object({
  roomNumber: z.string().trim().min(1).max(30),
  floor: z.coerce.number().int().min(-10).max(200).nullable().optional(),
  status: z.enum(ROOM_STATUSES).optional().default('AVAILABLE'),
});

/** Validates `PATCH /api/v1/partner/room-types/:roomTypeId/rooms/:roomId` body. */
export const updateRoomSchema = z
  .object({
    roomNumber: z.string().trim().min(1).max(30).optional(),
    floor: z.coerce.number().int().min(-10).max(200).nullable().optional(),
    status: z.enum(ROOM_STATUSES).optional(),
  })
  .refine((data) => Object.values(data).some((val) => val !== undefined), {
    message: 'At least one field must be provided for update',
  });

/** Validates `GET /api/v1/partner/room-types/:roomTypeId/available-rooms` query params. */
export const availableRoomsQuerySchema = z
  .object({
    checkIn: isoDateSchema,
    checkOut: isoDateSchema,
  })
  .refine((data) => data.checkOut > data.checkIn, {
    message: 'checkOut must be strictly after checkIn',
    path: ['checkOut'],
  });

/** Validates `GET /api/v1/partner/room-types/:roomTypeId/inventory` query params. */
export const inventoryQuerySchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
  })
  .refine((data) => data.to >= data.from, {
    message: 'to must be on or after from',
    path: ['to'],
  });

const inventoryItemSchema = z.object({
  stayDate: isoDateSchema,
  totalAllotment: z.coerce.number().int().min(0),
  nightlyPrice: z.coerce.number().int().min(0),
  isClosed: z.boolean().optional().default(false),
});

const inventoryRangeBodySchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
    totalAllotment: z.coerce.number().int().min(0),
    nightlyPrice: z.coerce.number().int().min(0),
    isClosed: z.boolean().optional().default(false),
  })
  .refine((data) => data.to >= data.from, {
    message: 'to must be on or after from',
    path: ['to'],
  });

const inventoryItemsBodySchema = z.object({
  items: z
    .array(inventoryItemSchema)
    .min(1)
    .max(366)
    .refine(
      (items) => new Set(items.map((item) => item.stayDate)).size === items.length,
      { message: 'Duplicate stayDate entries are not allowed' },
    ),
});

/** Validates `PUT /api/v1/partner/room-types/:roomTypeId/inventory` (date range or explicit items array). */
export const upsertInventorySchema = z.union([
  inventoryRangeBodySchema,
  inventoryItemsBodySchema,
]);

export type CreatePolicyInput = z.infer<typeof createPolicySchema>;
export type UpdatePolicyInput = z.infer<typeof updatePolicySchema>;
export type CreateRoomTypeInput = z.infer<typeof createRoomTypeSchema>;
export type UpdateRoomTypeInput = z.infer<typeof updateRoomTypeSchema>;
export type CreateRoomInput = z.infer<typeof createRoomSchema>;
export type UpdateRoomInput = z.infer<typeof updateRoomSchema>;
export type UpsertInventoryInput = z.infer<typeof upsertInventorySchema>;
