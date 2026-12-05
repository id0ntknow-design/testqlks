import crypto from 'node:crypto';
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
const SEARCH_RESULT_TTL_SECONDS = 60;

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

function buildSearchCacheKey(version: string, query: SearchHotelsQuery): string {
  const normQuery = JSON.stringify({
    locationCode: query.locationCode ?? null,
    checkIn: query.checkIn,
    checkOut: query.checkOut,
    guests: query.guests,
    roomsNeeded: query.roomsNeeded,
    amenityCodes: [...query.amenityCodes].sort(),
    starRating: query.starRating ?? null,
  });
  const hash = crypto.createHash('sha256').update(normQuery).digest('hex');
  return `ota:v1:search:v${version}:${hash}`;
}

async function getDescendantLocationIdsQ04(
  locationCode: string,
  bypassCache: boolean,
): Promise<bigint[]> {
  const cacheKey = `ota:v1:locations:desc:${locationCode}`;
  if (env.REDIS_ENABLED && !bypassCache) {
    const cached = await cacheGetJson<string[]>(cacheKey);
    if (cached !== null) {
      return cached.map((id) => BigInt(id));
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
  if (env.REDIS_ENABLED && !bypassCache) {
    await cacheSetJson(
      cacheKey,
      ids.map((id) => id.toString()),
      LOCATION_DESC_TTL_SECONDS,
    );
  }
  return ids;
}

/**
 * Searches approved active hotels with room types available across every night
 * of `[checkIn, checkOut)` (Q01 + Q04 recursive locations + Q11 relational division)
 * using versioned Redis cache-aside (`ota:v1:search:v{ver}:{sha256}`).
 */
export async function searchHotels(query: SearchHotelsQuery): Promise<SearchHotelsResult> {
  const useCache = env.REDIS_ENABLED && !query.bypassCache;
  let searchCacheKey: string | null = null;

  if (useCache) {
    const version = await getSearchVersion();
    searchCacheKey = buildSearchCacheKey(version, query);
    const cached = await cacheGetJson<SearchHotelItemDto[]>(searchCacheKey);
    if (cached !== null) {
      return {
        cache: { hit: true, redisEnabled: env.REDIS_ENABLED },
        items: cached,
      };
    }
  }

  let locationIds: bigint[] | null = null;
  if (query.locationCode !== undefined) {
    locationIds = await getDescendantLocationIdsQ04(query.locationCode, query.bypassCache);
    if (locationIds.length === 0) {
      if (useCache && searchCacheKey) {
        await cacheSetJson(searchCacheKey, [], SEARCH_RESULT_TTL_SECONDS);
      }
      return {
        cache: { hit: false, redisEnabled: env.REDIS_ENABLED },
        items: [],
      };
    }
  }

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

  const items = Array.from(hotelMap.values());
  if (useCache && searchCacheKey) {
    await cacheSetJson(searchCacheKey, items, SEARCH_RESULT_TTL_SECONDS);
  }

  return {
    cache: { hit: false, redisEnabled: env.REDIS_ENABLED },
    items,
  };
}
