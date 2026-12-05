import { extractSqlState } from './errors.js';

const RETRYABLE_SQLSTATES = new Set(['40P01', '40001']);
const DEFAULT_MAX_ATTEMPTS = 3;
const MIN_JITTER_MS = 20;
const MAX_JITTER_MS = 80;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomJitterMs(): number {
  return Math.floor(MIN_JITTER_MS + Math.random() * (MAX_JITTER_MS - MIN_JITTER_MS + 1));
}

/**
 * Executes a transactional database call with bounded retry (max 3 attempts,
 * 20–80ms random jitter) on PostgreSQL deadlock (`40P01`) or serialization failure (`40001`).
 */
export async function withDeadlockRetry<T>(
  fn: () => Promise<T>,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const sqlState = extractSqlState(err);
      if (!sqlState || !RETRYABLE_SQLSTATES.has(sqlState) || attempt === maxAttempts) {
        throw err;
      }
      await sleep(randomJitterMs());
    }
  }
  throw lastError;
}
