import type { Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import { withAuditActor } from '../../lib/audit.js';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import {
  bumpSearchVersion,
  cacheDel,
  cacheGetJson,
  cacheSetJson,
} from '../../lib/redis.js';
import { assertHotelOwnership } from '../../middlewares/auth.js';
import type {
  AdminApproveHotelInput,
  AdminListHotelsQuery,
  CreatePartnerHotelInput,
  UpdatePartnerHotelInput,
  UpsertPartnerProfileInput,
} from './hotels.schema.js';

const PUBLIC_HOTEL_TTL_SECONDS = 300;

export function publicHotelCacheKey(hotelId: bigint): string {
  return `ota:v1:hotel:public:${hotelId.toString()}`;
}

export interface PartnerProfileDto {
  userId: string;
  businessName: string;
  taxCode: string;
  contactPhone: string;
  kycStatus: string;
  rejectionReason: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HotelAmenitySummary {
  id: string;
  code: string;
  name: string;
  category: string;
}

export interface HotelManagementDto {
  id: string;
  partnerId: string;
  locationId: string;
  location: {
    id: string;
    code: string;
    name: string;
    level: string;
  };
  code: string;
  name: string;
  address: string;
  description: string | null;
  starRating: number;
  approvalStatus: string;
  isActive: boolean;
  amenities: HotelAmenitySummary[];
  partner?: {
    businessName: string;
    taxCode: string;
    kycStatus: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface PublicHotelDetailDto {
  hotelId: string;
  hotelCode: string;
  hotelName: string;
  address: string;
  description: string | null;
  starRating: number;
  avgRating: number;
  reviewCount: number;
  location: {
    id: string;
    code: string;
    name: string;
    level: string;
    parentId: string | null;
  };
  minBasePrice: number | null;
  amenityNames: string[];
  defaultCancellationPolicy: {
    id: string;
    name: string;
    freeCancelHours: number;
    penaltyPercent: number;
  } | null;
  roomTypes: Array<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    maxAdults: number;
    maxChildren: number;
    basePrice: number;
    totalRooms: number;
  }>;
  reviews: Array<{
    id: string;
    rating: number;
    comment: string | null;
    customerName: string;
    createdAt: string;
  }>;
}

interface PublicHotelViewRow {
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  address: string;
  description: string | null;
  star_rating: number;
  avg_rating: Prisma.Decimal | number | string;
  review_count: number;
  location_id: bigint;
  location_code: string;
  location_name: string;
  location_level: string;
  parent_location_id: bigint | null;
  min_base_price: Prisma.Decimal | number | string | null;
  amenity_names: string[] | null;
}

const hotelManagementInclude = {
  locations: {
    select: {
      id: true,
      code: true,
      name: true,
      level: true,
    },
  },
  hotel_amenities: {
    include: {
      amenities: {
        select: {
          id: true,
          code: true,
          name: true,
          category: true,
        },
      },
    },
  },
} satisfies Prisma.hotelsInclude;

function toHotelManagementDto(
  hotel: Prisma.hotelsGetPayload<{ include: typeof hotelManagementInclude }>,
  partnerProfile?: { business_name: string; tax_code: string; kyc_status: string } | null,
): HotelManagementDto {
  const dto: HotelManagementDto = {
    id: hotel.id.toString(),
    partnerId: hotel.partner_id.toString(),
    locationId: hotel.location_id.toString(),
    location: {
      id: hotel.locations.id.toString(),
      code: hotel.locations.code,
      name: hotel.locations.name,
      level: hotel.locations.level,
    },
    code: hotel.code,
    name: hotel.name,
    address: hotel.address,
    description: hotel.description,
    starRating: hotel.star_rating,
    approvalStatus: hotel.approval_status,
    isActive: hotel.is_active,
    amenities: hotel.hotel_amenities.map((ha) => ({
      id: ha.amenities.id.toString(),
      code: ha.amenities.code,
      name: ha.amenities.name,
      category: ha.amenities.category,
    })),
    createdAt: hotel.created_at.toISOString(),
    updatedAt: hotel.updated_at.toISOString(),
  };

  if (partnerProfile) {
    dto.partner = {
      businessName: partnerProfile.business_name,
      taxCode: partnerProfile.tax_code,
      kycStatus: partnerProfile.kyc_status,
    };
  }

  return dto;
}

async function invalidateHotelCaches(hotelId: bigint): Promise<void> {
  await Promise.all([
    cacheDel(publicHotelCacheKey(hotelId)),
    bumpSearchVersion(),
  ]);
}

async function assertLocationExists(locationId: bigint): Promise<void> {
  const location = await prisma.locations.findUnique({
    where: { id: locationId },
    select: { id: true },
  });
  if (!location) {
    throw new AppError(400, 'INVALID_LOCATION', 'Location does not exist');
  }
}

async function validateAmenityIds(amenityIds: bigint[]): Promise<bigint[]> {
  const uniqueIds = Array.from(new Set(amenityIds));
  if (uniqueIds.length === 0) {
    return [];
  }
  const found = await prisma.amenities.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true },
  });
  if (found.length !== uniqueIds.length) {
    throw new AppError(400, 'INVALID_AMENITY_IDS', 'One or more amenity IDs do not exist');
  }
  return uniqueIds;
}

/** Reads public hotel details from `v_public_hotel_listings` (hiding partner/tax info) with 300s Redis cache. */
export async function getPublicHotelDetail(
  hotelId: bigint,
): Promise<PublicHotelDetailDto & { cache: { hit: boolean; redisEnabled: boolean } }> {
  const cacheKey = publicHotelCacheKey(hotelId);
  const cached = await cacheGetJson<PublicHotelDetailDto>(cacheKey);
  if (cached !== null) {
    return {
      ...cached,
      cache: { hit: true, redisEnabled: env.REDIS_ENABLED },
    };
  }

  const rows = await prisma.$queryRaw<PublicHotelViewRow[]>`
    SELECT
      hotel_id,
      hotel_code,
      hotel_name,
      address,
      description,
      star_rating,
      avg_rating,
      review_count,
      location_id,
      location_code,
      location_name,
      location_level,
      parent_location_id,
      min_base_price,
      amenity_names
    FROM v_public_hotel_listings
    WHERE hotel_id = ${hotelId}
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) {
    throw new AppError(404, 'HOTEL_NOT_FOUND', 'Hotel not found or not publicly available');
  }

  const [roomTypes, policies, reviews] = await Promise.all([
    prisma.room_types.findMany({
      where: { hotel_id: hotelId, is_active: true },
      orderBy: { base_price: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        max_adults: true,
        max_children: true,
        base_price: true,
        total_rooms: true,
      },
    }),
    prisma.cancellation_policies.findMany({
      where: { hotel_id: hotelId },
      orderBy: [{ is_default: 'desc' }, { id: 'asc' }],
      take: 1,
      select: {
        id: true,
        name: true,
        free_cancel_hours: true,
        penalty_percent: true,
      },
    }),
    prisma.reviews.findMany({
      where: { hotel_id: hotelId },
      orderBy: { created_at: 'desc' },
      take: 20,
      select: {
        id: true,
        rating: true,
        comment: true,
        created_at: true,
        users: {
          select: { full_name: true },
        },
      },
    }),
  ]);

  const defaultPolicy = policies[0] ?? null;
  const detail: PublicHotelDetailDto = {
    hotelId: row.hotel_id.toString(),
    hotelCode: row.hotel_code,
    hotelName: row.hotel_name,
    address: row.address,
    description: row.description,
    starRating: Number(row.star_rating),
    avgRating: Number(row.avg_rating),
    reviewCount: Number(row.review_count),
    location: {
      id: row.location_id.toString(),
      code: row.location_code,
      name: row.location_name,
      level: row.location_level,
      parentId: row.parent_location_id !== null ? row.parent_location_id.toString() : null,
    },
    minBasePrice: row.min_base_price !== null ? Number(row.min_base_price) : null,
    amenityNames: row.amenity_names ?? [],
    defaultCancellationPolicy: defaultPolicy
      ? {
          id: defaultPolicy.id.toString(),
          name: defaultPolicy.name,
          freeCancelHours: defaultPolicy.free_cancel_hours,
          penaltyPercent: Number(defaultPolicy.penalty_percent),
        }
      : null,
    roomTypes: roomTypes.map((rt) => ({
      id: rt.id.toString(),
      code: rt.code,
      name: rt.name,
      description: rt.description,
      maxAdults: rt.max_adults,
      maxChildren: rt.max_children,
      basePrice: Number(rt.base_price),
      totalRooms: rt.total_rooms,
    })),
    reviews: reviews.map((rev) => ({
      id: rev.id.toString(),
      rating: rev.rating,
      comment: rev.comment,
      customerName: rev.users.full_name,
      createdAt: rev.created_at.toISOString(),
    })),
  };

  await cacheSetJson(cacheKey, detail, PUBLIC_HOTEL_TTL_SECONDS);
  return {
    ...detail,
    cache: { hit: false, redisEnabled: env.REDIS_ENABLED },
  };
}

/** Creates or updates the authenticated partner's business profile (`partner_profiles`). */
export async function upsertPartnerProfile(
  partnerId: bigint,
  input: UpsertPartnerProfileInput,
): Promise<{ created: boolean; profile: PartnerProfileDto }> {
  const existing = await prisma.partner_profiles.findUnique({
    where: { user_id: partnerId },
    select: { user_id: true },
  });

  const saved = existing
    ? await prisma.partner_profiles.update({
        where: { user_id: partnerId },
        data: {
          business_name: input.businessName,
          tax_code: input.taxCode,
          contact_phone: input.contactPhone,
        },
      })
    : await prisma.partner_profiles.create({
        data: {
          user_id: partnerId,
          business_name: input.businessName,
          tax_code: input.taxCode,
          contact_phone: input.contactPhone,
        },
      });

  return {
    created: !existing,
    profile: {
      userId: saved.user_id.toString(),
      businessName: saved.business_name,
      taxCode: saved.tax_code,
      contactPhone: saved.contact_phone,
      kycStatus: saved.kyc_status,
      rejectionReason: saved.rejection_reason,
      verifiedAt: saved.verified_at ? saved.verified_at.toISOString() : null,
      createdAt: saved.created_at.toISOString(),
      updatedAt: saved.updated_at.toISOString(),
    },
  };
}

/** Lists all hotels belonging to the authenticated partner (BR01). */
export async function listPartnerHotels(partnerId: bigint): Promise<HotelManagementDto[]> {
  const rows = await prisma.hotels.findMany({
    where: { partner_id: partnerId },
    include: hotelManagementInclude,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });

  return rows.map((row) => toHotelManagementDto(row));
}

/** Creates a `PENDING` hotel and its `hotel_amenities` inside `withAuditActor` (BR13). */
export async function createPartnerHotel(
  partnerId: bigint,
  input: CreatePartnerHotelInput,
): Promise<HotelManagementDto> {
  const partnerProfile = await prisma.partner_profiles.findUnique({
    where: { user_id: partnerId },
    select: { user_id: true },
  });
  if (!partnerProfile) {
    throw new AppError(
      400,
      'PARTNER_PROFILE_REQUIRED',
      'Partner business profile must be submitted before creating a hotel',
    );
  }

  await assertLocationExists(input.locationId);
  const uniqueAmenityIds = await validateAmenityIds(input.amenityIds);

  const created = await withAuditActor(partnerId, async (tx) => {
    const hotel = await tx.hotels.create({
      data: {
        partner_id: partnerId,
        location_id: input.locationId,
        code: input.code,
        name: input.name,
        address: input.address,
        description: input.description ?? null,
        star_rating: input.starRating,
        approval_status: 'PENDING',
        is_active: true,
      },
    });

    if (uniqueAmenityIds.length > 0) {
      await tx.hotel_amenities.createMany({
        data: uniqueAmenityIds.map((amenityId) => ({
          hotel_id: hotel.id,
          amenity_id: amenityId,
        })),
      });
    }

    return tx.hotels.findUniqueOrThrow({
      where: { id: hotel.id },
      include: hotelManagementInclude,
    });
  });

  await invalidateHotelCaches(created.id);
  return toHotelManagementDto(created);
}

/** Updates a partner-owned hotel and its amenities inside `withAuditActor` (BR01 + BR13). */
export async function updatePartnerHotel(
  partnerId: bigint,
  hotelId: bigint,
  input: UpdatePartnerHotelInput,
): Promise<HotelManagementDto> {
  await assertHotelOwnership(partnerId, hotelId);

  if (input.locationId !== undefined) {
    await assertLocationExists(input.locationId);
  }
  const uniqueAmenityIds =
    input.amenityIds !== undefined ? await validateAmenityIds(input.amenityIds) : undefined;

  const updated = await withAuditActor(partnerId, async (tx) => {
    const hasHotelFieldUpdates =
      input.locationId !== undefined ||
      input.name !== undefined ||
      input.address !== undefined ||
      input.description !== undefined ||
      input.starRating !== undefined ||
      input.isActive !== undefined;

    if (hasHotelFieldUpdates) {
      await tx.hotels.update({
        where: { id: hotelId },
        data: {
          ...(input.locationId !== undefined ? { location_id: input.locationId } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.starRating !== undefined ? { star_rating: input.starRating } : {}),
          ...(input.isActive !== undefined ? { is_active: input.isActive } : {}),
        },
      });
    }

    if (uniqueAmenityIds !== undefined) {
      await tx.hotel_amenities.deleteMany({
        where: { hotel_id: hotelId },
      });
      if (uniqueAmenityIds.length > 0) {
        await tx.hotel_amenities.createMany({
          data: uniqueAmenityIds.map((amenityId) => ({
            hotel_id: hotelId,
            amenity_id: amenityId,
          })),
        });
      }
    }

    return tx.hotels.findUniqueOrThrow({
      where: { id: hotelId },
      include: hotelManagementInclude,
    });
  });

  await invalidateHotelCaches(hotelId);
  return toHotelManagementDto(updated);
}

/** Lists all hotels for ADMIN with optional `approvalStatus` and `isActive` filters. */
export async function listAdminHotels(query: AdminListHotelsQuery): Promise<HotelManagementDto[]> {
  const rows = await prisma.hotels.findMany({
    where: {
      ...(query.approvalStatus !== undefined ? { approval_status: query.approvalStatus } : {}),
      ...(query.isActive !== undefined ? { is_active: query.isActive } : {}),
    },
    include: {
      ...hotelManagementInclude,
      partner_profiles: {
        select: {
          business_name: true,
          tax_code: true,
          kyc_status: true,
        },
      },
    },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });

  return rows.map((row) => toHotelManagementDto(row, row.partner_profiles));
}

/** Approves, rejects, or suspends a hotel inside `withAuditActor` so `audit_logs` records `actor_id` (BR13). */
export async function approveHotel(
  adminId: bigint,
  hotelId: bigint,
  input: AdminApproveHotelInput,
): Promise<HotelManagementDto> {
  const existing = await prisma.hotels.findUnique({
    where: { id: hotelId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const updated = await withAuditActor(adminId, async (tx) => {
    return tx.hotels.update({
      where: { id: hotelId },
      data: {
        approval_status: input.approvalStatus,
        ...(input.isActive !== undefined ? { is_active: input.isActive } : {}),
      },
      include: {
        ...hotelManagementInclude,
        partner_profiles: {
          select: {
            business_name: true,
            tax_code: true,
            kyc_status: true,
          },
        },
      },
    });
  });

  await invalidateHotelCaches(hotelId);
  return toHotelManagementDto(updated, updated.partner_profiles);
}
