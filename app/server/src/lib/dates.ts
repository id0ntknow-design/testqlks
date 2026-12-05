import { z } from 'zod';

const MS_PER_DAY = 86_400_000;

/** Checks whether a string is a valid calendar date in strict `YYYY-MM-DD` format. */
export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parts = value.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/** Zod schema validating a strict calendar date string (`YYYY-MM-DD`). */
export const isoDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoDate, { message: 'Date must be a valid YYYY-MM-DD calendar date' });

/** Enumerates inclusive UTC `YYYY-MM-DD` dates from `from` through `to`. */
export function enumerateIsoDates(from: string, to: string): string[] {
  const result: string[] = [];
  let cursor = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  while (cursor <= end) {
    result.push(cursor.toISOString().slice(0, 10));
    cursor = new Date(cursor.getTime() + MS_PER_DAY);
  }
  return result;
}
