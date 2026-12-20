import { createClient, type RedisClientType } from 'redis';
import { env } from '../config/env.js';
import { toJsonSafe } from './serialize.js';

const SEARCH_VERSION_KEY = 'ota:v1:search:ver';

/** Shared node-redis client instance; cache helpers degrade gracefully when disabled or disconnected. */
export const redisClient: RedisClientType = createClient({
  url: env.REDIS_URL,
  socket: {
    connectTimeout: 1000,
    reconnectStrategy: (retries) => {
      if (retries > 3) return false;
      return Math.min(retries * 100, 500);
    },
  },
});

redisClient.on('error', () => {
  // Graceful degradation: cache callers fall back to PostgreSQL on Redis errors.
});

let connectPromise: Promise<boolean> | null = null;

async function ensureConnected(): Promise<boolean> {
  if (!env.REDIS_ENABLED) {
    return false;
  }
  if (redisClient.isReady) {
    return true;
  }
  if (!connectPromise) {
    connectPromise = redisClient
      .connect()
      .then(() => true)
      .catch(() => false)
      .finally(() => {
        connectPromise = null;
      });
  }
  return connectPromise;
}

/** Reads and parses a JSON value from Redis, returning null on miss, disable, or error. */
export async function cacheGetJson<T>(key: string): Promise<T | null> {
  try {
    if (!(await ensureConnected())) return null;
    const raw = await redisClient.get(key);
    if (raw === null) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Serializes a value safely (handling BigInt/Date/Decimal) and writes it to Redis with TTL. */
export async function cacheSetJson(
  key: string,
  value: unknown,
  ttlSeconds: number,
): Promise<void> {
  try {
    if (!(await ensureConnected())) return;
    const payload = JSON.stringify(toJsonSafe(value));
    await redisClient.set(key, payload, { EX: ttlSeconds });
  } catch {
    // Graceful degradation when Redis is unavailable.
  }
}

/** Deletes one or more exact cache keys if Redis is available. */
export async function cacheDel(...keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  try {
    if (!(await ensureConnected())) return;
    await redisClient.del(keys);
  } catch {
    // Graceful degradation when Redis is unavailable.
  }
}

/** Deletes keys matching a glob pattern via SCAN (never KEYS *) for safe invalidation. */
export async function cacheDelPattern(pattern: string): Promise<void> {
  try {
    if (!(await ensureConnected())) return;
    const keysToDelete: string[] = [];
    for await (const key of redisClient.scanIterator({ MATCH: pattern, COUNT: 100 })) {
      keysToDelete.push(key);
    }
    if (keysToDelete.length > 0) {
      await redisClient.del(keysToDelete);
    }
  } catch {
    // Graceful degradation when Redis is unavailable.
  }
}

/** Returns the current O(1) search cache version token, initializing it to `'1'` if missing. */
export async function getSearchVersion(): Promise<string> {
  try {
    if (!(await ensureConnected())) return '1';
    const current = await redisClient.get(SEARCH_VERSION_KEY);
    if (current !== null) {
      return current;
    }
    await redisClient.set(SEARCH_VERSION_KEY, '1', { NX: true });
    return (await redisClient.get(SEARCH_VERSION_KEY)) ?? '1';
  } catch {
    return '1';
  }
}

/** Increments the O(1) search cache version key to invalidate all cached search queries. */
export async function bumpSearchVersion(): Promise<number | null> {
  try {
    if (!(await ensureConnected())) return null;
    return await redisClient.incr(SEARCH_VERSION_KEY);
  } catch {
    return null;
  }
}
