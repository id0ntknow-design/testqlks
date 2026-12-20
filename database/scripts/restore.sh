#!/usr/bin/env bash
# =============================================================================
# restore.sh (Mục IV & VII)
# Phục hồi bản .dump sang CSDL sạch và đối chiếu 100% bảng, đơn, tổng thu & tổng hoàn
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
BACKUP_DIR="$ROOT_DIR/database/backups"
DUMP_FILE="${1:-$BACKUP_DIR/latest.dump}"

if [ -L "$DUMP_FILE" ]; then
    DUMP_FILE="$BACKUP_DIR/$(readlink "$DUMP_FILE")"
fi

if [ ! -f "$DUMP_FILE" ]; then
    echo "[RESTORE] Không tìm thấy file backup: $DUMP_FILE"
    exit 1
fi

PG_USER="${POSTGRES_USER:-db_migrator}"
PG_DB="${POSTGRES_DB:-hotel_ota}"
RESTORE_DB="${PG_DB}_restore_verify"

SNAPSHOT_QUERY="SELECT
    (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> '_prisma_migrations') || '|' ||
    (SELECT COUNT(*) FROM bookings) || '|' ||
    (SELECT COALESCE(SUM(total_amount), 0) FROM bookings) || '|' ||
    (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE payment_type='CHARGE' AND status='SUCCESS') || '|' ||
    (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE payment_type='REFUND' AND status='SUCCESS');"

SRC_METRICS=$(docker compose -f "$ROOT_DIR/docker-compose.yml" exec -T postgres \
    psql -U "$PG_USER" -d "$PG_DB" -At -c "$SNAPSHOT_QUERY")

echo "[RESTORE] Chỉ số nguồn ($PG_DB): tables|bookings|total_amount|charged|refunded = $SRC_METRICS"
echo "[RESTORE] Tạo CSDL sạch '$RESTORE_DB' và chạy pg_restore từ $(basename "$DUMP_FILE")..."

docker compose -f "$ROOT_DIR/docker-compose.yml" exec -T postgres \
    psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $RESTORE_DB;" \
    -c "CREATE DATABASE $RESTORE_DB OWNER $PG_USER;" >/dev/null

docker compose -f "$ROOT_DIR/docker-compose.yml" exec -T postgres \
    pg_restore --exit-on-error -U "$PG_USER" -d "$RESTORE_DB" --no-owner -v < "$DUMP_FILE" 2>"$BACKUP_DIR/restore.log"

DST_METRICS=$(docker compose -f "$ROOT_DIR/docker-compose.yml" exec -T postgres \
    psql -U "$PG_USER" -d "$RESTORE_DB" -At -c "$SNAPSHOT_QUERY")

DST_ACL=$(docker compose -f "$ROOT_DIR/docker-compose.yml" exec -T postgres \
    psql -U "$PG_USER" -d "$RESTORE_DB" -At -v ON_ERROR_STOP=1 -c "
      SELECT has_table_privilege('app_rw', 'public.bookings', 'SELECT')
         AND has_table_privilege('reporting_ro', 'public.v_public_hotel_listings', 'SELECT')
         AND has_table_privilege('reporting_ro', 'public.v_hotel_daily_occupancy', 'SELECT')
         AND has_table_privilege('reporting_ro', 'public.v_hotel_payment_summary', 'SELECT')
         AND NOT has_table_privilege('reporting_ro', 'public.users', 'SELECT')
         AND NOT has_table_privilege('reporting_ro', 'public.partner_profiles', 'SELECT');")

echo "[RESTORE] Chỉ số đích ($RESTORE_DB): tables|bookings|total_amount|charged|refunded = $DST_METRICS"

docker compose -f "$ROOT_DIR/docker-compose.yml" exec -T postgres \
    psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $RESTORE_DB;" >/dev/null

if [ "$SRC_METRICS" != "$DST_METRICS" ]; then
    echo "[RESTORE] FAILED! Sai lệch dữ liệu sau phục hồi."
    exit 1
fi

if [ "$DST_ACL" != "t" ]; then
    echo "[RESTORE] FAILED! Quyền truy cập sau phục hồi chưa đúng."
    exit 1
fi

echo "[RESTORE] PASSED: Khôi phục khớp 100% số bảng, số đơn, tổng thu và tổng hoàn!"
