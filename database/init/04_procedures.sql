-- =============================================================================
-- 04_procedures.sql
-- Stored Procedures giao dịch nguyên tử (3 SP chính + 3 SP vận hành):
--   1. sp_create_booking_hold (đa phòng/loại phòng JSONB + nạp chồng 1 loại phòng)
--   2. sp_confirm_booking_payment (idempotency_key + held_count -> booked_count)
--   3. sp_cancel_booking (hủy toàn bộ đơn trước check-in, hoàn tiền theo snapshot)
--   4. sp_release_expired_holds (giải phóng đơn HOLD quá hạn)
--   5. sp_check_in_booking & sp_check_out_booking (gán/trả phòng vật lý đồng thời)
-- =============================================================================

CREATE SEQUENCE IF NOT EXISTS seq_booking_code START 1000;

-- -----------------------------------------------------------------------------
-- 1. sp_create_booking_hold
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_create_booking_hold(
    IN  p_customer_id  BIGINT,
    IN  p_hotel_id     BIGINT,
    IN  p_items        JSONB,
    IN  p_check_in     DATE,
    IN  p_check_out    DATE,
    IN  p_guest_count  SMALLINT,
    IN  p_hold_minutes INT,
    OUT p_booking_id   BIGINT,
    OUT p_booking_code VARCHAR
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_hold_mins      INT := COALESCE(p_hold_minutes, 15);
    v_nights         INT;
    v_hotel_ok       BOOLEAN;
    v_policy_id      BIGINT;
    v_free_hours     INT;
    v_penalty_pct    NUMERIC(5, 2);
    v_total          NUMERIC(18, 0) := 0;
    v_total_capacity INT := 0;
    v_item           RECORD;
    v_night_row      RECORD;
    v_locked_nights  INT;
    v_item_room_sum  NUMERIC(18, 0);
    v_line_no        INT := 0;
    v_i              INT;
BEGIN
    PERFORM set_config('app.current_actor_id', COALESCE(p_customer_id::TEXT, ''), TRUE);

    IF p_check_in IS NULL OR p_check_out IS NULL OR p_check_out <= p_check_in THEN
        RAISE EXCEPTION 'CHECK_OUT_MUST_BE_AFTER_CHECK_IN' USING ERRCODE = 'P0001';
    END IF;
    IF p_check_in < (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE THEN
        RAISE EXCEPTION 'CHECK_IN_DATE_IN_PAST' USING ERRCODE = 'P0001';
    END IF;
    IF p_guest_count IS NULL OR p_guest_count <= 0 THEN
        RAISE EXCEPTION 'INVALID_GUEST_COUNT' USING ERRCODE = 'P0001';
    END IF;
    IF v_hold_mins <= 0 THEN
        RAISE EXCEPTION 'INVALID_HOLD_MINUTES' USING ERRCODE = 'P0001';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'INVALID_BOOKING_ITEMS' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_customer_id AND is_active = TRUE) THEN
        RAISE EXCEPTION 'CUSTOMER_NOT_ACTIVE' USING ERRCODE = 'P0001';
    END IF;

    SELECT (h.approval_status = 'APPROVED' AND h.is_active)
      INTO v_hotel_ok
      FROM hotels h
     WHERE h.id = p_hotel_id;

    IF NOT FOUND OR NOT v_hotel_ok THEN
        RAISE EXCEPTION 'HOTEL_NOT_AVAILABLE' USING ERRCODE = 'P0001';
    END IF;

    SELECT cp.id, cp.free_cancel_hours, cp.penalty_percent
      INTO v_policy_id, v_free_hours, v_penalty_pct
      FROM cancellation_policies cp
     WHERE cp.hotel_id = p_hotel_id
     ORDER BY cp.is_default DESC, cp.id ASC
     LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'CANCELLATION_POLICY_MISSING' USING ERRCODE = 'P0001';
    END IF;

    v_nights := (p_check_out - p_check_in);

    -- Khóa room_inventory theo thứ tự (room_type_id ASC, stay_date ASC) chống deadlock
    FOR v_item IN
        SELECT (elem->>'room_type_id')::BIGINT AS room_type_id,
               SUM((elem->>'quantity')::INT)  AS quantity,
               MIN((elem->>'quantity')::INT)  AS min_qty
          FROM jsonb_array_elements(p_items) AS elem
         GROUP BY (elem->>'room_type_id')::BIGINT
         ORDER BY (elem->>'room_type_id')::BIGINT ASC
    LOOP
        IF v_item.room_type_id IS NULL OR v_item.min_qty IS NULL OR v_item.min_qty <= 0 THEN
            RAISE EXCEPTION 'INVALID_ITEM_QUANTITY' USING ERRCODE = 'P0001';
        END IF;

        PERFORM 1
          FROM room_types rt
         WHERE rt.id = v_item.room_type_id
           AND rt.hotel_id = p_hotel_id
           AND rt.is_active = TRUE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'ROOM_TYPE_NOT_IN_HOTEL' USING ERRCODE = 'P0001';
        END IF;

        SELECT v_total_capacity + ((rt.max_adults + rt.max_children) * v_item.quantity)
          INTO v_total_capacity
          FROM room_types rt
         WHERE rt.id = v_item.room_type_id;

        v_locked_nights := 0;
        FOR v_night_row IN
            SELECT ri.stay_date, ri.total_allotment, ri.booked_count, ri.held_count, ri.nightly_price, ri.is_closed
              FROM room_inventory ri
             WHERE ri.room_type_id = v_item.room_type_id
               AND ri.stay_date >= p_check_in
               AND ri.stay_date < p_check_out
             ORDER BY ri.stay_date ASC
             FOR UPDATE
        LOOP
            IF v_night_row.is_closed THEN
                RAISE EXCEPTION 'ROOM_INVENTORY_CLOSED'
                    USING ERRCODE = 'P0002',
                          DETAIL = format('Loại phòng %s đã đóng bán ngày %s.', v_item.room_type_id, v_night_row.stay_date);
            END IF;
            IF (v_night_row.booked_count + v_night_row.held_count + v_item.quantity) > v_night_row.total_allotment THEN
                RAISE EXCEPTION 'INSUFFICIENT_ROOM_INVENTORY'
                    USING ERRCODE = 'P0002',
                          DETAIL = format('Loại phòng %s không đủ %s phòng trống ngày %s.', v_item.room_type_id, v_item.quantity, v_night_row.stay_date);
            END IF;
            v_locked_nights := v_locked_nights + 1;
            v_total := v_total + (v_night_row.nightly_price * v_item.quantity);
        END LOOP;

        IF v_locked_nights <> v_nights THEN
            RAISE EXCEPTION 'MISSING_INVENTORY_CALENDAR'
                USING ERRCODE = 'P0002',
                      DETAIL = format('Loại phòng %s chưa mở đủ lịch quỹ phòng cho %s đêm.', v_item.room_type_id, v_nights);
        END IF;
    END LOOP;

    IF v_total_capacity < p_guest_count THEN
        RAISE EXCEPTION 'EXCEEDS_MAX_OCCUPANCY' USING ERRCODE = 'P0001';
    END IF;

    p_booking_code := 'BK-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(nextval('seq_booking_code')::TEXT, 6, '0');

    INSERT INTO bookings (
        booking_code, customer_id, hotel_id, policy_id,
        check_in_date, check_out_date, guest_count, status,
        free_cancel_hours_snapshot, penalty_percent_snapshot,
        total_amount, hold_expires_at
    )
    VALUES (
        p_booking_code, p_customer_id, p_hotel_id, v_policy_id,
        p_check_in, p_check_out, p_guest_count, 'HOLD',
        v_free_hours, v_penalty_pct,
        v_total, NOW() + make_interval(mins => v_hold_mins)
    )
    RETURNING id INTO p_booking_id;

    -- Tăng held_count, lưu snapshot giá đêm và tách booking_items mỗi phòng 1 dòng
    FOR v_item IN
        SELECT (elem->>'room_type_id')::BIGINT AS room_type_id,
               SUM((elem->>'quantity')::INT)  AS quantity
          FROM jsonb_array_elements(p_items) AS elem
         GROUP BY (elem->>'room_type_id')::BIGINT
         ORDER BY (elem->>'room_type_id')::BIGINT ASC
    LOOP
        UPDATE room_inventory
           SET held_count = held_count + v_item.quantity,
               updated_at = NOW()
         WHERE room_type_id = v_item.room_type_id
           AND stay_date >= p_check_in
           AND stay_date < p_check_out;

        INSERT INTO booking_night_rates (booking_id, room_type_id, stay_date, quantity, nightly_price_snapshot)
        SELECT p_booking_id, ri.room_type_id, ri.stay_date, v_item.quantity, ri.nightly_price
          FROM room_inventory ri
         WHERE ri.room_type_id = v_item.room_type_id
           AND ri.stay_date >= p_check_in
           AND ri.stay_date < p_check_out
         ORDER BY ri.stay_date ASC;

        SELECT COALESCE(SUM(ri.nightly_price), 0)::NUMERIC(18, 0)
          INTO v_item_room_sum
          FROM room_inventory ri
         WHERE ri.room_type_id = v_item.room_type_id
           AND ri.stay_date >= p_check_in
           AND ri.stay_date < p_check_out;

        FOR v_i IN 1..v_item.quantity LOOP
            v_line_no := v_line_no + 1;
            INSERT INTO booking_items (
                booking_id, line_no, hotel_id, room_type_id, assigned_room_id,
                quantity, nights, unit_price_avg, line_total, stay_period, is_active_stay
            )
            VALUES (
                p_booking_id, v_line_no, p_hotel_id, v_item.room_type_id, NULL,
                1, v_nights, ROUND(v_item_room_sum / v_nights, 0), v_item_room_sum,
                daterange(p_check_in, p_check_out, '[)'), FALSE
            );
        END LOOP;
    END LOOP;
END;
$$;

CREATE OR REPLACE PROCEDURE sp_create_booking_hold(
    IN  p_customer_id  BIGINT,
    IN  p_hotel_id     BIGINT,
    IN  p_room_type_id BIGINT,
    IN  p_check_in     DATE,
    IN  p_check_out    DATE,
    IN  p_qty          INT,
    IN  p_guest_count  SMALLINT,
    IN  p_hold_minutes INT,
    OUT p_booking_id   BIGINT,
    OUT p_booking_code VARCHAR
)
LANGUAGE plpgsql
AS $$
BEGIN
    CALL sp_create_booking_hold(
        p_customer_id,
        p_hotel_id,
        jsonb_build_array(jsonb_build_object('room_type_id', p_room_type_id, 'quantity', p_qty)),
        p_check_in,
        p_check_out,
        p_guest_count,
        p_hold_minutes,
        p_booking_id,
        p_booking_code
    );
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. sp_confirm_booking_payment
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_confirm_booking_payment(
    IN  p_booking_id      BIGINT,
    IN  p_method          VARCHAR,
    IN  p_idempotency_key VARCHAR,
    OUT p_payment_id      BIGINT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_existing_pay RECORD;
    v_booking      RECORD;
    v_bnr          RECORD;
BEGIN
    IF p_idempotency_key IS NULL OR BTRIM(p_idempotency_key) = '' THEN
        RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED' USING ERRCODE = 'P0001';
    END IF;

    SELECT id, booking_id, payment_type, status
      INTO v_existing_pay
      FROM payments
     WHERE idempotency_key = p_idempotency_key
     FOR UPDATE;

    IF FOUND THEN
        IF v_existing_pay.booking_id <> p_booking_id OR v_existing_pay.payment_type <> 'CHARGE' THEN
            RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT' USING ERRCODE = 'P0001';
        END IF;
        IF v_existing_pay.status = 'SUCCESS' THEN
            p_payment_id := v_existing_pay.id;
            RETURN;
        ELSIF v_existing_pay.status = 'FAILED' THEN
            RAISE EXCEPTION 'IDEMPOTENCY_KEY_ALREADY_FAILED' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    SELECT id, customer_id, status, total_amount, hold_expires_at
      INTO v_booking
      FROM bookings
     WHERE id = p_booking_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    PERFORM set_config('app.current_actor_id', v_booking.customer_id::TEXT, TRUE);

    IF v_booking.status NOT IN ('HOLD', 'PENDING_PAYMENT') THEN
        RAISE EXCEPTION 'BOOKING_NOT_PAYABLE_IN_CURRENT_STATUS' USING ERRCODE = 'P0001';
    END IF;

    IF v_booking.hold_expires_at IS NOT NULL AND v_booking.hold_expires_at < NOW() THEN
        RAISE EXCEPTION 'BOOKING_HOLD_EXPIRED' USING ERRCODE = 'P0001';
    END IF;

    FOR v_bnr IN
        SELECT bnr.room_type_id, bnr.stay_date, bnr.quantity
          FROM booking_night_rates bnr
         WHERE bnr.booking_id = p_booking_id
         ORDER BY bnr.room_type_id ASC, bnr.stay_date ASC
    LOOP
        PERFORM 1
          FROM room_inventory ri
         WHERE ri.room_type_id = v_bnr.room_type_id
           AND ri.stay_date = v_bnr.stay_date
         FOR UPDATE;

        UPDATE room_inventory
           SET held_count   = held_count - v_bnr.quantity,
               booked_count = booked_count + v_bnr.quantity,
               updated_at   = NOW()
         WHERE room_type_id = v_bnr.room_type_id
           AND stay_date = v_bnr.stay_date;
    END LOOP;

    IF v_existing_pay.id IS NOT NULL AND v_existing_pay.status = 'PENDING' THEN
        UPDATE payments
           SET method  = p_method,
               amount  = v_booking.total_amount,
               status  = 'SUCCESS',
               paid_at = NOW()
         WHERE id = v_existing_pay.id
         RETURNING id INTO p_payment_id;
    ELSE
        INSERT INTO payments (booking_id, payment_type, method, amount, status, idempotency_key, paid_at)
        VALUES (p_booking_id, 'CHARGE', p_method, v_booking.total_amount, 'SUCCESS', p_idempotency_key, NOW())
        RETURNING id INTO p_payment_id;
    END IF;

    UPDATE bookings
       SET status = 'CONFIRMED',
           hold_expires_at = NULL
     WHERE id = p_booking_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. sp_cancel_booking: Hủy toàn bộ đơn trước check-in (BR10) & hoàn tiền nếu có
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_cancel_booking(
    IN  p_booking_id      BIGINT,
    IN  p_actor_id        BIGINT,
    IN  p_reason          TEXT,
    IN  p_idempotency_key VARCHAR,
    OUT p_refund_amount   NUMERIC
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_booking    RECORD;
    v_bnr        RECORD;
    v_refund_key VARCHAR(100);
BEGIN
    PERFORM set_config('app.current_actor_id', COALESCE(p_actor_id::TEXT, ''), TRUE);

    SELECT *
      INTO v_booking
      FROM bookings
     WHERE id = p_booking_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_booking.status NOT IN ('HOLD', 'PENDING_PAYMENT', 'CONFIRMED') THEN
        RAISE EXCEPTION 'BOOKING_CANNOT_BE_CANCELLED'
            USING ERRCODE = 'P0001',
                  DETAIL = format('Chỉ hủy được đơn trước check-in (trạng thái hiện tại: %s).', v_booking.status);
    END IF;

    FOR v_bnr IN
        SELECT bnr.room_type_id, bnr.stay_date, bnr.quantity
          FROM booking_night_rates bnr
         WHERE bnr.booking_id = p_booking_id
         ORDER BY bnr.room_type_id ASC, bnr.stay_date ASC
    LOOP
        PERFORM 1
          FROM room_inventory
         WHERE room_type_id = v_bnr.room_type_id
           AND stay_date = v_bnr.stay_date
         FOR UPDATE;

        IF v_booking.status IN ('HOLD', 'PENDING_PAYMENT') THEN
            UPDATE room_inventory
               SET held_count = held_count - v_bnr.quantity,
                   updated_at = NOW()
             WHERE room_type_id = v_bnr.room_type_id AND stay_date = v_bnr.stay_date;
        ELSE
            UPDATE room_inventory
               SET booked_count = booked_count - v_bnr.quantity,
                   updated_at = NOW()
             WHERE room_type_id = v_bnr.room_type_id AND stay_date = v_bnr.stay_date;
        END IF;
    END LOOP;

    UPDATE booking_items
       SET is_active_stay = FALSE
     WHERE booking_id = p_booking_id
       AND is_active_stay = TRUE;

    SELECT COALESCE(r.refundable_amount, 0)
      INTO p_refund_amount
      FROM fn_calculate_refund_amount(p_booking_id, NOW()) AS r;

    IF p_refund_amount > 0 THEN
        v_refund_key := COALESCE(
            NULLIF(BTRIM(p_idempotency_key), ''),
            'refund-' || p_booking_id::TEXT || '-' || REPLACE(clock_timestamp()::TEXT, ' ', 'T')
        );
        INSERT INTO payments (booking_id, payment_type, method, amount, status, idempotency_key, paid_at)
        VALUES (p_booking_id, 'REFUND', 'INTERNAL_ADJUSTMENT', p_refund_amount, 'SUCCESS', v_refund_key, NOW());
    ELSE
        p_refund_amount := 0;
    END IF;

    UPDATE bookings
       SET status        = 'CANCELLED',
           cancelled_at  = NOW(),
           cancel_reason = p_reason
     WHERE id = p_booking_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. sp_release_expired_holds: Giải phóng các đơn HOLD/PENDING_PAYMENT quá hạn
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_release_expired_holds(
    OUT p_released_count INT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_rec    RECORD;
    v_refund NUMERIC(18, 0);
BEGIN
    p_released_count := 0;
    FOR v_rec IN
        SELECT b.id
          FROM bookings b
         WHERE b.status IN ('HOLD', 'PENDING_PAYMENT')
           AND b.hold_expires_at < NOW()
         ORDER BY b.id ASC
         FOR UPDATE SKIP LOCKED
    LOOP
        CALL sp_cancel_booking(v_rec.id, NULL, 'Hết thời gian giữ chỗ tự động giải phóng', NULL, v_refund);
        p_released_count := p_released_count + 1;
    END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. sp_check_in_booking & sp_check_out_booking (đồng thời toàn đơn BR11-BR12)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_check_in_booking(
    IN p_booking_id BIGINT,
    IN p_room_ids   BIGINT[],
    IN p_actor_id   BIGINT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_booking  RECORD;
    v_item_cnt INT;
    v_idx      INT := 0;
    v_item_rec RECORD;
    v_room_id  BIGINT;
BEGIN
    PERFORM set_config('app.current_actor_id', COALESCE(p_actor_id::TEXT, ''), TRUE);

    SELECT id, status INTO v_booking FROM bookings WHERE id = p_booking_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_booking.status <> 'CONFIRMED' THEN
        RAISE EXCEPTION 'CHECKIN_REQUIRES_CONFIRMED_STATUS' USING ERRCODE = 'P0001';
    END IF;

    SELECT COUNT(*)::INT INTO v_item_cnt FROM booking_items WHERE booking_id = p_booking_id;
    IF p_room_ids IS NULL
       OR COALESCE(array_ndims(p_room_ids), 0) <> 1
       OR COALESCE(array_length(p_room_ids, 1), 0) <> v_item_cnt
       OR NULL = ANY(p_room_ids)
       OR (SELECT COUNT(DISTINCT x) FROM UNNEST(p_room_ids) AS x) <> v_item_cnt THEN
        RAISE EXCEPTION 'INVALID_OR_DUPLICATE_ROOM_IDS' USING ERRCODE = 'P0001';
    END IF;

    PERFORM 1 FROM rooms WHERE id = ANY(p_room_ids) ORDER BY id ASC FOR UPDATE;

    -- Đối chiếu số lượng phòng truyền vào khớp từng room_type_id trong booking_items
    IF EXISTS (
        WITH req AS (
            SELECT room_type_id, COUNT(*)::INT AS cnt
              FROM booking_items
             WHERE booking_id = p_booking_id
             GROUP BY room_type_id
        ),
        prov AS (
            SELECT r.room_type_id, COUNT(*)::INT AS cnt
              FROM UNNEST(p_room_ids) AS rid
              JOIN rooms r ON r.id = rid
             GROUP BY r.room_type_id
        )
        SELECT 1
          FROM req
          FULL OUTER JOIN prov USING (room_type_id)
         WHERE COALESCE(req.cnt, 0) <> COALESCE(prov.cnt, 0)
    ) THEN
        RAISE EXCEPTION 'ROOM_TYPE_MISMATCH_IN_CHECKIN' USING ERRCODE = 'P0001';
    END IF;

    FOR v_item_rec IN
        SELECT bi.line_no,
               bi.room_type_id,
               bi.quantity,
               r_match.room_id
          FROM (
              SELECT line_no, room_type_id, quantity,
                     ROW_NUMBER() OVER (PARTITION BY room_type_id ORDER BY line_no ASC) AS rn
                FROM booking_items
               WHERE booking_id = p_booking_id
          ) bi
          JOIN (
              SELECT r.id AS room_id, r.room_type_id,
                     ROW_NUMBER() OVER (PARTITION BY r.room_type_id ORDER BY u.ord ASC) AS rn
                FROM UNNEST(p_room_ids) WITH ORDINALITY AS u(rid, ord)
                JOIN rooms r ON r.id = u.rid
          ) r_match
            ON r_match.room_type_id = bi.room_type_id
           AND r_match.rn = bi.rn
         ORDER BY bi.line_no ASC
    LOOP
        IF v_item_rec.quantity <> 1 THEN
            RAISE EXCEPTION 'BULK_ITEM_CANNOT_ASSIGN_SINGLE_ROOM' USING ERRCODE = 'P0001';
        END IF;
        v_room_id := v_item_rec.room_id;

        UPDATE booking_items
           SET assigned_room_id = v_room_id,
               is_active_stay   = TRUE
         WHERE booking_id = p_booking_id
           AND line_no = v_item_rec.line_no;

        UPDATE rooms
           SET status = 'OCCUPIED'
         WHERE id = v_room_id;
    END LOOP;

    UPDATE bookings SET status = 'CHECKED_IN' WHERE id = p_booking_id;
END;
$$;

CREATE OR REPLACE PROCEDURE sp_check_out_booking(
    IN p_booking_id BIGINT,
    IN p_actor_id   BIGINT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_status VARCHAR(20);
BEGIN
    PERFORM set_config('app.current_actor_id', COALESCE(p_actor_id::TEXT, ''), TRUE);

    SELECT status INTO v_status FROM bookings WHERE id = p_booking_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_status <> 'CHECKED_IN' THEN
        RAISE EXCEPTION 'CHECKOUT_REQUIRES_CHECKED_IN_STATUS' USING ERRCODE = 'P0001';
    END IF;

    UPDATE rooms r
       SET status = 'AVAILABLE'
      FROM booking_items bi
     WHERE bi.booking_id = p_booking_id
       AND bi.assigned_room_id = r.id
       AND r.status = 'OCCUPIED';

    UPDATE bookings SET status = 'COMPLETED' WHERE id = p_booking_id;
END;
$$;
