-- =============================================================================
-- 05_triggers.sql
-- Triggers nghiệp vụ, kiểm toán, bảo vệ bất biến tài chính & gán phòng
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tự động cập nhật cột updated_at
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_partner_profiles_updated_at
    BEFORE UPDATE ON partner_profiles FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_hotels_updated_at
    BEFORE UPDATE ON hotels FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_room_types_updated_at
    BEFORE UPDATE ON room_types FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_rooms_updated_at
    BEFORE UPDATE ON rooms FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_room_inventory_updated_at
    BEFORE UPDATE ON room_inventory FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_bookings_updated_at
    BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();
CREATE TRIGGER trg_reviews_updated_at
    BEFORE UPDATE ON reviews FOR EACH ROW EXECUTE FUNCTION fn_touch_updated_at();

-- -----------------------------------------------------------------------------
-- 2. trg_validate_review_before (BR12): Chỉ đánh giá đơn COMPLETED của đúng khách & khách sạn
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_validate_review_before()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_booking RECORD;
BEGIN
    SELECT id, customer_id, hotel_id, status
      INTO v_booking
      FROM bookings
     WHERE id = NEW.booking_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'REVIEW_BOOKING_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;

    IF v_booking.status <> 'COMPLETED' THEN
        RAISE EXCEPTION 'REVIEW_REQUIRES_COMPLETED_BOOKING'
            USING ERRCODE = 'P0001',
                  DETAIL = format('Chỉ được đánh giá đơn đã COMPLETED (hiện tại: %s).', v_booking.status);
    END IF;

    IF NEW.customer_id <> v_booking.customer_id THEN
        RAISE EXCEPTION 'REVIEW_CUSTOMER_MISMATCH' USING ERRCODE = 'P0001';
    END IF;

    IF NEW.hotel_id <> v_booking.hotel_id THEN
        RAISE EXCEPTION 'REVIEW_HOTEL_MISMATCH' USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_review_before
    BEFORE INSERT OR UPDATE ON reviews
    FOR EACH ROW EXECUTE FUNCTION fn_validate_review_before();

-- -----------------------------------------------------------------------------
-- 3. trg_audit_log_changes (BR13): Ghi JSONB old_data / new_data vào audit_logs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_audit_log_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_actor_id  BIGINT;
    v_entity_id VARCHAR(64);
    v_old_json  JSONB;
    v_new_json  JSONB;
    v_action    VARCHAR(50);
BEGIN
    v_actor_id := NULLIF(current_setting('app.current_actor_id', TRUE), '')::BIGINT;

    IF TG_OP = 'INSERT' THEN
        v_entity_id := NEW.id::TEXT;
        v_old_json  := NULL;
        v_new_json  := to_jsonb(NEW);
        v_action    := 'INSERT';
    ELSIF TG_OP = 'UPDATE' THEN
        v_entity_id := NEW.id::TEXT;
        v_old_json  := to_jsonb(OLD);
        v_new_json  := to_jsonb(NEW);
        IF (v_new_json - 'updated_at') = (v_old_json - 'updated_at') THEN
            RETURN NEW;
        END IF;
        v_action := 'UPDATE';
    ELSE
        v_entity_id := OLD.id::TEXT;
        v_old_json  := to_jsonb(OLD);
        v_new_json  := NULL;
        v_action    := 'DELETE';
    END IF;

    INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, old_data, new_data)
    VALUES (v_actor_id, v_action, TG_TABLE_NAME, v_entity_id, v_old_json, v_new_json);

    RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_audit_log_bookings
    AFTER INSERT OR UPDATE OR DELETE ON bookings
    FOR EACH ROW EXECUTE FUNCTION fn_audit_log_changes();

CREATE TRIGGER trg_audit_log_hotels
    AFTER INSERT OR UPDATE OR DELETE ON hotels
    FOR EACH ROW EXECUTE FUNCTION fn_audit_log_changes();

-- -----------------------------------------------------------------------------
-- 4. trg_enforce_financial_immutability (BR13): Chống xóa & sửa chứng từ payments/audit_logs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_enforce_financial_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'IMMUTABLE_RECORD_DELETE_FORBIDDEN'
            USING ERRCODE = 'P0003',
                  DETAIL = format('Không được phép xóa vật lý bản ghi trên bảng %s.', TG_TABLE_NAME);
    END IF;

    IF TG_TABLE_NAME = 'audit_logs' THEN
        RAISE EXCEPTION 'IMMUTABLE_RECORD_UPDATE_FORBIDDEN'
            USING ERRCODE = 'P0003',
                  DETAIL = 'Không được phép sửa trực tiếp bản ghi trên audit_logs.';
    ELSIF TG_TABLE_NAME = 'payments' THEN
        IF OLD.status IN ('SUCCESS', 'FAILED') THEN
            RAISE EXCEPTION 'IMMUTABLE_FINALIZED_PAYMENT'
                USING ERRCODE = 'P0003',
                      DETAIL = format('Chứng từ thanh toán ở trạng thái %s không được phép chỉnh sửa.', OLD.status);
        END IF;
        IF NEW.booking_id IS DISTINCT FROM OLD.booking_id
           OR NEW.payment_type IS DISTINCT FROM OLD.payment_type
           OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
           OR NEW.amount IS DISTINCT FROM OLD.amount THEN
            RAISE EXCEPTION 'IMMUTABLE_PENDING_PAYMENT_CORE_FIELDS'
                USING ERRCODE = 'P0003',
                      DETAIL = 'Không được sửa booking_id, payment_type, idempotency_key hoặc amount trên thanh toán PENDING.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_immutable_payments
    BEFORE UPDATE OR DELETE ON payments
    FOR EACH ROW EXECUTE FUNCTION fn_enforce_financial_immutability();

CREATE TRIGGER trg_immutable_audit_logs
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION fn_enforce_financial_immutability();

-- -----------------------------------------------------------------------------
-- 5. trg_validate_room_assignment (BR11): Phòng gán không bảo trì/ngừng hoạt động
--    (Kiểm tra chồng ngày ủy thác cho EXCLUDE USING GiST trên booking_items)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_validate_room_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_room_status    VARCHAR(20);
    v_booking_status VARCHAR(20);
BEGIN
    IF NEW.assigned_room_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR OLD.assigned_room_id IS DISTINCT FROM NEW.assigned_room_id) THEN
        SELECT r.status
          INTO v_room_status
          FROM rooms r
         WHERE r.id = NEW.assigned_room_id
         FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'ASSIGNED_ROOM_NOT_FOUND' USING ERRCODE = 'P0001';
        END IF;

        IF v_room_status IN ('MAINTENANCE', 'OUT_OF_SERVICE') THEN
            RAISE EXCEPTION 'ASSIGNED_ROOM_OUT_OF_SERVICE'
                USING ERRCODE = 'P0002',
                      DETAIL = format('Phòng vật lý id=%s đang ở trạng thái %s.', NEW.assigned_room_id, v_room_status);
        END IF;

        SELECT b.status
          INTO v_booking_status
          FROM bookings b
         WHERE b.id = NEW.booking_id;

        IF v_booking_status IN ('CONFIRMED', 'CHECKED_IN') AND v_room_status <> 'AVAILABLE' THEN
            RAISE EXCEPTION 'ASSIGNED_ROOM_NOT_AVAILABLE'
                USING ERRCODE = 'P0002',
                      DETAIL = format('Phòng vật lý id=%s đang ở trạng thái %s, không thể nhận khách.', NEW.assigned_room_id, v_room_status);
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_room_assignment
    BEFORE INSERT OR UPDATE ON booking_items
    FOR EACH ROW EXECUTE FUNCTION fn_validate_room_assignment();
