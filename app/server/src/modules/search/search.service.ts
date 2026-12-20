import { Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import {
  cacheGetJson,
  cacheSetJson,
  getSearchVersion,
} from '../../lib/redis.js';
import type { SearchHotelsQuery } from './search.schema.js';

const LOCATION_DESC_TTL_SECONDS = 3600;

export interface SearchAvailableRoomTypeDto {
  roomTypeId: string;
  code: string;
  name: string;
  minAvailableRooms: number;
  estimatedTotalAmount: number;
}

export interface SearchHotelItemDto {
  hotelId: string;
  hotelCode: string;
  hotelName: string;
  starRating: number;
  locationName: string;
  avgRating: number;
  reviewCount: number;
  amenityNames: string[];
  availableRoomTypes: SearchAvailableRoomTypeDto[];
}

export interface SearchHotelsResult {
  cache: {
    hit: boolean;
    redisEnabled: boolean;
  };
  items: SearchHotelItemDto[];
}

interface SearchRawRow {
  hotel_id: bigint;
  hotel_code: string;
  hotel_name: string;
  star_rating: number;
  location_name: string;
  avg_rating: Prisma.Decimal | number | string;
  review_count: number;
  amenity_names: string[] | null;
  room_type_id: bigint;
  room_type_code: string;
  room_type_name: string;
  min_available_rooms: number;
  estimated_total_amount: Prisma.Decimal | number | string;
}

async function getDescendantLocationIdsQ04(
  locationCode: string,
  bypassCache: boolean,
): Promise<{ ids: bigint[]; hit: boolean }> {
  const cacheKey = env.REDIS_ENABLED && !bypassCache
    ? `ota:v2:search-locations:v${await getSearchVersion()}:${locationCode}`
    : null;
  if (cacheKey) {
    const cached = await cacheGetJson<string[]>(cacheKey);
    if (cached !== null) {
      return { ids: cached.map((id) => BigInt(id)), hit: true };
    }
  }

  const rows = await prisma.$queryRaw<Array<{ id: bigint }>>`
    WITH RECURSIVE loc_tree AS (
      SELECT id
      FROM locations
      WHERE code = ${locationCode}
      UNION ALL
      SELECT c.id
      FROM locations c
      JOIN loc_tree lt ON c.parent_id = lt.id
    )
    SELECT id FROM loc_tree
  `;

  const ids = rows.map((row) => row.id);
  if (cacheKey) {
    await cacheSetJson(
      cacheKey,
      ids.map((id) => id.toString()),
      LOCATION_DESC_TTL_SECONDS,
    );
  }
  return { ids, hit: false };
}

/** Resolves the location scope from cache and checks current hotel status, prices and inventory in PostgreSQL. */
export async function searchHotels(query: SearchHotelsQuery): Promise<SearchHotelsResult> {
  const scope = query.locationCode === undefined
    ? null
    : await getDescendantLocationIdsQ04(query.locationCode, query.bypassCache);
  const locationIds = scope?.ids ?? null;
  const cache = { hit: scope?.hit ?? false, redisEnabled: env.REDIS_ENABLED };

  const locationFilter =
    locationIds !== null
      ? Prisma.sql`AND v.location_id = ANY(${locationIds.map((id) => id.toString())}::text[]::bigint[])`
      : Prisma.empty;

  const starFilter =
    query.starRating !== undefined
      ? Prisma.sql`AND v.star_rating >= ${query.starRating}::smallint`
      : Prisma.empty;

  const amenityFilter =
    query.amenityCodes.length > 0
      ? Prisma.sql`
          AND NOT EXISTS (
            SELECT 1
            FROM UNNEST(${query.amenityCodes}::text[]) AS req(code)
            WHERE NOT EXISTS (
              SELECT 1
              FROM hotel_amenities ha
              JOIN amenities a ON a.id = ha.amenity_id
              WHERE ha.hotel_id = v.hotel_id
                AND a.code = req.code
            )
          )
        `
      : Prisma.empty;

  const rows = await prisma.$queryRaw<SearchRawRow[]>`
    SELECT
      v.hotel_id,
      v.hotel_code,
      v.hotel_name,
      v.star_rating,
      v.location_name,
      v.avg_rating,
      v.review_count,
      v.amenity_names,
      rt.id AS room_type_id,
      rt.code AS room_type_code,
      rt.name AS room_type_name,
      MIN(ri.total_allotment - ri.booked_count - ri.held_count)::int AS min_available_rooms,
      SUM(ri.nightly_price * ${query.roomsNeeded}::int)::numeric(18, 0) AS estimated_total_amount
    FROM v_public_hotel_listings v
    JOIN room_types rt ON rt.hotel_id = v.hotel_id
    JOIN room_inventory ri ON ri.room_type_id = rt.id
    WHERE rt.is_active = TRUE
      AND (rt.max_adults + rt.max_children) * ${query.roomsNeeded}::int >= ${query.guests}::int
      AND ri.is_closed = FALSE
      AND ri.stay_date >= ${query.checkIn}::date
      AND ri.stay_date < ${query.checkOut}::date
      ${locationFilter}
      ${starFilter}
      ${amenityFilter}
      AND NOT EXISTS (
        SELECT 1
        FROM generate_series(${query.checkIn}::date, ${query.checkOut}::date - 1, INTERVAL '1 day') AS d(stay_dt)
        LEFT JOIN room_inventory ri2
          ON ri2.room_type_id = rt.id
         AND ri2.stay_date = d.stay_dt::date
        WHERE ri2.room_type_id IS NULL
           OR ri2.is_closed = TRUE
           OR (ri2.total_allotment - ri2.booked_count - ri2.held_count) < ${query.roomsNeeded}::int
      )
    GROUP BY
      v.hotel_id,
      v.hotel_code,
      v.hotel_name,
      v.star_rating,
      v.location_name,
      v.avg_rating,
      v.review_count,
      v.amenity_names,
      rt.id,
      rt.code,
      rt.name
    ORDER BY estimated_total_amount ASC, v.hotel_id ASC, rt.id ASC
  `;

  const hotelMap = new Map<string, SearchHotelItemDto>();
  for (const row of rows) {
    const hotelIdStr = row.hotel_id.toString();
    let hotelEntry = hotelMap.get(hotelIdStr);
    if (!hotelEntry) {
      hotelEntry = {
        hotelId: hotelIdStr,
        hotelCode: row.hotel_code,
        hotelName: row.hotel_name,
        starRating: Number(row.star_rating),
        locationName: row.location_name,
        avgRating: Number(row.avg_rating),
        reviewCount: Number(row.review_count),
        amenityNames: row.amenity_names ?? [],
        availableRoomTypes: [],
      };
      hotelMap.set(hotelIdStr, hotelEntry);
    }

    hotelEntry.availableRoomTypes.push({
      roomTypeId: row.room_type_id.toString(),
      code: row.room_type_code,
      name: row.room_type_name,
      minAvailableRooms: Number(row.min_available_rooms),
      estimatedTotalAmount: Number(row.estimated_total_amount),
    });
  }

  return { cache, items: Array.from(hotelMap.values()) };
}
