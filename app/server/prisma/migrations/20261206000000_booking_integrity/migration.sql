BEGIN;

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
    v_held_at        TIMESTAMPTZ;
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
    IF v_hold_mins <> 15 THEN
        RAISE EXCEPTION 'INVALID_HOLD_MINUTES' USING ERRCODE = 'P0001';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'INVALID_BOOKING_ITEMS' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_customer_id AND role = 'CUSTOMER' AND is_active = TRUE) THEN
        RAISE EXCEPTION 'CUSTOMER_NOT_ACTIVE' USING ERRCODE = 'P0001';
    END IF;

    SELECT (h.approval_status = 'APPROVED' AND h.is_active)
      INTO v_hotel_ok
      FROM hotels h
     WHERE h.id = p_hotel_id
     FOR SHARE;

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
           AND rt.is_active = TRUE
         FOR SHARE;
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

    v_held_at := clock_timestamp();
    p_booking_code := 'BK-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(nextval('seq_booking_code')::TEXT, 6, '0');

    INSERT INTO bookings (
        booking_code, customer_id, hotel_id, policy_id,
        check_in_date, check_out_date, guest_count, status,
        free_cancel_hours_snapshot, penalty_percent_snapshot,
        total_amount, hold_expires_at, created_at
    )
    VALUES (
        p_booking_code, p_customer_id, p_hotel_id, v_policy_id,
        p_check_in, p_check_out, p_guest_count, 'HOLD',
        v_free_hours, v_penalty_pct,
        v_total, v_held_at + INTERVAL '15 minutes', v_held_at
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

    -- Serialize retries even when the first request has not inserted the payment yet.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_idempotency_key, 0));

    SELECT id, booking_id, payment_type, status, method
      INTO v_existing_pay
      FROM payments
     WHERE idempotency_key = p_idempotency_key
     FOR UPDATE;

    IF FOUND THEN
        IF v_existing_pay.booking_id <> p_booking_id OR v_existing_pay.payment_type <> 'CHARGE'
           OR v_existing_pay.method IS DISTINCT FROM p_method THEN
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

    IF v_booking.hold_expires_at IS NULL OR v_booking.hold_expires_at <= clock_timestamp() THEN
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
    v_cancelled_at TIMESTAMPTZ;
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

    v_cancelled_at := clock_timestamp();
    -- The expiry job passes a null actor. It may release an expired hold even after check-in time.
    IF v_cancelled_at >= ((v_booking.check_in_date::TIMESTAMP + INTERVAL '14 hours') AT TIME ZONE 'Asia/Ho_Chi_Minh')
       AND (p_actor_id IS NOT NULL
            OR v_booking.status = 'CONFIRMED'
            OR v_booking.hold_expires_at IS NULL
            OR v_booking.hold_expires_at > v_cancelled_at) THEN
        RAISE EXCEPTION 'BOOKING_CANNOT_BE_CANCELLED'
            USING ERRCODE = 'P0001', DETAIL = 'Đã đến giờ nhận phòng dự kiến.';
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

    SELECT COALESCE(r.refundable_amount, 0)
      INTO p_refund_amount
      FROM fn_calculate_refund_amount(p_booking_id, v_cancelled_at) AS r;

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
           cancelled_at  = v_cancelled_at,
           cancel_reason = p_reason
     WHERE id = p_booking_id;
END;
$$;

CREATE FUNCTION fn_protect_booking_snapshot()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF ROW(NEW.customer_id, NEW.hotel_id, NEW.policy_id, NEW.check_in_date, NEW.check_out_date,
           NEW.free_cancel_hours_snapshot, NEW.penalty_percent_snapshot, NEW.total_amount)
       IS DISTINCT FROM
       ROW(OLD.customer_id, OLD.hotel_id, OLD.policy_id, OLD.check_in_date, OLD.check_out_date,
           OLD.free_cancel_hours_snapshot, OLD.penalty_percent_snapshot, OLD.total_amount) THEN
        RAISE EXCEPTION 'IMMUTABLE_BOOKING_SNAPSHOT' USING ERRCODE = 'P0003';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_protect_booking_snapshot
    BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION fn_protect_booking_snapshot();

CREATE FUNCTION fn_validate_booking_item_snapshot()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_period DATERANGE;
    v_status VARCHAR(20);
BEGIN
    SELECT daterange(check_in_date, check_out_date, '[)'), status
      INTO v_period, v_status FROM bookings WHERE id = NEW.booking_id;

    NEW.is_active_stay := NEW.assigned_room_id IS NOT NULL AND v_status <> 'CANCELLED';
    IF NEW.stay_period IS DISTINCT FROM v_period THEN
        RAISE EXCEPTION 'BOOKING_ITEM_STAY_PERIOD_MISMATCH' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' AND
       ROW(NEW.booking_id, NEW.line_no, NEW.hotel_id, NEW.room_type_id, NEW.quantity,
           NEW.nights, NEW.unit_price_avg, NEW.line_total)
       IS DISTINCT FROM
       ROW(OLD.booking_id, OLD.line_no, OLD.hotel_id, OLD.room_type_id, OLD.quantity,
           OLD.nights, OLD.unit_price_avg, OLD.line_total) THEN
        RAISE EXCEPTION 'IMMUTABLE_BOOKING_ITEM' USING ERRCODE = 'P0003';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_booking_item_snapshot
    BEFORE INSERT OR UPDATE ON booking_items
    FOR EACH ROW EXECUTE FUNCTION fn_validate_booking_item_snapshot();

CREATE FUNCTION fn_release_cancelled_room_assignments()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE booking_items SET is_active_stay = FALSE
     WHERE booking_id = NEW.id AND is_active_stay;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_release_cancelled_room_assignments
    AFTER UPDATE OF status ON bookings
    FOR EACH ROW
    WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'CANCELLED')
    EXECUTE FUNCTION fn_release_cancelled_room_assignments();

ALTER TABLE booking_items ADD CONSTRAINT chk_booking_items_single_room CHECK (quantity = 1);
REVOKE UPDATE ON booking_night_rates FROM app_rw;
REVOKE DELETE ON booking_items FROM app_rw;
REVOKE ALL ON TABLE _prisma_migrations FROM app_rw;
REVOKE ALL ON FUNCTION fn_protect_booking_snapshot(), fn_validate_booking_item_snapshot(),
    fn_release_cancelled_room_assignments() FROM PUBLIC;

COMMIT;
