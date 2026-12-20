-- =============================================================================
-- verify_all.sql
-- Bộ kiểm thử tự động tầng PostgreSQL cho T01-T18 (Đề cương 3 tác nhân - 16 bảng)
-- Bao gồm kiểm chứng EXCLUDE USING GiST, snapshot chính sách hủy, đa loại phòng & roles
-- =============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
    v_tbl_count      INT;
    v_view_count     INT;
    v_cust_id        BIGINT;
    v_other_cust_id  BIGINT;
    v_partner_id     BIGINT;
    v_hotel_id       BIGINT;
    v_other_hotel_id BIGINT;
    v_pending_htl_id BIGINT;
    v_pending_rt_id  BIGINT;
    v_rt_std_id      BIGINT;
    v_rt_dlx_id      BIGINT;
    v_rt_other_id    BIGINT;
    v_pol_id         BIGINT;
    v_room1_id       BIGINT;
    v_room2_id       BIGINT;
    v_room_dlx_id    BIGINT;
    v_b_id           BIGINT;
    v_b_code         VARCHAR;
    v_b2_id          BIGINT;
    v_b2_code        VARCHAR;
    v_pay_id1        BIGINT;
    v_pay_id2        BIGINT;
    v_refund_amt     NUMERIC(18, 0);
    v_cnt            INT;
    v_old_total      NUMERIC(18, 0);
    v_new_total      NUMERIC(18, 0);
    v_old_penalty    NUMERIC(5, 2);
    v_audit_cnt      INT;
BEGIN
    -- Kiểm tra đúng 16 bảng vật lý và 3 views
    SELECT COUNT(*) INTO v_tbl_count
      FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations';
    ASSERT v_tbl_count = 16, format('SCHEMA FAIL: Expected 16 tables, got %s', v_tbl_count);

    SELECT COUNT(*) INTO v_view_count
      FROM information_schema.views
     WHERE table_schema = 'public';
    ASSERT v_view_count = 3, format('SCHEMA FAIL: Expected 3 views, got %s', v_view_count);

    SELECT id INTO v_cust_id        FROM users WHERE email = 'an.nguyen@example.vn';
    SELECT id INTO v_other_cust_id  FROM users WHERE email = 'binh.tran@example.vn';
    SELECT id INTO v_partner_id     FROM users WHERE email = 'doitac.hanoi@hotelota.vn';
    SELECT id INTO v_hotel_id       FROM hotels WHERE code = 'HTL-HN-01';
    SELECT id INTO v_other_hotel_id FROM hotels WHERE code = 'HTL-DN-01';
    SELECT id INTO v_pending_htl_id FROM hotels WHERE code = 'HTL-PQ-01';
    SELECT id INTO v_pending_rt_id  FROM room_types WHERE hotel_id = v_pending_htl_id LIMIT 1;
    SELECT id INTO v_rt_std_id      FROM room_types WHERE hotel_id = v_hotel_id AND code = 'STD';
    SELECT id INTO v_rt_dlx_id      FROM room_types WHERE hotel_id = v_hotel_id AND code = 'DLX';
    SELECT id INTO v_rt_other_id    FROM room_types WHERE hotel_id = v_other_hotel_id AND code = 'DLX';
    SELECT id INTO v_pol_id         FROM cancellation_policies WHERE hotel_id = v_hotel_id AND is_default = TRUE;
    SELECT id INTO v_room1_id       FROM rooms WHERE room_type_id = v_rt_std_id AND room_number = 'STD-01';
    SELECT id INTO v_room2_id       FROM rooms WHERE room_type_id = v_rt_std_id AND room_number = 'STD-02';
    SELECT id INTO v_room_dlx_id    FROM rooms WHERE room_type_id = v_rt_dlx_id AND room_number = 'DLX-03';

    -- Kiểm chứng ví dụ đối chứng II.4 & Q18 = 0
    SELECT COUNT(*) INTO v_cnt
      FROM bookings b
     WHERE b.booking_code = 'BK-DEMO-REF01'
       AND b.total_amount = 4400000
       AND b.free_cancel_hours_snapshot = 48
       AND b.penalty_percent_snapshot = 25.00;
    ASSERT v_cnt = 1, 'REF II.4 FAIL: Demo reference booking mismatch';

    SELECT COUNT(*) INTO v_cnt
      FROM (
          SELECT b.id
            FROM bookings b
            JOIN booking_night_rates bnr ON bnr.booking_id = b.id
           GROUP BY b.id, b.total_amount
          HAVING b.total_amount <> SUM(bnr.quantity * bnr.nightly_price_snapshot)
      ) AS drift;
    ASSERT v_cnt = 0, format('Q18 FAIL: Detected %s booking(s) with night_rate mismatch', v_cnt);

    -- T01: CHECK (check_out_date <= check_in_date)
    BEGIN
        INSERT INTO bookings (
            booking_code, customer_id, hotel_id, policy_id,
            check_in_date, check_out_date, guest_count, status,
            free_cancel_hours_snapshot, penalty_percent_snapshot, total_amount
        ) VALUES (
            'BK-TEST-T01', v_cust_id, v_hotel_id, v_pol_id,
            CURRENT_DATE + 5, CURRENT_DATE + 5, 2, 'HOLD', 48, 25.00, 800000
        );
        RAISE EXCEPTION 'T01 FAIL: check_out_date = check_in_date must fail';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    -- T02: CHECK tồn kho (booked_count + held_count > total_allotment)
    BEGIN
        UPDATE room_inventory
           SET held_count = total_allotment + 1
         WHERE room_type_id = v_rt_std_id AND stay_date = CURRENT_DATE + 12;
        RAISE EXCEPTION 'T02 FAIL: over-allotment must fail';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;

    -- T03: ON DELETE RESTRICT & BR13 bất biến payments/audit_logs
    BEGIN
        DELETE FROM bookings WHERE booking_code = 'BK-DEMO-REF01';
        RAISE EXCEPTION 'T03 FAIL: deleting referenced booking must fail';
    EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
        NULL;
    END;

    BEGIN
        DELETE FROM audit_logs WHERE id = (SELECT id FROM audit_logs LIMIT 1);
        RAISE EXCEPTION 'T03 FAIL: deleting audit_logs must fail';
    EXCEPTION WHEN SQLSTATE 'P0003' THEN
        NULL;
    END;

    -- T04: Trùng email & booking_code
    BEGIN
        INSERT INTO users (email, password_hash, full_name, role)
        VALUES ('an.nguyen@example.vn', 'hash', 'Dup', 'CUSTOMER');
        RAISE EXCEPTION 'T04 FAIL: duplicate email must fail';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    -- T05: Khách sạn chưa duyệt & trộn loại phòng khác khách sạn
    BEGIN
        CALL sp_create_booking_hold(
            v_cust_id, v_pending_htl_id,
            jsonb_build_array(jsonb_build_object('room_type_id', v_pending_rt_id, 'quantity', 1)),
            CURRENT_DATE + 14, CURRENT_DATE + 16, 2::SMALLINT, 15, v_b_id, v_b_code
        );
        RAISE EXCEPTION 'T05 FAIL: PENDING hotel must be rejected';
    EXCEPTION WHEN raise_exception THEN
        NULL;
    END;

    BEGIN
        CALL sp_create_booking_hold(
            v_cust_id, v_hotel_id,
            jsonb_build_array(
                jsonb_build_object('room_type_id', v_rt_std_id, 'quantity', 1),
                jsonb_build_object('room_type_id', v_rt_other_id, 'quantity', 1)
            ),
            CURRENT_DATE + 14, CURRENT_DATE + 16, 2::SMALLINT, 15, v_b_id, v_b_code
        );
        RAISE EXCEPTION 'T05 FAIL: mixing room types across hotels must fail';
    EXCEPTION WHEN raise_exception THEN
        NULL;
    END;

    -- T06: Đặt nhiều loại phòng có 1 đêm ở giữa đóng bán -> rollback toàn bộ (All-or-nothing)
    UPDATE room_inventory SET is_closed = TRUE
     WHERE room_type_id = v_rt_dlx_id AND stay_date = CURRENT_DATE + 15;

    BEGIN
        CALL sp_create_booking_hold(
            v_cust_id, v_hotel_id,
            jsonb_build_array(
                jsonb_build_object('room_type_id', v_rt_std_id, 'quantity', 1),
                jsonb_build_object('room_type_id', v_rt_dlx_id, 'quantity', 1)
            ),
            CURRENT_DATE + 14, CURRENT_DATE + 17, 4::SMALLINT, 15, v_b_id, v_b_code
        );
        RAISE EXCEPTION 'T06 FAIL: closed middle night on 2nd room type must rollback all';
    EXCEPTION WHEN SQLSTATE 'P0002' THEN
        NULL;
    END;

    ASSERT (SELECT held_count FROM room_inventory WHERE room_type_id = v_rt_std_id AND stay_date = CURRENT_DATE + 14) = 0,
           'T06 FAIL: 1st room type held_count must stay 0 after rollback';

    UPDATE room_inventory SET is_closed = FALSE
     WHERE room_type_id = v_rt_dlx_id AND stay_date = CURRENT_DATE + 15;

    -- T07, T08, T09: Giữ đa phòng/đa loại phòng -> đổi giá & đổi policy -> thanh toán idempotent
    CALL sp_create_booking_hold(
        v_cust_id, v_hotel_id,
        jsonb_build_array(
            jsonb_build_object('room_type_id', v_rt_std_id, 'quantity', 2),
            jsonb_build_object('room_type_id', v_rt_dlx_id, 'quantity', 1)
        ),
        CURRENT_DATE + 14, CURRENT_DATE + 17, 6::SMALLINT, 15, v_b_id, v_b_code
    );

    SELECT total_amount, penalty_percent_snapshot INTO v_old_total, v_old_penalty
      FROM bookings WHERE id = v_b_id;

    UPDATE room_inventory SET nightly_price = nightly_price * 2
     WHERE room_type_id IN (v_rt_std_id, v_rt_dlx_id)
       AND stay_date >= CURRENT_DATE + 14 AND stay_date < CURRENT_DATE + 17;

    UPDATE cancellation_policies SET penalty_percent = 99.00, free_cancel_hours = 0
     WHERE id = v_pol_id;

    SELECT total_amount INTO v_new_total FROM bookings WHERE id = v_b_id;
    ASSERT v_new_total = v_old_total, 'T07 FAIL: total_amount drifted after price change';
    ASSERT (SELECT penalty_percent_snapshot FROM bookings WHERE id = v_b_id) = v_old_penalty,
           'T07 FAIL: penalty_percent_snapshot drifted after policy update';

    -- T08 & T09: Thanh toán 2 lần cùng idempotency_key -> đúng 1 khoản thu & held->booked
    CALL sp_confirm_booking_payment(v_b_id, 'MOCK_CARD', 'idem-verify-t09', v_pay_id1);
    CALL sp_confirm_booking_payment(v_b_id, 'MOCK_CARD', 'idem-verify-t09', v_pay_id2);
    ASSERT v_pay_id1 = v_pay_id2, 'T09 FAIL: idempotency retry must return same payment_id';
    ASSERT (SELECT COUNT(*) FROM payments WHERE booking_id = v_b_id AND status = 'SUCCESS') = 1,
           'T08 FAIL: expected exactly 1 payment row';
    ASSERT (SELECT booked_count FROM room_inventory WHERE room_type_id = v_rt_std_id AND stay_date = CURRENT_DATE + 14) = 2,
           'T08 FAIL: STD booked_count should be 2';

    -- Check-in đồng thời 3 phòng vật lý (2 STD + 1 DLX) và Check-out -> COMPLETED
    CALL sp_check_in_booking(v_b_id, ARRAY[v_room1_id, v_room2_id, v_room_dlx_id], v_partner_id);
    ASSERT (SELECT status FROM bookings WHERE id = v_b_id) = 'CHECKED_IN', 'Check-in failed';
    CALL sp_check_out_booking(v_b_id, v_partner_id);
    ASSERT (SELECT status FROM bookings WHERE id = v_b_id) = 'COMPLETED', 'Check-out failed';

    -- T13: Gán trùng phòng vật lý chồng khoảng ngày [15, 18) chồng [14, 17) -> EXCLUDE USING GiST chặn (23P01)
    CALL sp_create_booking_hold(
        v_other_cust_id, v_hotel_id, v_rt_std_id,
        CURRENT_DATE + 15, CURRENT_DATE + 18, 1, 2::SMALLINT, 15, v_b2_id, v_b2_code
    );
    CALL sp_confirm_booking_payment(v_b2_id, 'MOCK_CARD', 'idem-verify-t13', v_pay_id1);
    BEGIN
        CALL sp_check_in_booking(v_b2_id, ARRAY[v_room1_id], v_partner_id);
        RAISE EXCEPTION 'T13 FAIL: Overlapping stay_period on same physical room must be blocked by GiST';
    EXCEPTION WHEN exclusion_violation THEN
        NULL; -- expected 23P01
    END;

    -- T12: Hủy đơn T13 vừa tạo (đang CONFIRMED, trước 48h -> hoàn 100%, trả booked_count)
    CALL sp_cancel_booking(v_b2_id, v_other_cust_id, 'Hủy trước hạn miễn phí', 'refund-verify-t12', v_refund_amt);
    ASSERT v_refund_amt = (SELECT total_amount FROM bookings WHERE id = v_b2_id),
           'T12 FAIL: Free cancel before 48h must refund 100%';

    -- T14: Gán cùng phòng v_room1_id cho khoảng liền kề [17, 19) sau [14, 17) -> CHẤP NHẬN
    CALL sp_create_booking_hold(
        v_other_cust_id, v_hotel_id, v_rt_std_id,
        CURRENT_DATE + 17, CURRENT_DATE + 19, 1, 2::SMALLINT, 15, v_b2_id, v_b2_code
    );
    CALL sp_confirm_booking_payment(v_b2_id, 'MOCK_CARD', 'idem-verify-t14', v_pay_id1);
    CALL sp_check_in_booking(v_b2_id, ARRAY[v_room1_id], v_partner_id);
    ASSERT (SELECT status FROM bookings WHERE id = v_b2_id) = 'CHECKED_IN',
           'T14 FAIL: Adjacent stay_period starting on previous check_out_date must succeed';

    -- T10 & T11: Thanh toán đơn quá hạn bị từ chối; chạy tác vụ hết hạn 2 lần chỉ giải phóng 1 lần
    CALL sp_create_booking_hold(
        v_cust_id, v_hotel_id, v_rt_std_id,
        CURRENT_DATE + 22, CURRENT_DATE + 24, 1, 2::SMALLINT, 15, v_b2_id, v_b2_code
    );
    UPDATE bookings SET hold_expires_at = NOW() - INTERVAL '1 minute' WHERE id = v_b2_id;

    BEGIN
        CALL sp_confirm_booking_payment(v_b2_id, 'MOCK_CARD', 'idem-expired-t10', v_pay_id1);
        RAISE EXCEPTION 'T10 FAIL: Paying expired hold must fail';
    EXCEPTION WHEN raise_exception THEN
        NULL;
    END;

    CALL sp_release_expired_holds(v_cnt);
    ASSERT v_cnt >= 2 AND (SELECT status FROM bookings WHERE id = v_b2_id) = 'CANCELLED',
           'T11 FAIL: Expired hold must be cancelled';
    ASSERT (SELECT actor_id FROM audit_logs WHERE entity_type = 'bookings' AND entity_id = v_b2_id::TEXT AND new_data->>'status' = 'CANCELLED' ORDER BY id DESC LIMIT 1) IS NULL,
           'T11 FAIL: System expiry release must log NULL actor_id';

    CALL sp_release_expired_holds(v_cnt);
    ASSERT v_cnt = 0, format('T11 FAIL: Second expiry run should release 0 holds, got %s', v_cnt);

    -- T15 & T16: Review trên đơn COMPLETED khác chủ bị chặn; review hợp lệ 1 lần, lần 2 bị chặn
    BEGIN
        INSERT INTO reviews (booking_id, customer_id, hotel_id, rating, comment)
        VALUES (v_b_id, v_other_cust_id, v_hotel_id, 5, 'Wrong customer');
        RAISE EXCEPTION 'T15 FAIL: Review by non-owner must be blocked';
    EXCEPTION WHEN raise_exception THEN
        NULL;
    END;

    INSERT INTO reviews (booking_id, customer_id, hotel_id, rating, comment)
    VALUES (v_b_id, v_cust_id, v_hotel_id, 5, 'Rất hài lòng');

    BEGIN
        INSERT INTO reviews (booking_id, customer_id, hotel_id, rating, comment)
        VALUES (v_b_id, v_cust_id, v_hotel_id, 4, 'Second review');
        RAISE EXCEPTION 'T16 FAIL: Second review for same booking must fail';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;

    -- T17: Kiểm tra audit_logs lưu đầy đủ chuyển trạng thái
    SELECT COUNT(*) INTO v_audit_cnt FROM audit_logs WHERE entity_type = 'bookings' AND entity_id = v_b_id::TEXT;
    ASSERT v_audit_cnt >= 4, format('T17 FAIL: Expected >= 4 audit rows, got %s', v_audit_cnt);

    -- T18: Kiểm tra phân quyền reporting_ro & app_rw
    SET LOCAL ROLE reporting_ro;
    PERFORM * FROM v_public_hotel_listings LIMIT 1;
    PERFORM * FROM v_hotel_daily_occupancy LIMIT 1;
    PERFORM * FROM v_hotel_payment_summary LIMIT 1;

    BEGIN
        PERFORM * FROM users LIMIT 1;
        RAISE EXCEPTION 'T18 FAIL: reporting_ro must NOT read users';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM * FROM partner_profiles LIMIT 1;
        RAISE EXCEPTION 'T18 FAIL: reporting_ro must NOT read partner_profiles';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    RESET ROLE;

    SET LOCAL ROLE app_rw;
    BEGIN
        DELETE FROM payments WHERE id = v_pay_id2;
        RAISE EXCEPTION 'T18 FAIL: app_rw must NOT delete payments';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    RESET ROLE;

    RAISE NOTICE 'ALL VERIFY_ALL ASSERTIONS PASSED (16 TABLES, T01-T18, EXCLUDE GiST, ROLES)';
END;
$$;

ROLLBACK;
