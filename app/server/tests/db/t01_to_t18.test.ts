import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type DbTestEnvironment,
  type PgPool,
  type PgPoolClient,
  startPostgresTestEnvironment,
} from './testcontainers_setup.js';

interface SeedIds {
  adminId: string;
  custAnId: string;
  custBinhId: string;
  custChiId: string;
  partnerHnId: string;
  htlHn01Id: string;
  htlDn01Id: string;
  htlPq01Id: string;
  rtHn01StdId: string;
  rtHn01DlxId: string;
  rtDn01DlxId: string;
  rtPq01DlxId: string;
  polHn01Id: string;
  roomStd01Id: string;
  roomStd02Id: string;
  roomDlx03Id: string;
  demoRefBookingId: string;
  demoCmpNoRevBookingId: string;
  demoCnfBookingId: string;
}

interface PgErrorShape {
  code?: string;
  message: string;
  detail?: string;
}

function isPgDatabaseError(err: unknown): err is pg.DatabaseError {
  return typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string';
}

async function withRollbackTx<T>(pool: PgPool, fn: (client: PgPoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  await client.query('BEGIN');
  try {
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

async function expectPgError(
  client: PgPoolClient,
  action: () => Promise<unknown>,
  expectedCode?: string | string[],
): Promise<PgErrorShape> {
  const savepoint = 'sp_expect_pg_err';
  await client.query(`SAVEPOINT ${savepoint}`);
  try {
    await action();
    await client.query(`RELEASE SAVEPOINT ${savepoint}`);
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    await client.query(`RELEASE SAVEPOINT ${savepoint}`);
    if (!isPgDatabaseError(err)) {
      throw err;
    }
    if (expectedCode !== undefined) {
      const allowed = Array.isArray(expectedCode) ? expectedCode : [expectedCode];
      expect(allowed).toContain(err.code);
    }
    return { code: err.code, message: err.message, detail: err.detail };
  }
  throw new Error(
    `Expected PostgreSQL error (${Array.isArray(expectedCode) ? expectedCode.join('|') : expectedCode ?? 'any'}), but query succeeded`,
  );
}

async function expectPoolPgError(
  pool: PgPool,
  action: () => Promise<unknown>,
  expectedCode: string | string[],
): Promise<PgErrorShape> {
  try {
    await action();
  } catch (err) {
    if (!isPgDatabaseError(err)) {
      throw err;
    }
    const allowed = Array.isArray(expectedCode) ? expectedCode : [expectedCode];
    expect(allowed).toContain(err.code);
    return { code: err.code, message: err.message, detail: err.detail };
  }
  throw new Error(
    `Expected PostgreSQL error (${Array.isArray(expectedCode) ? expectedCode.join('|') : expectedCode}), but query succeeded`,
  );
}

async function callCreateBookingHold(
  client: PgPoolClient,
  params: {
    customerId: string;
    hotelId: string;
    items: Array<{ room_type_id: string | number; quantity: number }>;
    checkInOffsetDays: number;
    checkOutOffsetDays: number;
    guestCount: number;
    holdMinutes?: number;
  },
): Promise<{ bookingId: string; bookingCode: string }> {
  const normalizedItems = params.items.map((item) => ({
    room_type_id: Number(item.room_type_id),
    quantity: item.quantity,
  }));
  const res = await client.query<{ p_booking_id: string; p_booking_code: string }>(
    `CALL sp_create_booking_hold(
       $1::bigint,
       $2::bigint,
       $3::jsonb,
       (CURRENT_DATE + $4::int)::date,
       (CURRENT_DATE + $5::int)::date,
       $6::smallint,
       $7::int,
       NULL,
       NULL
     )`,
    [
      params.customerId,
      params.hotelId,
      JSON.stringify(normalizedItems),
      params.checkInOffsetDays,
      params.checkOutOffsetDays,
      params.guestCount,
      params.holdMinutes ?? 15,
    ],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error('sp_create_booking_hold returned no OUT parameters');
  }
  return { bookingId: row.p_booking_id, bookingCode: row.p_booking_code };
}

async function callConfirmPayment(
  client: PgPoolClient,
  bookingId: string,
  method: string,
  idempotencyKey: string,
): Promise<string> {
  const res = await client.query<{ p_payment_id: string }>(
    'CALL sp_confirm_booking_payment($1::bigint, $2::varchar, $3::varchar, NULL)',
    [bookingId, method, idempotencyKey],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error('sp_confirm_booking_payment returned no OUT payment_id');
  }
  return row.p_payment_id;
}

async function callCancelBooking(
  client: PgPoolClient,
  bookingId: string,
  actorId: string,
  reason: string,
  idempotencyKey: string,
): Promise<string> {
  const res = await client.query<{ p_refund_amount: string }>(
    'CALL sp_cancel_booking($1::bigint, $2::bigint, $3::text, $4::varchar, NULL)',
    [bookingId, actorId, reason, idempotencyKey],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error('sp_cancel_booking returned no OUT refund_amount');
  }
  return row.p_refund_amount;
}

async function callReleaseExpiredHolds(client: PgPoolClient): Promise<number> {
  const res = await client.query<{ p_released_count: number }>(
    'CALL sp_release_expired_holds(NULL)',
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error('sp_release_expired_holds returned no OUT released_count');
  }
  return Number(row.p_released_count);
}

async function callCheckIn(
  client: PgPoolClient,
  bookingId: string,
  roomIds: string[],
  actorId: string,
): Promise<void> {
  await client.query(
    'CALL sp_check_in_booking($1::bigint, $2::bigint[], $3::bigint)',
    [bookingId, roomIds.map((id) => Number(id)), actorId],
  );
}

async function callCheckOut(
  client: PgPoolClient,
  bookingId: string,
  actorId: string,
): Promise<void> {
  await client.query(
    'CALL sp_check_out_booking($1::bigint, $2::bigint)',
    [bookingId, actorId],
  );
}

async function loadSeedIds(pool: PgPool): Promise<SeedIds> {
  const usersRes = await pool.query<{ id: string; email: string }>(
    `SELECT id, email FROM users WHERE email = ANY($1::text[])`,
    [['admin@hotelota.vn', 'an.nguyen@example.vn', 'binh.tran@example.vn', 'chi.le@example.vn', 'doitac.hanoi@hotelota.vn']],
  );
  const userByEmail = new Map(usersRes.rows.map((r) => [r.email, r.id]));

  const hotelsRes = await pool.query<{ id: string; code: string }>(
    `SELECT id, code FROM hotels WHERE code = ANY($1::text[])`,
    [['HTL-HN-01', 'HTL-DN-01', 'HTL-PQ-01']],
  );
  const hotelByCode = new Map(hotelsRes.rows.map((r) => [r.code, r.id]));

  const htlHn01Id = hotelByCode.get('HTL-HN-01')!;
  const htlDn01Id = hotelByCode.get('HTL-DN-01')!;
  const htlPq01Id = hotelByCode.get('HTL-PQ-01')!;

  const rtRes = await pool.query<{ id: string; hotel_id: string; code: string }>(
    `SELECT id, hotel_id, code FROM room_types WHERE hotel_id = ANY($1::bigint[])`,
    [[htlHn01Id, htlDn01Id, htlPq01Id]],
  );
  const findRt = (hotelId: string, code: string): string =>
    rtRes.rows.find((r) => r.hotel_id === hotelId && r.code === code)!.id;

  const rtHn01StdId = findRt(htlHn01Id, 'STD');
  const rtHn01DlxId = findRt(htlHn01Id, 'DLX');
  const rtDn01DlxId = findRt(htlDn01Id, 'DLX');
  const rtPq01DlxId = findRt(htlPq01Id, 'DLX');

  const polRes = await pool.query<{ id: string }>(
    `SELECT id FROM cancellation_policies WHERE hotel_id = $1 AND is_default = TRUE`,
    [htlHn01Id],
  );

  const roomsRes = await pool.query<{ id: string; room_type_id: string; room_number: string }>(
    `SELECT id, room_type_id, room_number FROM rooms WHERE room_type_id = ANY($1::bigint[])`,
    [[rtHn01StdId, rtHn01DlxId]],
  );
  const findRoom = (rtId: string, roomNumber: string): string =>
    roomsRes.rows.find((r) => r.room_type_id === rtId && r.room_number === roomNumber)!.id;

  const bkRes = await pool.query<{ id: string; booking_code: string }>(
    `SELECT id, booking_code FROM bookings WHERE booking_code = ANY($1::text[])`,
    [['BK-DEMO-REF01', 'BK-DEMO-CMP02', 'BK-DEMO-CNF04']],
  );
  const bkByCode = new Map(bkRes.rows.map((r) => [r.booking_code, r.id]));

  return {
    adminId: userByEmail.get('admin@hotelota.vn')!,
    custAnId: userByEmail.get('an.nguyen@example.vn')!,
    custBinhId: userByEmail.get('binh.tran@example.vn')!,
    custChiId: userByEmail.get('chi.le@example.vn')!,
    partnerHnId: userByEmail.get('doitac.hanoi@hotelota.vn')!,
    htlHn01Id,
    htlDn01Id,
    htlPq01Id,
    rtHn01StdId,
    rtHn01DlxId,
    rtDn01DlxId,
    rtPq01DlxId,
    polHn01Id: polRes.rows[0]!.id,
    roomStd01Id: findRoom(rtHn01StdId, 'STD-01'),
    roomStd02Id: findRoom(rtHn01StdId, 'STD-02'),
    roomDlx03Id: findRoom(rtHn01DlxId, 'DLX-03'),
    demoRefBookingId: bkByCode.get('BK-DEMO-REF01')!,
    demoCmpNoRevBookingId: bkByCode.get('BK-DEMO-CMP02')!,
    demoCnfBookingId: bkByCode.get('BK-DEMO-CNF04')!,
  };
}

describe('PostgreSQL 18 Real Acceptance Suite (T01-T18)', () => {
  let env: DbTestEnvironment;
  let seeds: SeedIds;

  beforeAll(async () => {
    env = await startPostgresTestEnvironment();
    seeds = await loadSeedIds(env.migratorPool);

    // Baseline schema check matching verify_all.sql: 16 tables, 3 views, Q18 drift = 0
    const tableCountRes = await env.migratorPool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`,
    );
    expect(tableCountRes.rows[0]?.cnt).toBe(16);

    const viewCountRes = await env.migratorPool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM information_schema.views WHERE table_schema = 'public'`,
    );
    expect(viewCountRes.rows[0]?.cnt).toBe(3);

    const q18Res = await env.migratorPool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM (
         SELECT b.id
           FROM bookings b
           JOIN booking_night_rates bnr ON bnr.booking_id = b.id
          GROUP BY b.id, b.total_amount
         HAVING b.total_amount <> SUM(bnr.quantity * bnr.nightly_price_snapshot)
       ) AS drift`,
    );
    expect(q18Res.rows[0]?.cnt).toBe(0);
  }, 180_000);

  afterAll(async () => {
    if (env) {
      await env.teardown();
    }
  }, 60_000);

  it('T01: rejects check_out_date <= check_in_date via CHECK constraint and sp_create_booking_hold', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      // Equal dates violate chk_bookings_dates (23514)
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO bookings (
               booking_code, customer_id, hotel_id, policy_id,
               check_in_date, check_out_date, guest_count, status,
               free_cancel_hours_snapshot, penalty_percent_snapshot, total_amount
             ) VALUES (
               'BK-TEST-T01-EQ', $1, $2, $3,
               CURRENT_DATE + 5, CURRENT_DATE + 5, 2, 'HOLD', 48, 25.00, 800000
             )`,
            [seeds.custAnId, seeds.htlHn01Id, seeds.polHn01Id],
          ),
        '23514',
      );

      // check_out_date < check_in_date violates chk_bookings_dates (23514)
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO bookings (
               booking_code, customer_id, hotel_id, policy_id,
               check_in_date, check_out_date, guest_count, status,
               free_cancel_hours_snapshot, penalty_percent_snapshot, total_amount
             ) VALUES (
               'BK-TEST-T01-LT', $1, $2, $3,
               CURRENT_DATE + 6, CURRENT_DATE + 5, 2, 'HOLD', 48, 25.00, 800000
             )`,
            [seeds.custAnId, seeds.htlHn01Id, seeds.polHn01Id],
          ),
        '23514',
      );

      // Procedure also rejects check_out <= check_in (P0001)
      const procErr = await expectPgError(
        client,
        () =>
          callCreateBookingHold(client, {
            customerId: seeds.custAnId,
            hotelId: seeds.htlHn01Id,
            items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
            checkInOffsetDays: 5,
            checkOutOffsetDays: 5,
            guestCount: 2,
          }),
        'P0001',
      );
      expect(procErr.message).toContain('CHECK_OUT_MUST_BE_AFTER_CHECK_IN');
    });
  });

  it('T02: rejects room_inventory update when booked_count + held_count > total_allotment', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      await expectPgError(
        client,
        () =>
          client.query(
            `UPDATE room_inventory
                SET held_count = total_allotment + 1
              WHERE room_type_id = $1 AND stay_date = CURRENT_DATE + 12`,
            [seeds.rtHn01StdId],
          ),
        '23514',
      );

      await expectPgError(
        client,
        () =>
          client.query(
            `UPDATE room_inventory
                SET booked_count = total_allotment, held_count = 1
              WHERE room_type_id = $1 AND stay_date = CURRENT_DATE + 12`,
            [seeds.rtHn01StdId],
          ),
        '23514',
      );
    });
  });

  it('T03: enforces ON DELETE RESTRICT on referenced parent and immutability of payments/audit_logs', async () => {
    await withRollbackTx(env.migratorPool, async (client) => {
      // Deleting referenced booking fails due to RESTRICT FK from payments/reviews (23001 restrict_violation or 23503 foreign_key_violation)
      await expectPgError(
        client,
        () => client.query('DELETE FROM bookings WHERE id = $1', [seeds.demoRefBookingId]),
        ['23503', '23001'],
      );

      // Deleting referenced hotel fails due to RESTRICT FK (23001 or 23503)
      await expectPgError(
        client,
        () => client.query('DELETE FROM hotels WHERE id = $1', [seeds.htlHn01Id]),
        ['23503', '23001'],
      );

      // Deleting or updating audit_logs blocked by trg_immutable_audit_logs (P0003)
      const delAuditErr = await expectPgError(
        client,
        () => client.query('DELETE FROM audit_logs WHERE id = (SELECT id FROM audit_logs ORDER BY id ASC LIMIT 1)'),
        'P0003',
      );
      expect(delAuditErr.message).toContain('IMMUTABLE_RECORD_DELETE_FORBIDDEN');

      const updAuditErr = await expectPgError(
        client,
        () => client.query("UPDATE audit_logs SET action = 'TAMPERED' WHERE id = (SELECT id FROM audit_logs ORDER BY id ASC LIMIT 1)"),
        'P0003',
      );
      expect(updAuditErr.message).toContain('IMMUTABLE_RECORD_UPDATE_FORBIDDEN');

      // Deleting or updating finalized SUCCESS payment blocked by trg_immutable_payments (P0003)
      const delPayErr = await expectPgError(
        client,
        () => client.query("DELETE FROM payments WHERE booking_id = $1 AND status = 'SUCCESS'", [seeds.demoRefBookingId]),
        'P0003',
      );
      expect(delPayErr.message).toContain('IMMUTABLE_RECORD_DELETE_FORBIDDEN');

      const updPayErr = await expectPgError(
        client,
        () => client.query("UPDATE payments SET amount = 1 WHERE booking_id = $1 AND status = 'SUCCESS'", [seeds.demoRefBookingId]),
        'P0003',
      );
      expect(updPayErr.message).toContain('IMMUTABLE_FINALIZED_PAYMENT');
    });
  });

  it('T04: rejects duplicate user email and duplicate booking_code via UNIQUE constraints', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO users (email, password_hash, full_name, role)
             VALUES ('an.nguyen@example.vn', 'hash', 'Duplicate Email', 'CUSTOMER')`,
          ),
        '23505',
      );

      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO bookings (
               booking_code, customer_id, hotel_id, policy_id,
               check_in_date, check_out_date, guest_count, status,
               free_cancel_hours_snapshot, penalty_percent_snapshot, total_amount
             ) VALUES (
               'BK-DEMO-REF01', $1, $2, $3,
               CURRENT_DATE + 5, CURRENT_DATE + 7, 2, 'HOLD', 48, 25.00, 1600000
             )`,
            [seeds.custAnId, seeds.htlHn01Id, seeds.polHn01Id],
          ),
        '23505',
      );
    });
  });

  it('T05: rejects PENDING hotel and cross-hotel room type mixing without mutating inventory', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const beforeInv = await client.query<{ sum_held: string }>(
        `SELECT COALESCE(SUM(held_count), 0)::text AS sum_held
           FROM room_inventory
          WHERE room_type_id = ANY($1::bigint[])
            AND stay_date >= CURRENT_DATE + 14
            AND stay_date < CURRENT_DATE + 16`,
        [[seeds.rtPq01DlxId, seeds.rtHn01StdId, seeds.rtDn01DlxId]],
      );
      expect(beforeInv.rows[0]?.sum_held).toBe('0');

      const pendingErr = await expectPgError(
        client,
        () =>
          callCreateBookingHold(client, {
            customerId: seeds.custAnId,
            hotelId: seeds.htlPq01Id,
            items: [{ room_type_id: seeds.rtPq01DlxId, quantity: 1 }],
            checkInOffsetDays: 14,
            checkOutOffsetDays: 16,
            guestCount: 2,
          }),
        'P0001',
      );
      expect(pendingErr.message).toContain('HOTEL_NOT_AVAILABLE');

      const mixErr = await expectPgError(
        client,
        () =>
          callCreateBookingHold(client, {
            customerId: seeds.custAnId,
            hotelId: seeds.htlHn01Id,
            items: [
              { room_type_id: seeds.rtHn01StdId, quantity: 1 },
              { room_type_id: seeds.rtDn01DlxId, quantity: 1 },
            ],
            checkInOffsetDays: 14,
            checkOutOffsetDays: 16,
            guestCount: 2,
          }),
        'P0001',
      );
      expect(mixErr.message).toContain('ROOM_TYPE_NOT_IN_HOTEL');

      const afterInv = await client.query<{ sum_held: string }>(
        `SELECT COALESCE(SUM(held_count), 0)::text AS sum_held
           FROM room_inventory
          WHERE room_type_id = ANY($1::bigint[])
            AND stay_date >= CURRENT_DATE + 14
            AND stay_date < CURRENT_DATE + 16`,
        [[seeds.rtPq01DlxId, seeds.rtHn01StdId, seeds.rtDn01DlxId]],
      );
      expect(afterInv.rows[0]?.sum_held).toBe('0');
    });
  });

  it('T06: enforces All-or-nothing rollback on multi-room-type hold when middle night is closed or lacks inventory', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      // Case 1: 2nd room type closed on middle night (+15)
      await client.query(
        `UPDATE room_inventory SET is_closed = TRUE
          WHERE room_type_id = $1 AND stay_date = CURRENT_DATE + 15`,
        [seeds.rtHn01DlxId],
      );

      const closedErr = await expectPgError(
        client,
        () =>
          callCreateBookingHold(client, {
            customerId: seeds.custAnId,
            hotelId: seeds.htlHn01Id,
            items: [
              { room_type_id: seeds.rtHn01StdId, quantity: 1 },
              { room_type_id: seeds.rtHn01DlxId, quantity: 1 },
            ],
            checkInOffsetDays: 14,
            checkOutOffsetDays: 17,
            guestCount: 4,
          }),
        'P0002',
      );
      expect(closedErr.message).toContain('ROOM_INVENTORY_CLOSED');

      const stdHeldAfterClosed = await client.query<{ sum_held: string }>(
        `SELECT COALESCE(SUM(held_count), 0)::text AS sum_held
           FROM room_inventory
          WHERE room_type_id = $1
            AND stay_date >= CURRENT_DATE + 14
            AND stay_date < CURRENT_DATE + 17`,
        [seeds.rtHn01StdId],
      );
      expect(stdHeldAfterClosed.rows[0]?.sum_held).toBe('0');

      // Reopen night, then test Case 2: insufficient allotment on 2nd room type
      await client.query(
        `UPDATE room_inventory SET is_closed = FALSE
          WHERE room_type_id = $1 AND stay_date = CURRENT_DATE + 15`,
        [seeds.rtHn01DlxId],
      );

      const insuffErr = await expectPgError(
        client,
        () =>
          callCreateBookingHold(client, {
            customerId: seeds.custAnId,
            hotelId: seeds.htlHn01Id,
            items: [
              { room_type_id: seeds.rtHn01StdId, quantity: 1 },
              { room_type_id: seeds.rtHn01DlxId, quantity: 99 },
            ],
            checkInOffsetDays: 14,
            checkOutOffsetDays: 17,
            guestCount: 4,
          }),
        'P0002',
      );
      expect(insuffErr.message).toContain('INSUFFICIENT_ROOM_INVENTORY');

      const stdHeldAfterInsuff = await client.query<{ sum_held: string }>(
        `SELECT COALESCE(SUM(held_count), 0)::text AS sum_held
           FROM room_inventory
          WHERE room_type_id = $1
            AND stay_date >= CURRENT_DATE + 14
            AND stay_date < CURRENT_DATE + 17`,
        [seeds.rtHn01StdId],
      );
      expect(stdHeldAfterInsuff.rows[0]?.sum_held).toBe('0');
    });
  });

  it('T07: preserves nightly price and cancellation policy snapshots after catalog price/policy mutations', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const { bookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [
          { room_type_id: seeds.rtHn01StdId, quantity: 2 },
          { room_type_id: seeds.rtHn01DlxId, quantity: 1 },
        ],
        checkInOffsetDays: 14,
        checkOutOffsetDays: 17,
        guestCount: 6,
      });

      const beforeBooking = await client.query<{
        total_amount: string;
        free_cancel_hours_snapshot: number;
        penalty_percent_snapshot: string;
      }>(
        `SELECT total_amount::text, free_cancel_hours_snapshot, penalty_percent_snapshot::text
           FROM bookings WHERE id = $1`,
        [bookingId],
      );
      const snapBefore = beforeBooking.rows[0]!;

      const beforeBnr = await client.query<{ sum_rates: string }>(
        `SELECT SUM(quantity * nightly_price_snapshot)::text AS sum_rates
           FROM booking_night_rates WHERE booking_id = $1`,
        [bookingId],
      );
      expect(beforeBnr.rows[0]?.sum_rates).toBe(snapBefore.total_amount);

      // Mutate nightly prices and default cancellation policy after hold
      await client.query(
        `UPDATE room_inventory
            SET nightly_price = nightly_price * 2
          WHERE room_type_id = ANY($1::bigint[])
            AND stay_date >= CURRENT_DATE + 14
            AND stay_date < CURRENT_DATE + 17`,
        [[seeds.rtHn01StdId, seeds.rtHn01DlxId]],
      );
      await client.query(
        `UPDATE cancellation_policies
            SET penalty_percent = 99.00, free_cancel_hours = 0
          WHERE id = $1`,
        [seeds.polHn01Id],
      );

      const afterBooking = await client.query<{
        total_amount: string;
        free_cancel_hours_snapshot: number;
        penalty_percent_snapshot: string;
      }>(
        `SELECT total_amount::text, free_cancel_hours_snapshot, penalty_percent_snapshot::text
           FROM bookings WHERE id = $1`,
        [bookingId],
      );
      expect(afterBooking.rows[0]).toEqual(snapBefore);
    });
  });

  it('T08: valid payment records 1 CHARGE and moves held_count to booked_count for all room types and nights', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const { bookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [
          { room_type_id: seeds.rtHn01StdId, quantity: 2 },
          { room_type_id: seeds.rtHn01DlxId, quantity: 1 },
        ],
        checkInOffsetDays: 14,
        checkOutOffsetDays: 17,
        guestCount: 6,
      });

      // Before payment: held_count = 2 (STD) and 1 (DLX), booked_count = 0 across 3 nights
      const heldBefore = await client.query<{ room_type_id: string; held_count: number; booked_count: number }>(
        `SELECT room_type_id, held_count, booked_count
           FROM room_inventory
          WHERE room_type_id = ANY($1::bigint[])
            AND stay_date >= CURRENT_DATE + 14
            AND stay_date < CURRENT_DATE + 17
          ORDER BY room_type_id, stay_date`,
        [[seeds.rtHn01StdId, seeds.rtHn01DlxId]],
      );
      expect(heldBefore.rows).toHaveLength(6);
      for (const row of heldBefore.rows) {
        const expectedQty = row.room_type_id === seeds.rtHn01StdId ? 2 : 1;
        expect(row.held_count).toBe(expectedQty);
        expect(row.booked_count).toBe(0);
      }

      const paymentId = await callConfirmPayment(client, bookingId, 'MOCK_CARD', 'idem-t08-unique');
      expect(Number(paymentId)).toBeGreaterThan(0);

      const bookingRow = await client.query<{ status: string; hold_expires_at: Date | null; total_amount: string }>(
        'SELECT status, hold_expires_at, total_amount::text FROM bookings WHERE id = $1',
        [bookingId],
      );
      expect(bookingRow.rows[0]?.status).toBe('CONFIRMED');
      expect(bookingRow.rows[0]?.hold_expires_at).toBeNull();

      const payRows = await client.query<{ id: string; payment_type: string; status: string; amount: string }>(
        'SELECT id, payment_type, status, amount::text FROM payments WHERE booking_id = $1',
        [bookingId],
      );
      expect(payRows.rows).toHaveLength(1);
      expect(payRows.rows[0]?.id).toBe(paymentId);
      expect(payRows.rows[0]?.payment_type).toBe('CHARGE');
      expect(payRows.rows[0]?.status).toBe('SUCCESS');
      expect(payRows.rows[0]?.amount).toBe(bookingRow.rows[0]?.total_amount);

      const invAfter = await client.query<{ room_type_id: string; held_count: number; booked_count: number }>(
        `SELECT room_type_id, held_count, booked_count
           FROM room_inventory
          WHERE room_type_id = ANY($1::bigint[])
            AND stay_date >= CURRENT_DATE + 14
            AND stay_date < CURRENT_DATE + 17
          ORDER BY room_type_id, stay_date`,
        [[seeds.rtHn01StdId, seeds.rtHn01DlxId]],
      );
      for (const row of invAfter.rows) {
        const expectedQty = row.room_type_id === seeds.rtHn01StdId ? 2 : 1;
        expect(row.held_count).toBe(0);
        expect(row.booked_count).toBe(expectedQty);
      }
    });
  });

  it('T09: retrying payment with identical idempotency_key returns same payment_id without duplicate charge', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const { bookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 2 }],
        checkInOffsetDays: 14,
        checkOutOffsetDays: 16,
        guestCount: 4,
      });

      const payId1 = await callConfirmPayment(client, bookingId, 'MOCK_CARD', 'idem-t09-retry');
      const payId2 = await callConfirmPayment(client, bookingId, 'MOCK_CARD', 'idem-t09-retry');
      expect(payId2).toBe(payId1);

      const cntRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM payments WHERE booking_id = $1 AND status = 'SUCCESS'`,
        [bookingId],
      );
      expect(cntRes.rows[0]?.cnt).toBe(1);

      const bookedRes = await client.query<{ booked_count: number }>(
        `SELECT booked_count FROM room_inventory WHERE room_type_id = $1 AND stay_date = CURRENT_DATE + 14`,
        [seeds.rtHn01StdId],
      );
      expect(bookedRes.rows[0]?.booked_count).toBe(2);
    });
  });

  it('BR08/BR09: enforces 15 minutes and returns one payment for concurrent retries', async () => {
    const booking = await withRollbackTx(env.appRwPool, async (client) => {
      const input = {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 26,
        checkOutOffsetDays: 28,
        guestCount: 2,
      };
      await expectPgError(client, () => callCreateBookingHold(client, { ...input, holdMinutes: 120 }), 'P0001');
      return input;
    });
    const writer = await env.appRwPool.connect();
    const retry = await env.appRwPool.connect();
    try {
      const { bookingId } = await callCreateBookingHold(writer, booking);
      const key = 'idem-concurrent-regression';
      const [first, second] = await Promise.all([
        callConfirmPayment(writer, bookingId, 'MOCK_CARD', key),
        callConfirmPayment(retry, bookingId, 'MOCK_CARD', key),
      ]);
      expect(second).toBe(first);
      const error = await expectPoolPgError(
        env.appRwPool,
        () => callConfirmPayment(writer, bookingId, 'MOCK_WALLET', key),
        'P0001',
      );
      expect(error.message).toBe('IDEMPOTENCY_KEY_CONFLICT');
    } finally {
      writer.release();
      retry.release();
    }
  });

  it('BR07/BR10: protects snapshots and rejects cancellation after check-in time', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const { bookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 20,
        checkOutOffsetDays: 22,
        guestCount: 2,
      });
      await expectPgError(client, () => client.query(
        'UPDATE booking_night_rates SET nightly_price_snapshot = 1 WHERE booking_id = $1', [bookingId],
      ), '42501');
      await expectPgError(client, () => client.query(
        'UPDATE bookings SET check_in_date = check_in_date + 1, penalty_percent_snapshot = 99 WHERE id = $1', [bookingId],
      ), 'P0003');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO bookings (booking_code, customer_id, hotel_id, policy_id, check_in_date, check_out_date,
           guest_count, status, free_cancel_hours_snapshot, penalty_percent_snapshot, total_amount)
         SELECT 'BK-PAST-CUTOFF', customer_id, hotel_id, policy_id, CURRENT_DATE - 3, CURRENT_DATE - 1,
           guest_count, 'CONFIRMED', free_cancel_hours_snapshot, penalty_percent_snapshot, total_amount
         FROM bookings WHERE id = $1 RETURNING id`, [bookingId],
      );
      const error = await expectPgError(
        client, () => callCancelBooking(client, rows[0]!.id, seeds.custAnId, 'Past cutoff', 'idem-past-cutoff'), 'P0001',
      );
      expect(error.message).toBe('BOOKING_CANNOT_BE_CANCELLED');
    });
  });

  it('T10: rejects payment on expired hold (hold_expires_at < NOW()) with no payment row created', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const { bookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 22,
        checkOutOffsetDays: 24,
        guestCount: 2,
      });

      await client.query(
        `UPDATE bookings SET hold_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`,
        [bookingId],
      );

      const expErr = await expectPgError(
        client,
        () => callConfirmPayment(client, bookingId, 'MOCK_CARD', 'idem-t10-expired'),
        'P0001',
      );
      expect(expErr.message).toContain('BOOKING_HOLD_EXPIRED');

      const payCnt = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM payments WHERE booking_id = $1',
        [bookingId],
      );
      expect(payCnt.rows[0]?.cnt).toBe(0);

      const statusRes = await client.query<{ status: string }>(
        'SELECT status FROM bookings WHERE id = $1',
        [bookingId],
      );
      expect(statusRes.rows[0]?.status).toBe('HOLD');
    });
  });

  it('T11: running sp_release_expired_holds twice releases expired holds exactly once', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const { bookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 22,
        checkOutOffsetDays: 24,
        guestCount: 2,
      });

      await client.query(
        `UPDATE bookings SET hold_expires_at = NOW() - INTERVAL '2 minutes' WHERE id = $1`,
        [bookingId],
      );

      const releasedFirst = await callReleaseExpiredHolds(client);
      // Includes our expired booking plus seeded BK-DEMO-EXP06
      expect(releasedFirst).toBeGreaterThanOrEqual(2);

      const statusAfter = await client.query<{ status: string }>(
        'SELECT status FROM bookings WHERE id = $1',
        [bookingId],
      );
      expect(statusAfter.rows[0]?.status).toBe('CANCELLED');

      const heldAfter = await client.query<{ sum_held: string }>(
        `SELECT SUM(held_count)::text AS sum_held
           FROM room_inventory
          WHERE room_type_id = $1 AND stay_date IN (CURRENT_DATE + 22, CURRENT_DATE + 23)`,
        [seeds.rtHn01StdId],
      );
      expect(heldAfter.rows[0]?.sum_held).toBe('0');

      const auditActor = await client.query<{ actor_id: string | null }>(
        `SELECT actor_id FROM audit_logs
          WHERE entity_type = 'bookings' AND entity_id = $1 AND new_data->>'status' = 'CANCELLED'
          ORDER BY id DESC LIMIT 1`,
        [bookingId],
      );
      expect(auditActor.rows[0]?.actor_id).toBeNull();

      const releasedSecond = await callReleaseExpiredHolds(client);
      expect(releasedSecond).toBe(0);
    });
  });

  it('T12: cancels confirmed bookings on-time (100% refund) and late (penalty applied) while restoring inventory', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      // Case A: Free cancellation (check-in +10 days > 48h window)
      const { bookingId: freeBookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custBinhId,
        hotelId: seeds.htlHn01Id,
        items: [
          { room_type_id: seeds.rtHn01StdId, quantity: 1 },
          { room_type_id: seeds.rtHn01DlxId, quantity: 1 },
        ],
        checkInOffsetDays: 10,
        checkOutOffsetDays: 12,
        guestCount: 3,
      });
      await callConfirmPayment(client, freeBookingId, 'MOCK_CARD', 'idem-t12-free-pay');

      const freeTotalRes = await client.query<{ total_amount: string }>(
        'SELECT total_amount::text FROM bookings WHERE id = $1',
        [freeBookingId],
      );
      const freeTotal = Number(freeTotalRes.rows[0]!.total_amount);

      const freeRefund = Number(
        await callCancelBooking(client, freeBookingId, seeds.custBinhId, 'On-time cancel', 'idem-t12-free-ref'),
      );
      expect(freeRefund).toBe(freeTotal);

      const freeInv = await client.query<{ sum_booked: string }>(
        `SELECT SUM(booked_count)::text AS sum_booked
           FROM room_inventory
          WHERE room_type_id = ANY($1::bigint[])
            AND stay_date IN (CURRENT_DATE + 10, CURRENT_DATE + 11)`,
        [[seeds.rtHn01StdId, seeds.rtHn01DlxId]],
      );
      expect(freeInv.rows[0]?.sum_booked).toBe('0');

      const freeStatus = await client.query<{ status: string }>('SELECT status FROM bookings WHERE id = $1', [freeBookingId]);
      expect(freeStatus.rows[0]?.status).toBe('CANCELLED');

      // Case B: Late cancellation (check-in +1 day is within 48h window -> 25% penalty, 75% refund)
      const { bookingId: lateBookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custBinhId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 1,
        checkOutOffsetDays: 3,
        guestCount: 2,
      });
      await callConfirmPayment(client, lateBookingId, 'MOCK_CARD', 'idem-t12-late-pay');

      const lateTotalRes = await client.query<{ total_amount: string }>(
        'SELECT total_amount::text FROM bookings WHERE id = $1',
        [lateBookingId],
      );
      const lateTotal = Number(lateTotalRes.rows[0]!.total_amount);
      const expectedPenalty = Math.round((lateTotal * 25) / 100);
      const expectedRefund = lateTotal - expectedPenalty;

      const lateRefund = Number(
        await callCancelBooking(client, lateBookingId, seeds.custBinhId, 'Late cancel', 'idem-t12-late-ref'),
      );
      expect(lateRefund).toBe(expectedRefund);

      const refundRow = await client.query<{ amount: string; payment_type: string; status: string }>(
        `SELECT amount::text, payment_type, status
           FROM payments WHERE booking_id = $1 AND payment_type = 'REFUND'`,
        [lateBookingId],
      );
      expect(refundRow.rows).toHaveLength(1);
      expect(Number(refundRow.rows[0]?.amount)).toBe(expectedRefund);
      expect(refundRow.rows[0]?.status).toBe('SUCCESS');

      const lateInv = await client.query<{ sum_booked: string }>(
        `SELECT SUM(booked_count)::text AS sum_booked
           FROM room_inventory
          WHERE room_type_id = $1
            AND stay_date IN (CURRENT_DATE + 1, CURRENT_DATE + 2)`,
        [seeds.rtHn01StdId],
      );
      expect(lateInv.rows[0]?.sum_booked).toBe('0');
    });
  });

  it('T13: EXCLUDE USING GiST blocks overlapping stay_period (23P01) and duplicate room check-in', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      // Booking 1 occupies room STD-01 for [14, 17), then checks out so room status returns to AVAILABLE
      const { bookingId: b1Id } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 14,
        checkOutOffsetDays: 17,
        guestCount: 2,
      });
      await callConfirmPayment(client, b1Id, 'MOCK_CARD', 'idem-t13-b1');
      await callCheckIn(client, b1Id, [seeds.roomStd01Id], seeds.partnerHnId);
      await callCheckOut(client, b1Id, seeds.partnerHnId);

      // Booking 2 overlaps [15, 18) on the same physical room STD-01 -> blocked by excl_booking_items_room_overlap (23P01)
      const { bookingId: b2Id } = await callCreateBookingHold(client, {
        customerId: seeds.custBinhId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 15,
        checkOutOffsetDays: 18,
        guestCount: 2,
      });
      await callConfirmPayment(client, b2Id, 'MOCK_CARD', 'idem-t13-b2');

      await expectPgError(
        client,
        () => callCheckIn(client, b2Id, [seeds.roomStd01Id], seeds.partnerHnId),
        '23P01',
      );

      // Assigning duplicate room IDs in a single 2-room booking check-in is also rejected
      const { bookingId: b3Id } = await callCreateBookingHold(client, {
        customerId: seeds.custChiId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 2 }],
        checkInOffsetDays: 20,
        checkOutOffsetDays: 22,
        guestCount: 3,
      });
      await callConfirmPayment(client, b3Id, 'MOCK_CARD', 'idem-t13-b3');

      const dupErr = await expectPgError(
        client,
        () => callCheckIn(client, b3Id, [seeds.roomStd02Id, seeds.roomStd02Id], seeds.partnerHnId),
        'P0001',
      );
      expect(dupErr.message).toContain('INVALID_OR_DUPLICATE_ROOM_IDS');
    });
  });

  it('T14: allows assigning the same physical room on adjacent non-overlapping stay_period [17, 19) after [14, 17)', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const { bookingId: b1Id } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 14,
        checkOutOffsetDays: 17,
        guestCount: 2,
      });
      await callConfirmPayment(client, b1Id, 'MOCK_CARD', 'idem-t14-b1');
      await callCheckIn(client, b1Id, [seeds.roomStd01Id], seeds.partnerHnId);
      await callCheckOut(client, b1Id, seeds.partnerHnId);

      const { bookingId: b2Id } = await callCreateBookingHold(client, {
        customerId: seeds.custBinhId,
        hotelId: seeds.htlHn01Id,
        items: [{ room_type_id: seeds.rtHn01StdId, quantity: 1 }],
        checkInOffsetDays: 17,
        checkOutOffsetDays: 19,
        guestCount: 2,
      });
      await callConfirmPayment(client, b2Id, 'MOCK_CARD', 'idem-t14-b2');
      await callCheckIn(client, b2Id, [seeds.roomStd01Id], seeds.partnerHnId);

      const statusRes = await client.query<{ status: string }>(
        'SELECT status FROM bookings WHERE id = $1',
        [b2Id],
      );
      expect(statusRes.rows[0]?.status).toBe('CHECKED_IN');
    });
  });

  it('T15: trg_validate_review_before rejects non-COMPLETED booking, wrong customer, and wrong hotel', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      // Non-COMPLETED booking (BK-DEMO-CNF04 is CONFIRMED, owned by dung.pham)
      const cnfOwnerRes = await client.query<{ customer_id: string; hotel_id: string }>(
        'SELECT customer_id, hotel_id FROM bookings WHERE id = $1',
        [seeds.demoCnfBookingId],
      );
      const cnf = cnfOwnerRes.rows[0]!;

      const notCompletedErr = await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO reviews (booking_id, customer_id, hotel_id, rating, comment)
             VALUES ($1, $2, $3, 5, 'Too early')`,
            [seeds.demoCnfBookingId, cnf.customer_id, cnf.hotel_id],
          ),
        'P0001',
      );
      expect(notCompletedErr.message).toContain('REVIEW_REQUIRES_COMPLETED_BOOKING');

      // COMPLETED booking (BK-DEMO-CMP02 owned by binh.tran at HTL-DN-01) with wrong customer
      const wrongCustomerErr = await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO reviews (booking_id, customer_id, hotel_id, rating, comment)
             VALUES ($1, $2, $3, 5, 'Wrong customer')`,
            [seeds.demoCmpNoRevBookingId, seeds.custAnId, seeds.htlDn01Id],
          ),
        'P0001',
      );
      expect(wrongCustomerErr.message).toContain('REVIEW_CUSTOMER_MISMATCH');

      // COMPLETED booking with wrong hotel
      const wrongHotelErr = await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO reviews (booking_id, customer_id, hotel_id, rating, comment)
             VALUES ($1, $2, $3, 5, 'Wrong hotel')`,
            [seeds.demoCmpNoRevBookingId, seeds.custBinhId, seeds.htlHn01Id],
          ),
        'P0001',
      );
      expect(wrongHotelErr.message).toContain('REVIEW_HOTEL_MISMATCH');
    });
  });

  it('T16: accepts first review on COMPLETED booking and blocks duplicate review with 23505', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO reviews (booking_id, customer_id, hotel_id, rating, comment)
         VALUES ($1, $2, $3, 5, 'Dịch vụ tuyệt vời')
         RETURNING id`,
        [seeds.demoCmpNoRevBookingId, seeds.custBinhId, seeds.htlDn01Id],
      );
      expect(Number(ins.rows[0]?.id)).toBeGreaterThan(0);

      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO reviews (booking_id, customer_id, hotel_id, rating, comment)
             VALUES ($1, $2, $3, 4, 'Second review')`,
            [seeds.demoCmpNoRevBookingId, seeds.custBinhId, seeds.htlDn01Id],
          ),
        '23505',
      );
    });
  });

  it('T17: audit triggers log old_data, new_data JSONB and actor_id on booking transitions and hotel approval', async () => {
    await withRollbackTx(env.appRwPool, async (client) => {
      const { bookingId } = await callCreateBookingHold(client, {
        customerId: seeds.custAnId,
        hotelId: seeds.htlHn01Id,
        items: [
          { room_type_id: seeds.rtHn01StdId, quantity: 2 },
          { room_type_id: seeds.rtHn01DlxId, quantity: 1 },
        ],
        checkInOffsetDays: 14,
        checkOutOffsetDays: 17,
        guestCount: 6,
      });
      await callConfirmPayment(client, bookingId, 'MOCK_CARD', 'idem-t17-pay');
      await callCheckIn(client, bookingId, [seeds.roomStd01Id, seeds.roomStd02Id, seeds.roomDlx03Id], seeds.partnerHnId);
      await callCheckOut(client, bookingId, seeds.partnerHnId);

      const bookingAudits = await client.query<{
        actor_id: string | null;
        action: string;
        old_data: { status?: string } | null;
        new_data: { status?: string } | null;
      }>(
        `SELECT actor_id, action, old_data, new_data
           FROM audit_logs
          WHERE entity_type = 'bookings' AND entity_id = $1
          ORDER BY id ASC`,
        [bookingId],
      );

      expect(bookingAudits.rows.length).toBeGreaterThanOrEqual(4);
      expect(bookingAudits.rows[0]?.action).toBe('INSERT');
      expect(bookingAudits.rows[0]?.old_data).toBeNull();
      expect(bookingAudits.rows[0]?.new_data?.status).toBe('HOLD');
      expect(bookingAudits.rows[0]?.actor_id).toBe(seeds.custAnId);

      const statuses = bookingAudits.rows.map((r) => ({
        oldStatus: r.old_data?.status ?? null,
        newStatus: r.new_data?.status ?? null,
        actorId: r.actor_id,
      }));
      expect(statuses).toContainEqual({ oldStatus: 'HOLD', newStatus: 'CONFIRMED', actorId: seeds.custAnId });
      expect(statuses).toContainEqual({ oldStatus: 'CONFIRMED', newStatus: 'CHECKED_IN', actorId: seeds.partnerHnId });
      expect(statuses).toContainEqual({ oldStatus: 'CHECKED_IN', newStatus: 'COMPLETED', actorId: seeds.partnerHnId });

      // Hotel approval audit log with ADMIN actor_id
      await client.query(`SELECT set_config('app.current_actor_id', $1, TRUE)`, [seeds.adminId]);
      await client.query(`UPDATE hotels SET approval_status = 'APPROVED' WHERE id = $1`, [seeds.htlPq01Id]);

      const hotelAudit = await client.query<{
        actor_id: string | null;
        action: string;
        old_data: { approval_status?: string } | null;
        new_data: { approval_status?: string } | null;
      }>(
        `SELECT actor_id, action, old_data, new_data
           FROM audit_logs
          WHERE entity_type = 'hotels' AND entity_id = $1
          ORDER BY id DESC LIMIT 1`,
        [seeds.htlPq01Id],
      );
      expect(hotelAudit.rows[0]?.action).toBe('UPDATE');
      expect(hotelAudit.rows[0]?.actor_id).toBe(seeds.adminId);
      expect(hotelAudit.rows[0]?.old_data?.approval_status).toBe('PENDING');
      expect(hotelAudit.rows[0]?.new_data?.approval_status).toBe('APPROVED');
    });
  });

  it('T18: enforces role privileges for reporting_ro (views only) and app_rw (no DELETE on protected tables)', async () => {
    // reporting_ro can query the 3 views
    const publicListingRes = await env.reportingRoPool.query('SELECT * FROM v_public_hotel_listings LIMIT 1');
    expect(publicListingRes.rows).toHaveLength(1);
    const colNames = publicListingRes.fields.map((f) => f.name);
    expect(colNames).not.toContain('partner_id');
    expect(colNames).not.toContain('tax_code');
    expect(colNames).not.toContain('contact_phone');

    const occRes = await env.reportingRoPool.query('SELECT * FROM v_hotel_daily_occupancy LIMIT 1');
    expect(occRes.rows).toHaveLength(1);

    const paySummaryRes = await env.reportingRoPool.query('SELECT * FROM v_hotel_payment_summary LIMIT 1');
    expect(paySummaryRes.rows).toHaveLength(1);

    // reporting_ro is denied on base tables users and partner_profiles (42501)
    await expectPoolPgError(env.reportingRoPool, () => env.reportingRoPool.query('SELECT * FROM users LIMIT 1'), '42501');
    await expectPoolPgError(
      env.reportingRoPool,
      () => env.reportingRoPool.query('SELECT * FROM partner_profiles LIMIT 1'),
      '42501',
    );

    // app_rw is denied DELETE on payments, audit_logs, and bookings (42501)
    await expectPoolPgError(
      env.appRwPool,
      () => env.appRwPool.query('DELETE FROM payments WHERE booking_id = $1', [seeds.demoRefBookingId]),
      '42501',
    );
    await expectPoolPgError(
      env.appRwPool,
      () => env.appRwPool.query('DELETE FROM audit_logs WHERE id = (SELECT id FROM audit_logs LIMIT 1)'),
      '42501',
    );
    await expectPoolPgError(
      env.appRwPool,
      () => env.appRwPool.query('DELETE FROM bookings WHERE id = $1', [seeds.demoRefBookingId]),
      '42501',
    );
  });
});
