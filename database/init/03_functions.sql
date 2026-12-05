-- =============================================================================
-- 03_functions.sql
-- 02 Function nghiệp vụ:
--   1. fn_calculate_booking_quote (nhận JSONB đa loại phòng + nạp chồng 1 loại phòng)
--   2. fn_calculate_refund_amount (dựa theo snapshot chính sách hủy trên đơn BR07)
-- =============================================================================

CREATE OR REPLACE FUNCTION fn_calculate_booking_quote(
    p_hotel_id  BIGINT,
    p_items     JSONB,
    p_check_in  DATE,
    p_check_out DATE
)
RETURNS TABLE (
    total_amount NUMERIC(18, 0),
    nights       INT
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_nights        INT;
    v_hotel_ok      BOOLEAN;
    v_total         NUMERIC(18, 0) := 0;
    v_item          RECORD;
    v_avail_nights  INT;
    v_item_subtotal NUMERIC(18, 0);
BEGIN
    IF p_check_in IS NULL OR p_check_out IS NULL OR p_check_out <= p_check_in THEN
        RAISE EXCEPTION 'CHECK_OUT_MUST_BE_AFTER_CHECK_IN'
            USING ERRCODE = 'P0001';
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'INVALID_BOOKING_ITEMS'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT (h.approval_status = 'APPROVED' AND h.is_active)
      INTO v_hotel_ok
      FROM hotels h
     WHERE h.id = p_hotel_id;

    IF NOT FOUND OR NOT v_hotel_ok THEN
        RAISE EXCEPTION 'HOTEL_NOT_AVAILABLE'
            USING ERRCODE = 'P0001';
    END IF;

    v_nights := (p_check_out - p_check_in);

    FOR v_item IN
        SELECT (elem->>'room_type_id')::BIGINT AS room_type_id,
               SUM((elem->>'quantity')::INT)  AS quantity,
               MIN((elem->>'quantity')::INT)  AS min_qty
          FROM jsonb_array_elements(p_items) AS elem
         GROUP BY (elem->>'room_type_id')::BIGINT
         ORDER BY (elem->>'room_type_id')::BIGINT ASC
    LOOP
        IF v_item.room_type_id IS NULL OR v_item.min_qty IS NULL OR v_item.min_qty <= 0 THEN
            RAISE EXCEPTION 'INVALID_ITEM_QUANTITY'
                USING ERRCODE = 'P0001';
        END IF;

        IF NOT EXISTS (
            SELECT 1
              FROM room_types rt
             WHERE rt.id = v_item.room_type_id
               AND rt.hotel_id = p_hotel_id
               AND rt.is_active = TRUE
        ) THEN
            RAISE EXCEPTION 'ROOM_TYPE_NOT_IN_HOTEL'
                USING ERRCODE = 'P0001';
        END IF;

        SELECT COUNT(*)::INT,
               COALESCE(SUM(ri.nightly_price * v_item.quantity), 0)::NUMERIC(18, 0)
          INTO v_avail_nights, v_item_subtotal
          FROM room_inventory ri
         WHERE ri.room_type_id = v_item.room_type_id
           AND ri.stay_date >= p_check_in
           AND ri.stay_date < p_check_out
           AND ri.is_closed = FALSE
           AND (ri.total_allotment - ri.booked_count - ri.held_count) >= v_item.quantity;

        IF v_avail_nights <> v_nights THEN
            RAISE EXCEPTION 'INSUFFICIENT_ROOM_INVENTORY'
                USING ERRCODE = 'P0002',
                      DETAIL = format('Loại phòng %s không đủ %s phòng trống cho %s đêm.', v_item.room_type_id, v_item.quantity, v_nights);
        END IF;

        v_total := v_total + v_item_subtotal;
    END LOOP;

    total_amount := v_total;
    nights       := v_nights;
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION fn_calculate_booking_quote(
    p_room_type_id BIGINT,
    p_check_in     DATE,
    p_check_out    DATE,
    p_qty          INT
)
RETURNS TABLE (
    total_amount NUMERIC(18, 0),
    nights       INT
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_hotel_id BIGINT;
BEGIN
    SELECT rt.hotel_id
      INTO v_hotel_id
      FROM room_types rt
     WHERE rt.id = p_room_type_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ROOM_TYPE_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    RETURN QUERY
    SELECT q.total_amount, q.nights
      FROM fn_calculate_booking_quote(
               v_hotel_id,
               jsonb_build_array(jsonb_build_object('room_type_id', p_room_type_id, 'quantity', p_qty)),
               p_check_in,
               p_check_out
           ) AS q;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. fn_calculate_refund_amount(p_booking_id, p_cancel_time)
--    Đọc snapshot free_cancel_hours_snapshot & penalty_percent_snapshot trên bookings
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_calculate_refund_amount(
    p_booking_id  BIGINT,
    p_cancel_time TIMESTAMPTZ DEFAULT NOW()
)
RETURNS TABLE (
    refundable_amount NUMERIC(18, 0),
    penalty_amount    NUMERIC(18, 0),
    penalty_percent   NUMERIC(5, 2),
    paid_amount       NUMERIC(18, 0),
    is_free_cancel    BOOLEAN
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_check_in       DATE;
    v_free_hours     INT;
    v_policy_penalty NUMERIC(5, 2);
    v_free_deadline  TIMESTAMPTZ;
    v_net_paid       NUMERIC(18, 0);
BEGIN
    SELECT b.check_in_date, b.free_cancel_hours_snapshot, b.penalty_percent_snapshot
      INTO v_check_in, v_free_hours, v_policy_penalty
      FROM bookings b
     WHERE b.id = p_booking_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    SELECT GREATEST(
               COALESCE(SUM(CASE WHEN payment_type = 'CHARGE' THEN amount ELSE 0 END), 0) -
               COALESCE(SUM(CASE WHEN payment_type = 'REFUND' THEN amount ELSE 0 END), 0),
               0
           )::NUMERIC(18, 0)
      INTO v_net_paid
      FROM payments
     WHERE booking_id = p_booking_id
       AND status = 'SUCCESS';

    v_free_deadline := ((v_check_in::TIMESTAMP + INTERVAL '14 hours') AT TIME ZONE 'Asia/Ho_Chi_Minh')
                       - make_interval(hours => v_free_hours);

    paid_amount := v_net_paid;

    IF p_cancel_time <= v_free_deadline THEN
        is_free_cancel    := TRUE;
        penalty_percent   := 0.00;
        penalty_amount    := 0;
        refundable_amount := v_net_paid;
    ELSE
        is_free_cancel    := FALSE;
        penalty_percent   := v_policy_penalty;
        penalty_amount    := ROUND(v_net_paid * v_policy_penalty / 100.0, 0);
        refundable_amount := GREATEST(v_net_paid - penalty_amount, 0);
    END IF;

    RETURN NEXT;
END;
$$;
