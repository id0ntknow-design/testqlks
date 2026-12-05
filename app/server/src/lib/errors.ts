/** Standardized HTTP error carrying an API error code and optional diagnostic details. */
export class AppError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const P0001_STATUS_MAP: ReadonlyMap<string, number> = new Map([
  // 409 Conflict
  ['BOOKING_HOLD_EXPIRED', 409],
  ['BOOKING_NOT_PAYABLE_IN_CURRENT_STATUS', 409],
  ['BOOKING_CANNOT_BE_CANCELLED', 409],
  ['CHECKIN_REQUIRES_CONFIRMED_STATUS', 409],
  ['CHECKOUT_REQUIRES_CHECKED_IN_STATUS', 409],
  ['IDEMPOTENCY_KEY_CONFLICT', 409],
  ['IDEMPOTENCY_KEY_ALREADY_FAILED', 409],
  ['HOTEL_NOT_AVAILABLE', 409],
  ['CANCELLATION_POLICY_MISSING', 409],
  // 403 Forbidden
  ['CUSTOMER_NOT_ACTIVE', 403],
  // 400 Bad Request
  ['CHECK_OUT_MUST_BE_AFTER_CHECK_IN', 400],
  ['CHECK_IN_DATE_IN_PAST', 400],
  ['INVALID_GUEST_COUNT', 400],
  ['INVALID_HOLD_MINUTES', 400],
  ['INVALID_BOOKING_ITEMS', 400],
  ['INVALID_ITEM_QUANTITY', 400],
  ['ROOM_TYPE_NOT_IN_HOTEL', 400],
  ['EXCEEDS_MAX_OCCUPANCY', 400],
  ['INVALID_OR_DUPLICATE_ROOM_IDS', 400],
  ['ROOM_TYPE_MISMATCH_IN_CHECKIN', 400],
  ['REVIEW_REQUIRES_COMPLETED_BOOKING', 400],
  ['REVIEW_CUSTOMER_MISMATCH', 400],
  ['REVIEW_HOTEL_MISMATCH', 400],
  ['IDEMPOTENCY_KEY_REQUIRED', 400],
  ['BULK_ITEM_CANNOT_ASSIGN_SINGLE_ROOM', 400],
  // 404 Not Found
  ['BOOKING_NOT_FOUND', 404],
  ['ROOM_TYPE_NOT_FOUND', 404],
  ['ASSIGNED_ROOM_NOT_FOUND', 404],
  ['REVIEW_BOOKING_NOT_FOUND', 404],
]);

interface RawDbErrorShape {
  code?: unknown;
  message?: unknown;
  meta?: {
    code?: unknown;
    message?: unknown;
  };
}

function extractPgToken(rawMessage: string): string {
  const embeddedMessageMatch = /PostgresError\s*\{[^}]*message:\s*"([^"]+)"/i.exec(rawMessage);
  const target = embeddedMessageMatch?.[1] ?? rawMessage;
  const cleaned = target.replace(/^ERROR:\s*/i, '').trim();
  const match = /^([A-Z][A-Z0-9_]+)\b/.exec(cleaned);
  return match?.[1] ?? cleaned;
}

function extractEmbeddedPgCode(rawMessage: string): string | undefined {
  const match = /PostgresError\s*\{\s*code:\s*"([A-Z0-9]{5})"/i.exec(rawMessage);
  return match?.[1];
}

/** Extracts the PostgreSQL SQLSTATE (or Prisma error code) from a raw or Prisma-wrapped error. */
export function extractSqlState(err: unknown): string | undefined {
  const candidate = (typeof err === 'object' && err !== null ? err : {}) as RawDbErrorShape;
  const prismaCode = typeof candidate.code === 'string' ? candidate.code : undefined;
  const metaCode = typeof candidate.meta?.code === 'string' ? candidate.meta.code : undefined;
  const rawPgMessage =
    typeof candidate.meta?.message === 'string'
      ? candidate.meta.message
      : typeof candidate.message === 'string'
        ? candidate.message
        : '';

  return metaCode ?? prismaCode ?? extractEmbeddedPgCode(rawPgMessage);
}

/** Maps Prisma and PostgreSQL exceptions (including P2010-wrapped SQLSTATEs) to AppError. */
export function mapDbErrorToHttp(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }

  const candidate = (typeof err === 'object' && err !== null ? err : {}) as RawDbErrorShape;
  const prismaCode = typeof candidate.code === 'string' ? candidate.code : undefined;
  const rawPgMessage =
    typeof candidate.meta?.message === 'string'
      ? candidate.meta.message
      : typeof candidate.message === 'string'
        ? candidate.message
        : 'Database error';

  const sqlState = extractSqlState(err);

  const token = extractPgToken(rawPgMessage);

  if (sqlState === 'P0002') {
    return new AppError(409, token || 'INVENTORY_CONFLICT', rawPgMessage);
  }

  if (sqlState === '23P01') {
    return new AppError(409, 'ROOM_SCHEDULE_OVERLAP', rawPgMessage);
  }

  if (sqlState === '23505' || prismaCode === 'P2002') {
    return new AppError(409, 'UNIQUE_CONSTRAINT_VIOLATION', rawPgMessage);
  }

  if (sqlState === 'P0001') {
    const status = P0001_STATUS_MAP.get(token) ?? 400;
    return new AppError(status, token || 'BUSINESS_RULE_VIOLATION', rawPgMessage);
  }

  if (sqlState === '23514') {
    return new AppError(400, 'CHECK_CONSTRAINT_VIOLATION', rawPgMessage);
  }

  if (sqlState === '23503' || sqlState === '23001' || prismaCode === 'P2003') {
    return new AppError(409, 'REFERENCED_RECORD_IN_USE', rawPgMessage);
  }

  if (sqlState === 'P0003') {
    return new AppError(403, 'IMMUTABLE_RECORD', rawPgMessage);
  }

  if (sqlState === '42501') {
    return new AppError(403, 'DB_PERMISSION_DENIED', rawPgMessage);
  }

  if (sqlState === '40P01' || sqlState === '40001') {
    return new AppError(503, 'CONCURRENT_TRANSACTION_RETRY_EXHAUSTED', rawPgMessage);
  }

  if (prismaCode === 'P2025') {
    return new AppError(404, 'RECORD_NOT_FOUND', rawPgMessage);
  }

  return new AppError(500, 'INTERNAL_SERVER_ERROR', rawPgMessage);
}
