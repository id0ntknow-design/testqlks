import type { Prisma } from '@prisma/client';
import { enumerateIsoDates } from '../../lib/dates.js';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { bumpSearchVersion, cacheDel } from '../../lib/redis.js';
import { assertHotelOwnership } from '../../middlewares/auth.js';
import { publicHotelCacheKey } from '../hotels/hotels.service.js';
import type {
  CreatePolicyInput,
  CreateRoomInput,
  CreateRoomTypeInput,
  UpdatePolicyInput,
  UpdateRoomInput,
  UpdateRoomTypeInput,
  UpsertInventoryInput,
} from './rooms.schema.js';

const MAX_INVENTORY_RANGE_DAYS = 366;

export interface CancellationPolicyDto {
  id: string;
  hotelId: string;
  name: string;
  freeCancelHours: number;
  penaltyPercent: number;
  isDefault: boolean;
  createdAt: string;
}

export interface RoomTypeDto {
  id: string;
  hotelId: string;
  code: string;
  name: string;
  description: string | null;
  maxAdults: number;
  maxChildren: number;
  basePrice: number;
  totalRooms: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RoomDto {
  id: string;
  roomTypeId: string;
  roomNumber: string;
  floor: number | null;
  status: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RoomInventoryDto {
  roomTypeId: string;
  stayDate: string;
  totalAllotment: number;
  bookedCount: number;
  heldCount: number;
  availableRooms: number;
  nightlyPrice: number;
  isClosed: boolean;
  updatedAt: string;
}

function toPolicyDto(row: {
  id: bigint;
  hotel_id: bigint;
  name: string;
  free_cancel_hours: number;
  penalty_percent: Prisma.Decimal;
  is_default: boolean;
  created_at: Date;
}): CancellationPolicyDto {
  return {
    id: row.id.toString(),
    hotelId: row.hotel_id.toString(),
    name: row.name,
    freeCancelHours: row.free_cancel_hours,
    penaltyPercent: row.penalty_percent.toNumber(),
    isDefault: row.is_default,
    createdAt: row.created_at.toISOString(),
  };
}

function toRoomTypeDto(row: {
  id: bigint;
  hotel_id: bigint;
  code: string;
  name: string;
  description: string | null;
  max_adults: number;
  max_children: number;
  base_price: Prisma.Decimal;
  total_rooms: number;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}): RoomTypeDto {
  return {
    id: row.id.toString(),
    hotelId: row.hotel_id.toString(),
    code: row.code,
    name: row.name,
    description: row.description,
    maxAdults: row.max_adults,
    maxChildren: row.max_children,
    basePrice: row.base_price.toNumber(),
    totalRooms: row.total_rooms,
    isActive: row.is_active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toRoomDto(row: {
  id: bigint;
  room_type_id: bigint;
  room_number: string;
  floor: number | null;
  status: string;
  created_at?: Date;
  updated_at?: Date;
}): RoomDto {
  return {
    id: row.id.toString(),
    roomTypeId: row.room_type_id.toString(),
    roomNumber: row.room_number,
    floor: row.floor,
    status: row.status,
    ...(row.created_at ? { createdAt: row.created_at.toISOString() } : {}),
    ...(row.updated_at ? { updatedAt: row.updated_at.toISOString() } : {}),
  };
}

function toInventoryDto(row: {
  room_type_id: bigint;
  stay_date: Date;
  total_allotment: number;
  booked_count: number;
  held_count: number;
  nightly_price: Prisma.Decimal | number | string;
  is_closed: boolean;
  updated_at: Date;
}): RoomInventoryDto {
  return {
    roomTypeId: row.room_type_id.toString(),
    stayDate: row.stay_date.toISOString().slice(0, 10),
    totalAllotment: row.total_allotment,
    bookedCount: row.booked_count,
    heldCount: row.held_count,
    availableRooms: row.total_allotment - row.booked_count - row.held_count,
    nightlyPrice: Number(row.nightly_price),
    isClosed: row.is_closed,
    updatedAt: row.updated_at.toISOString(),
  };
}

async function assertRoomTypeOwnership(
  partnerId: bigint,
  roomTypeId: bigint,
): Promise<{ roomTypeId: bigint; hotelId: bigint }> {
  const roomType = await prisma.room_types.findUnique({
    where: { id: roomTypeId },
    select: {
      id: true,
      hotel_id: true,
      hotels: { select: { partner_id: true } },
    },
  });

  if (!roomType) {
    throw new AppError(404, 'ROOM_TYPE_NOT_FOUND', 'Room type not found');
  }
  if (roomType.hotels.partner_id !== partnerId) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own this hotel');
  }

  return { roomTypeId: roomType.id, hotelId: roomType.hotel_id };
}

async function invalidateHotelPublicAndSearch(hotelId: bigint): Promise<void> {
  await Promise.all([
    cacheDel(publicHotelCacheKey(hotelId)),
    bumpSearchVersion(),
  ]);
}

/** Lists cancellation policies for a partner-owned hotel. */
export async function listHotelPolicies(
  partnerId: bigint,
  hotelId: bigint,
): Promise<CancellationPolicyDto[]> {
  await assertHotelOwnership(partnerId, hotelId);
  const rows = await prisma.cancellation_policies.findMany({
    where: { hotel_id: hotelId },
    orderBy: [{ is_default: 'desc' }, { id: 'asc' }],
  });
  return rows.map(toPolicyDto);
}

/** Creates a cancellation policy; clears prior default flag atomically when `isDefault=true`. */
export async function createHotelPolicy(
  partnerId: bigint,
  hotelId: bigint,
  input: CreatePolicyInput,
): Promise<CancellationPolicyDto> {
  await assertHotelOwnership(partnerId, hotelId);

  const created = await prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.cancellation_policies.updateMany({
        where: { hotel_id: hotelId, is_default: true },
        data: { is_default: false },
      });
    }

    return tx.cancellation_policies.create({
      data: {
        hotel_id: hotelId,
        name: input.name,
        free_cancel_hours: input.freeCancelHours,
        penalty_percent: input.penaltyPercent,
        is_default: input.isDefault,
      },
    });
  });

  await cacheDel(publicHotelCacheKey(hotelId));
  return toPolicyDto(created);
}

/** Updates a hotel cancellation policy (snapshots on existing bookings remain untouched per BR07). */
export async function updateHotelPolicy(
  partnerId: bigint,
  hotelId: bigint,
  policyId: bigint,
  input: UpdatePolicyInput,
): Promise<CancellationPolicyDto> {
  await assertHotelOwnership(partnerId, hotelId);

  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.cancellation_policies.findFirst({
      where: { id: policyId, hotel_id: hotelId },
      select: { id: true },
    });
    if (!existing) {
      throw new AppError(404, 'POLICY_NOT_FOUND', 'Cancellation policy not found');
    }

    if (input.isDefault === true) {
      await tx.cancellation_policies.updateMany({
        where: { hotel_id: hotelId, is_default: true, id: { not: policyId } },
        data: { is_default: false },
      });
    }

    return tx.cancellation_policies.update({
      where: { id: policyId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.freeCancelHours !== undefined
          ? { free_cancel_hours: input.freeCancelHours }
          : {}),
        ...(input.penaltyPercent !== undefined ? { penalty_percent: input.penaltyPercent } : {}),
        ...(input.isDefault !== undefined ? { is_default: input.isDefault } : {}),
      },
    });
  });

  await cacheDel(publicHotelCacheKey(hotelId));
  return toPolicyDto(updated);
}

/** Lists room types for a partner-owned hotel. */
export async function listHotelRoomTypes(
  partnerId: bigint,
  hotelId: bigint,
): Promise<RoomTypeDto[]> {
  await assertHotelOwnership(partnerId, hotelId);
  const rows = await prisma.room_types.findMany({
    where: { hotel_id: hotelId },
    orderBy: [{ base_price: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toRoomTypeDto);
}

/** Creates a room type under a partner-owned hotel and invalidates hotel/search caches. */
export async function createRoomType(
  partnerId: bigint,
  hotelId: bigint,
  input: CreateRoomTypeInput,
): Promise<RoomTypeDto> {
  await assertHotelOwnership(partnerId, hotelId);

  const created = await prisma.room_types.create({
    data: {
      hotel_id: hotelId,
      code: input.code,
      name: input.name,
      description: input.description ?? null,
      max_adults: input.maxAdults,
      max_children: input.maxChildren,
      base_price: input.basePrice,
      total_rooms: input.totalRooms,
      is_active: input.isActive,
    },
  });

  await invalidateHotelPublicAndSearch(hotelId);
  return toRoomTypeDto(created);
}

/** Updates a room type under a partner-owned hotel and invalidates hotel/search caches. */
export async function updateRoomType(
  partnerId: bigint,
  hotelId: bigint,
  roomTypeId: bigint,
  input: UpdateRoomTypeInput,
): Promise<RoomTypeDto> {
  await assertHotelOwnership(partnerId, hotelId);

  const existing = await prisma.room_types.findFirst({
    where: { id: roomTypeId, hotel_id: hotelId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'ROOM_TYPE_NOT_FOUND', 'Room type not found');
  }

  const updated = await prisma.room_types.update({
    where: { id: roomTypeId },
    data: {
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.maxAdults !== undefined ? { max_adults: input.maxAdults } : {}),
      ...(input.maxChildren !== undefined ? { max_children: input.maxChildren } : {}),
      ...(input.basePrice !== undefined ? { base_price: input.basePrice } : {}),
      ...(input.totalRooms !== undefined ? { total_rooms: input.totalRooms } : {}),
      ...(input.isActive !== undefined ? { is_active: input.isActive } : {}),
    },
  });

  await invalidateHotelPublicAndSearch(hotelId);
  return toRoomTypeDto(updated);
}

/** Lists physical rooms belonging to a room type (BR01). */
export async function listRooms(partnerId: bigint, roomTypeId: bigint): Promise<RoomDto[]> {
  await assertRoomTypeOwnership(partnerId, roomTypeId);
  const rows = await prisma.rooms.findMany({
    where: { room_type_id: roomTypeId },
    orderBy: [{ room_number: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toRoomDto);
}

/** Creates a physical room under a room type (BR01). */
export async function createRoom(
  partnerId: bigint,
  roomTypeId: bigint,
  input: CreateRoomInput,
): Promise<RoomDto> {
  await assertRoomTypeOwnership(partnerId, roomTypeId);

  const created = await prisma.rooms.create({
    data: {
      room_type_id: roomTypeId,
      room_number: input.roomNumber,
      floor: input.floor ?? null,
      status: input.status,
    },
  });
  return toRoomDto(created);
}

/** Updates a physical room's number, floor, or status (`AVAILABLE`, `MAINTENANCE`, `OUT_OF_SERVICE`, `OCCUPIED`). */
export async function updateRoom(
  partnerId: bigint,
  roomTypeId: bigint,
  roomId: bigint,
  input: UpdateRoomInput,
): Promise<RoomDto> {
  await assertRoomTypeOwnership(partnerId, roomTypeId);

  const existing = await prisma.rooms.findFirst({
    where: { id: roomId, room_type_id: roomTypeId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found');
  }

  const updated = await prisma.rooms.update({
    where: { id: roomId },
    data: {
      ...(input.roomNumber !== undefined ? { room_number: input.roomNumber } : {}),
      ...(input.floor !== undefined ? { floor: input.floor } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
  });
  return toRoomDto(updated);
}

/** Deletes an unused physical room (`ON DELETE RESTRICT` rejects rooms referenced by `booking_items`). */
export async function deleteRoom(
  partnerId: bigint,
  roomTypeId: bigint,
  roomId: bigint,
): Promise<{ deleted: boolean; id: string }> {
  await assertRoomTypeOwnership(partnerId, roomTypeId);

  const existing = await prisma.rooms.findFirst({
    where: { id: roomId, room_type_id: roomTypeId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'ROOM_NOT_FOUND', 'Room not found');
  }

  await prisma.rooms.delete({ where: { id: roomId } });
  return { deleted: true, id: roomId.toString() };
}

interface Q19AvailableRoomRow {
  room_id: bigint;
  room_type_id: bigint;
  room_number: string;
  floor: number | null;
  status: string;
}

/** Lists assignable physical rooms using Q19 (`NOT IN ('MAINTENANCE', 'OUT_OF_SERVICE')` & no overlapping active `stay_period`). */
export async function listAvailableRoomsQ19(
  partnerId: bigint,
  roomTypeId: bigint,
  checkIn: string,
  checkOut: string,
): Promise<RoomDto[]> {
  await assertRoomTypeOwnership(partnerId, roomTypeId);

  const rows = await prisma.$queryRaw<Q19AvailableRoomRow[]>`
    SELECT
      r.id AS room_id,
      r.room_type_id,
      r.room_number,
      r.floor,
      r.status
    FROM rooms r
    WHERE r.room_type_id = ${roomTypeId}
      AND r.status NOT IN ('MAINTENANCE', 'OUT_OF_SERVICE')
      AND NOT EXISTS (
        SELECT 1
        FROM booking_items bi
        WHERE bi.assigned_room_id = r.id
          AND bi.is_active_stay = TRUE
          AND bi.stay_period && daterange(${checkIn}::date, ${checkOut}::date, '[)')
      )
    ORDER BY r.room_number ASC, r.id ASC
  `;

  return rows.map((row) =>
    toRoomDto({
      id: row.room_id,
      room_type_id: row.room_type_id,
      room_number: row.room_number,
      floor: row.floor,
      status: row.status,
    }),
  );
}

/** Lists daily `room_inventory` rows for `[from, to]` inclusive. */
export async function listRoomInventory(
  partnerId: bigint,
  roomTypeId: bigint,
  from: string,
  to: string,
): Promise<RoomInventoryDto[]> {
  await assertRoomTypeOwnership(partnerId, roomTypeId);

  const rows = await prisma.room_inventory.findMany({
    where: {
      room_type_id: roomTypeId,
      stay_date: {
        gte: new Date(`${from}T00:00:00.000Z`),
        lte: new Date(`${to}T00:00:00.000Z`),
      },
    },
    orderBy: { stay_date: 'asc' },
  });

  return rows.map(toInventoryDto);
}

interface UpsertedInventoryRow {
  room_type_id: bigint;
  stay_date: Date;
  total_allotment: number;
  booked_count: number;
  held_count: number;
  nightly_price: Prisma.Decimal;
  is_closed: boolean;
  updated_at: Date;
}

/**
 * Bulk upserts `room_inventory` inside a PostgreSQL transaction.
 * PostgreSQL's `chk_inventory_capacity` (`booked_count + held_count <= total_allotment`, BR06)
 * aborts the entire transaction on violation and is mapped by `mapDbErrorToHttp`.
 */
export async function upsertRoomInventory(
  partnerId: bigint,
  roomTypeId: bigint,
  input: UpsertInventoryInput,
): Promise<RoomInventoryDto[]> {
  const { hotelId } = await assertRoomTypeOwnership(partnerId, roomTypeId);

  const normalizedItems =
    'items' in input
      ? input.items
      : (() => {
          const dates = enumerateIsoDates(input.from, input.to);
          if (dates.length > MAX_INVENTORY_RANGE_DAYS) {
            throw new AppError(
              400,
              'DATE_RANGE_TOO_LARGE',
              `Inventory bulk upsert supports at most ${MAX_INVENTORY_RANGE_DAYS} days per request`,
            );
          }
          return dates.map((stayDate) => ({
            stayDate,
            totalAllotment: input.totalAllotment,
            nightlyPrice: input.nightlyPrice,
            isClosed: input.isClosed,
          }));
        })();

  const stayDates = normalizedItems.map((item) => item.stayDate);
  const allotments = normalizedItems.map((item) => item.totalAllotment);
  const prices = normalizedItems.map((item) => item.nightlyPrice.toString());
  const closedFlags = normalizedItems.map((item) => item.isClosed);

  const upsertedRows = await prisma.$transaction(async (tx) => {
    return tx.$queryRaw<UpsertedInventoryRow[]>`
      INSERT INTO room_inventory (
        room_type_id,
        stay_date,
        total_allotment,
        booked_count,
        held_count,
        nightly_price,
        is_closed
      )
      SELECT
        ${roomTypeId}::bigint,
        d.stay_date,
        d.total_allotment,
        0,
        0,
        d.nightly_price,
        d.is_closed
      FROM UNNEST(
        ${stayDates}::date[],
        ${allotments}::int[],
        ${prices}::numeric[],
        ${closedFlags}::boolean[]
      ) AS d(stay_date, total_allotment, nightly_price, is_closed)
      ON CONFLICT (room_type_id, stay_date) DO UPDATE
      SET
        total_allotment = EXCLUDED.total_allotment,
        nightly_price = EXCLUDED.nightly_price,
        is_closed = EXCLUDED.is_closed,
        updated_at = NOW()
      RETURNING
        room_type_id,
        stay_date,
        total_allotment,
        booked_count,
        held_count,
        nightly_price,
        is_closed,
        updated_at
    `;
  });

  await invalidateHotelPublicAndSearch(hotelId);
  return upsertedRows
    .sort((a, b) => a.stay_date.getTime() - b.stay_date.getTime())
    .map(toInventoryDto);
}
