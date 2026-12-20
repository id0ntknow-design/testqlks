interface DecimalLike {
  s: number;
  e: number;
  d: number[];
  toNumber: () => number;
}

function isDecimalLike(value: unknown): value is DecimalLike {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Partial<DecimalLike>;
  return (
    typeof record.toNumber === 'function' &&
    typeof record.s === 'number' &&
    typeof record.e === 'number' &&
    Array.isArray(record.d)
  );
}

/**
 * Recursively normalizes database values for JSON responses:
 * - bigint -> string
 * - Date -> ISO-8601 UTC string
 * - Prisma Decimal -> number (VND integers / ratings)
 */
export function toJsonSafe<T>(data: T): unknown {
  if (data === null || data === undefined) {
    return data;
  }

  if (typeof data === 'bigint') {
    return data.toString();
  }

  if (data instanceof Date) {
    return data.toISOString();
  }

  if (isDecimalLike(data)) {
    return data.toNumber();
  }

  if (Array.isArray(data)) {
    return data.map((item) => toJsonSafe(item));
  }

  if (typeof data === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) {
        output[key] = toJsonSafe(value);
      }
    }
    return output;
  }

  return data;
}
