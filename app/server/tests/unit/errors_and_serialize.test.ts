import { describe, expect, it } from 'vitest';
import { AppError, mapDbErrorToHttp } from '../../src/lib/errors.js';
import { toJsonSafe } from '../../src/lib/serialize.js';

describe('mapDbErrorToHttp', () => {
  it('maps P2010 with meta.code P0002 to 409 with original message code', () => {
    const err = {
      code: 'P2010',
      message: 'Raw query failed',
      meta: {
        code: 'P0002',
        message: 'INSUFFICIENT_ROOM_INVENTORY',
      },
    };

    const mapped = mapDbErrorToHttp(err);
    expect(mapped).toBeInstanceOf(AppError);
    expect(mapped.status).toBe(409);
    expect(mapped.code).toBe('INSUFFICIENT_ROOM_INVENTORY');
  });

  it('maps P2010 with meta.code P0002 ROOM_INVENTORY_CLOSED to 409', () => {
    const err = {
      code: 'P2010',
      meta: {
        code: 'P0002',
        message: 'ERROR: ROOM_INVENTORY_CLOSED',
      },
    };

    const mapped = mapDbErrorToHttp(err);
    expect(mapped.status).toBe(409);
    expect(mapped.code).toBe('ROOM_INVENTORY_CLOSED');
  });

  it('maps P2010 with meta.code 23P01 to 409 ROOM_SCHEDULE_OVERLAP', () => {
    const err = {
      code: 'P2010',
      meta: {
        code: '23P01',
        message: 'conflicting key value violates exclusion constraint "excl_booking_items_room_overlap"',
      },
    };

    const mapped = mapDbErrorToHttp(err);
    expect(mapped.status).toBe(409);
    expect(mapped.code).toBe('ROOM_SCHEDULE_OVERLAP');
  });

  it('maps P2010 with meta.code P0003 to 403 IMMUTABLE_RECORD', () => {
    const err = {
      code: 'P2010',
      meta: {
        code: 'P0003',
        message: 'IMMUTABLE_FINALIZED_PAYMENT',
      },
    };

    const mapped = mapDbErrorToHttp(err);
    expect(mapped.status).toBe(403);
    expect(mapped.code).toBe('IMMUTABLE_RECORD');
  });

  it('maps Prisma P2002 and PG 23505 to 409 UNIQUE_CONSTRAINT_VIOLATION', () => {
    const prismaErr = { code: 'P2002', meta: { target: ['email'] } };
    const pgErr = { code: '23505', message: 'duplicate key value violates unique constraint' };

    expect(mapDbErrorToHttp(prismaErr)).toMatchObject({
      status: 409,
      code: 'UNIQUE_CONSTRAINT_VIOLATION',
    });
    expect(mapDbErrorToHttp(pgErr)).toMatchObject({
      status: 409,
      code: 'UNIQUE_CONSTRAINT_VIOLATION',
    });
  });

  it('maps 23514 check constraint violation to 400 CHECK_CONSTRAINT_VIOLATION', () => {
    const directErr = { code: '23514', message: 'violates check constraint' };
    const wrappedErr = {
      code: 'P2010',
      meta: { code: '23514', message: 'new row violates check constraint' },
    };

    expect(mapDbErrorToHttp(directErr)).toMatchObject({
      status: 400,
      code: 'CHECK_CONSTRAINT_VIOLATION',
    });
    expect(mapDbErrorToHttp(wrappedErr)).toMatchObject({
      status: 400,
      code: 'CHECK_CONSTRAINT_VIOLATION',
    });
  });

  it('maps P0001 conflict, bad request, and not found codes accurately', () => {
    const conflictErr = {
      code: 'P2010',
      meta: { code: 'P0001', message: 'BOOKING_HOLD_EXPIRED' },
    };
    const badRequestErr = {
      code: 'P2010',
      meta: { code: 'P0001', message: 'CHECK_OUT_MUST_BE_AFTER_CHECK_IN' },
    };
    const notFoundErr = {
      code: 'P2010',
      meta: { code: 'P0001', message: 'BOOKING_NOT_FOUND' },
    };

    expect(mapDbErrorToHttp(conflictErr)).toMatchObject({
      status: 409,
      code: 'BOOKING_HOLD_EXPIRED',
    });
    expect(mapDbErrorToHttp(badRequestErr)).toMatchObject({
      status: 400,
      code: 'CHECK_OUT_MUST_BE_AFTER_CHECK_IN',
    });
    expect(mapDbErrorToHttp(notFoundErr)).toMatchObject({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
    });
  });

  it('maps FK violations, permission denied, and deadlock/serialization exhaustion', () => {
    expect(mapDbErrorToHttp({ code: 'P2003' })).toMatchObject({
      status: 409,
      code: 'REFERENCED_RECORD_IN_USE',
    });
    expect(
      mapDbErrorToHttp({
        message: 'ConnectorError(QueryError(PostgresError { code: "23001", message: "violates RESTRICT" }))',
      }),
    ).toMatchObject({
      status: 409,
      code: 'REFERENCED_RECORD_IN_USE',
    });
    expect(mapDbErrorToHttp({ code: 'P2010', meta: { code: '42501', message: 'permission denied' } })).toMatchObject({
      status: 403,
      code: 'DB_PERMISSION_DENIED',
    });
    expect(mapDbErrorToHttp({ code: 'P2010', meta: { code: '40P01', message: 'deadlock detected' } })).toMatchObject({
      status: 503,
      code: 'CONCURRENT_TRANSACTION_RETRY_EXHAUSTED',
    });
  });

  it('returns existing AppError instance unchanged', () => {
    const original = new AppError(422, 'CUSTOM_ERROR', 'Custom message');
    expect(mapDbErrorToHttp(original)).toBe(original);
  });

  it('extracts inner PostgresError token when wrapped by Prisma ORM ConnectorError', () => {
    const err = {
      message:
        'Invalid `prisma.reviews.create()` invocation:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "P0001", message: "REVIEW_REQUIRES_COMPLETED_BOOKING", severity: "ERROR", detail: Some("..."), column: None, hint: None }), transient: false })',
    };
    expect(mapDbErrorToHttp(err)).toMatchObject({
      status: 400,
      code: 'REVIEW_REQUIRES_COMPLETED_BOOKING',
    });
  });
});

describe('toJsonSafe', () => {
  it('converts BigInt(42) to string "42"', () => {
    expect(toJsonSafe(BigInt(42))).toBe('42');
  });

  it('recursively converts nested BigInt, Date, and Decimal-like values', () => {
    const createdAt = new Date('2026-12-05T08:00:00.000Z');
    const decimalLike = {
      s: 1,
      e: 6,
      d: [1500000],
      toNumber: () => 1500000,
    };

    const result = toJsonSafe({
      id: BigInt(42),
      amount: decimalLike,
      createdAt,
      items: [{ roomTypeId: BigInt(7), note: null, count: 2 }],
    });

    expect(result).toEqual({
      id: '42',
      amount: 1500000,
      createdAt: '2026-12-05T08:00:00.000Z',
      items: [{ roomTypeId: '7', note: null, count: 2 }],
    });
  });
});
