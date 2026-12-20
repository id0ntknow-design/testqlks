import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import {
  bumpSearchVersion,
  cacheDel,
  cacheDelPattern,
  cacheGetJson,
  cacheSetJson,
} from '../../lib/redis.js';
import type {
  CreateAmenityInput,
  CreateLocationInput,
  UpdateAmenityInput,
  UpdateLocationInput,
} from './catalog.schema.js';

const CACHE_KEY_LOCATIONS_TREE = 'ota:v1:locations:tree';
const CACHE_KEY_AMENITIES_LIST = 'ota:v1:amenities:list';
const CATALOG_CACHE_TTL_SECONDS = 3600;

export interface LocationDto {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  level: string;
  createdAt: string;
}

export interface LocationTreeNode extends LocationDto {
  children: LocationTreeNode[];
}

export interface AmenityDto {
  id: string;
  code: string;
  name: string;
  category: string;
  createdAt: string;
}

export interface CacheMeta {
  hit: boolean;
  redisEnabled: boolean;
}

function toLocationDto(row: {
  id: bigint;
  parent_id: bigint | null;
  code: string;
  name: string;
  level: string;
  created_at: Date;
}): LocationDto {
  return {
    id: row.id.toString(),
    parentId: row.parent_id !== null ? row.parent_id.toString() : null,
    code: row.code,
    name: row.name,
    level: row.level,
    createdAt: row.created_at.toISOString(),
  };
}

function toAmenityDto(row: {
  id: bigint;
  code: string;
  name: string;
  category: string;
  created_at: Date;
}): AmenityDto {
  return {
    id: row.id.toString(),
    code: row.code,
    name: row.name,
    category: row.category,
    createdAt: row.created_at.toISOString(),
  };
}

function buildLocationTree(
  rows: Array<{
    id: bigint;
    parent_id: bigint | null;
    code: string;
    name: string;
    level: string;
    created_at: Date;
  }>,
): LocationTreeNode[] {
  const nodeMap = new Map<string, LocationTreeNode>();
  const roots: LocationTreeNode[] = [];

  for (const row of rows) {
    nodeMap.set(row.id.toString(), {
      ...toLocationDto(row),
      children: [],
    });
  }

  for (const node of nodeMap.values()) {
    if (node.parentId !== null) {
      const parent = nodeMap.get(node.parentId);
      if (parent) {
        parent.children.push(node);
        continue;
      }
    }
    roots.push(node);
  }

  return roots;
}

async function assertValidParentLocation(parentId: bigint | null | undefined, selfId?: bigint): Promise<void> {
  if (parentId === undefined || parentId === null) {
    return;
  }
  if (selfId !== undefined && parentId === selfId) {
    throw new AppError(400, 'INVALID_PARENT_LOCATION', 'Location cannot be its own parent');
  }
  const parent = await prisma.locations.findUnique({
    where: { id: parentId },
    select: { id: true },
  });
  if (!parent) {
    throw new AppError(400, 'INVALID_PARENT_LOCATION', 'Parent location does not exist');
  }
}

async function invalidateLocationCaches(): Promise<void> {
  await Promise.all([
    cacheDel(CACHE_KEY_LOCATIONS_TREE),
    cacheDelPattern('ota:v1:locations:desc:*'),
    bumpSearchVersion(),
  ]);
}

async function invalidateAmenityCaches(): Promise<void> {
  await Promise.all([
    cacheDel(CACHE_KEY_AMENITIES_LIST),
    bumpSearchVersion(),
  ]);
}

/** Returns the 4-tier location hierarchy using Redis cache-aside (`ota:v1:locations:tree`, TTL 3600s). */
export async function getLocationTree(): Promise<{ items: LocationTreeNode[]; cache: CacheMeta }> {
  const cached = await cacheGetJson<LocationTreeNode[]>(CACHE_KEY_LOCATIONS_TREE);
  if (cached !== null) {
    return {
      items: cached,
      cache: { hit: true, redisEnabled: env.REDIS_ENABLED },
    };
  }

  const rows = await prisma.locations.findMany({
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const tree = buildLocationTree(rows);
  await cacheSetJson(CACHE_KEY_LOCATIONS_TREE, tree, CATALOG_CACHE_TTL_SECONDS);

  return {
    items: tree,
    cache: { hit: false, redisEnabled: env.REDIS_ENABLED },
  };
}

/** Creates a new location after validating `parentId` and invalidates location & search caches. */
export async function createLocation(input: CreateLocationInput): Promise<LocationDto> {
  await assertValidParentLocation(input.parentId);

  const created = await prisma.locations.create({
    data: {
      parent_id: input.parentId ?? null,
      code: input.code,
      name: input.name,
      level: input.level,
    },
  });

  await invalidateLocationCaches();
  return toLocationDto(created);
}

/** Updates a location (preventing `parentId === id`) and invalidates location & search caches. */
export async function updateLocation(id: bigint, input: UpdateLocationInput): Promise<LocationDto> {
  const existing = await prisma.locations.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'LOCATION_NOT_FOUND', 'Location not found');
  }

  await assertValidParentLocation(input.parentId, id);

  const updated = await prisma.locations.update({
    where: { id },
    data: {
      ...(input.parentId !== undefined ? { parent_id: input.parentId } : {}),
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.level !== undefined ? { level: input.level } : {}),
    },
  });

  await invalidateLocationCaches();
  return toLocationDto(updated);
}

/** Lists all amenities using Redis cache-aside (`ota:v1:amenities:list`, TTL 3600s). */
export async function listAmenities(): Promise<{ items: AmenityDto[]; cache: CacheMeta }> {
  const cached = await cacheGetJson<AmenityDto[]>(CACHE_KEY_AMENITIES_LIST);
  if (cached !== null) {
    return {
      items: cached,
      cache: { hit: true, redisEnabled: env.REDIS_ENABLED },
    };
  }

  const rows = await prisma.amenities.findMany({
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
  });
  const items = rows.map(toAmenityDto);
  await cacheSetJson(CACHE_KEY_AMENITIES_LIST, items, CATALOG_CACHE_TTL_SECONDS);

  return {
    items,
    cache: { hit: false, redisEnabled: env.REDIS_ENABLED },
  };
}

/** Creates a shared amenity and invalidates amenity & search caches. */
export async function createAmenity(input: CreateAmenityInput): Promise<AmenityDto> {
  const created = await prisma.amenities.create({
    data: {
      code: input.code,
      name: input.name,
      category: input.category,
    },
  });

  await invalidateAmenityCaches();
  return toAmenityDto(created);
}

/** Updates a shared amenity and invalidates amenity & search caches. */
export async function updateAmenity(id: bigint, input: UpdateAmenityInput): Promise<AmenityDto> {
  const existing = await prisma.amenities.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'AMENITY_NOT_FOUND', 'Amenity not found');
  }

  const updated = await prisma.amenities.update({
    where: { id },
    data: {
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
    },
  });

  await invalidateAmenityCaches();
  return toAmenityDto(updated);
}
