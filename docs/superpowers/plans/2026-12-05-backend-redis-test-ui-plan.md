# Backend API, Redis, Testing, Performance & React UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

*(Thực hiện theo skill `superpowers:writing-plans` dựa trên đặc tả API đã duyệt.)*

**Goal:** Xây dựng hoàn chỉnh tầng Backend Express + Prisma + Redis + Swagger, bộ kiểm thử tự động Vitest + Testcontainers (`T01`–`T18`), bộ đo hiệu năng `EXPLAIN ANALYZE` 100k+ dòng & Redis p50/p95, giao diện React 3 vai trò và đóng gói `docker compose up` chạy sạch từ đầu.

**Architecture:** `app/server` (Express + TypeScript + Zod + `node-redis`) kết nối PostgreSQL 18 qua vai trò `app_rw` bằng Prisma Client được sinh trực tiếp từ `prisma db pull` (giữ nguyên 100% SQL thuần trong `database/init/`). Các luồng giao dịch cốt lõi gọi 5 Stored Procedures và 2 Functions qua `$queryRaw`/`$executeRaw` tham số hóa; `app/client` (React + TypeScript + Vite) phục vụ 3 cổng `CUSTOMER`, `PARTNER`, `ADMIN`.

**Tech Stack:** Node.js 22+, TypeScript, Express, Prisma ORM (`prisma db pull`), `node-redis`, Zod, `swagger-ui-express`, Vitest, Supertest, `@testcontainers/postgresql`, React, Vite, Docker Compose.

**Spec:** [2026-12-05-backend-api-design.md](../specs/2026-12-05-backend-api-design.md) · **DB Spec:** [2026-12-03-postgresql-16-tables-design.md](../specs/2026-12-03-postgresql-16-tables-design.md)

## Global Constraints

- **Schema source of truth:** Tuyệt đối **không** chạy `prisma migrate` (`migrate dev` / `migrate deploy`) đè lên `database/init/01`–`08`. Luôn sinh `app/server/prisma/schema.prisma` bằng `npx prisma db pull` từ PostgreSQL 18 đang chạy và `npx prisma generate`.
- **Database roles:** API runtime kết nối PostgreSQL bằng `app_rw`; Testcontainers khởi tạo schema từ `database/init/01`–`08` bằng `db_migrator` rồi kiểm thử quyền `app_rw` & `reporting_ro`.
- **Mandatory SP & ORM boundaries:** Tối thiểu ≥ 06 nghiệp vụ chạy qua Prisma ORM; 5 luồng giao dịch (`hold`, `pay`, `cancel`, `check-in`, `check-out`) + `release-expired-holds` và `quote` bắt buộc gọi SP/Function trong `03_functions.sql` & `04_procedures.sql`.
- **OpenAPI / Swagger:** Tài liệu OpenAPI 3.0 và Swagger UI phục vụ tại `/api-docs`.
- **No modifications to approved SQL specs/outline:** Không chỉnh sửa `De_cuong_do_an_CSDL_Dat_phong_khach_san_3_tac_nhan_16_bang.md`.

## Review Focus

1. **BigInt JSON serialization & Zod coercion:** Mọi khóa `BIGINT` từ Prisma/PostgreSQL không được gây lỗi `TypeError: Do not know how to serialize a BigInt` khi `res.json(...)`; serialize ID sang `string` và tiền `NUMERIC(18,0)` sang `number` nhất quán.
2. **`Unsupported("daterange")` trên `booking_items`:** Prisma ORM không hỗ trợ ghi/đọc mặc định cột `stay_period`; mọi truy vấn Prisma trên `booking_items` phải dùng `select` loại trừ `stay_period`, còn ghi `stay_period` đi qua SP.
3. **Bóc lỗi Prisma `P2010` khi gọi SP/SQL thuần:** Khi PostgreSQL ném `P0001`, `P0002`, `P0003`, `23P01`, Prisma bọc trong `P2010` (`meta.code`, `meta.message`). Error mapper phải trích đúng SQLSTATE để trả `409 Conflict` / `400 Bad Request` / `403 Forbidden` chuẩn xác.
4. **Ngữ cảnh `app.current_actor_id` khi Prisma cập nhật `hotels`:** Duyệt hoặc sửa `hotels` trực tiếp bằng Prisma phải bọc trong `withAuditActor(actorId, ...)` nếu không `audit_logs.actor_id` sẽ bị `NULL`.
5. **Redis Cache Invalidation (DT07 / BR14):** Sau `hold`, `pay`, `cancel`, `release-expired-holds`, hoặc `PUT inventory`, bắt buộc `INCR ota:v1:search:ver` ngay sau khi DB commit để truy vấn tìm phòng kế tiếp không trả phòng đã hết.

---

### Task 1: Hạ tầng Redis, Khởi tạo `app/server` & `prisma db pull` (Bước 1a)

**Files:**
- Modify: `docker-compose.yml`, `.env.example`, `.gitignore`
- Create: `app/server/package.json`, `app/server/tsconfig.json`, `app/server/.env.example`, `app/server/vitest.config.ts`
- Create: `app/server/prisma/schema.prisma` (generated via `prisma db pull`)
- Create: `app/server/src/config/env.ts`
- Create: `app/server/src/lib/prisma.ts`, `app/server/src/lib/redis.ts`, `app/server/src/lib/errors.ts`, `app/server/src/lib/audit.ts`, `app/server/src/lib/serialize.ts`
- Test: `app/server/tests/unit/errors_and_serialize.test.ts`

**Interfaces:**
- Produces:
  - `env` config (`DATABASE_URL` với role `app_rw`, `REDIS_URL`, `REDIS_ENABLED`, `JWT_SECRET`, `PORT`)
  - `prisma` singleton, `redisClient` + `cacheGetJson<T>()` / `cacheSetJson()` / `bumpSearchVersion()`
  - `AppError`, `mapDbErrorToHttp(err): AppError`
  - `withAuditActor<T>(actorId: bigint | null, fn): Promise<T>`
  - `toJsonSafe<T>(data: T): unknown`

- [ ] **Step 1: Thêm service `redis` (`redis:7-alpine`) vào `docker-compose.yml` và biến `REDIS_URL`, `REDIS_ENABLED`, `JWT_SECRET`, `APP_DATABASE_URL` vào `.env.example`**
  - Cập nhật `.gitignore` bỏ qua `app/**/node_modules`, `app/**/dist`, `app/**/.env`.

- [ ] **Step 2: Viết unit test RED cho `mapDbErrorToHttp` & `toJsonSafe`**
  - Test kiểm tra: `P2010` kèm `meta.code = 'P0002'` → `409`; `P2010` kèm `meta.code = '23P01'` → `409 ROOM_SCHEDULE_OVERLAP`; `P2010` kèm `meta.code = 'P0003'` → `403`; `P2002` → `409`; `23514` → `400`; `BigInt(42)` → `"42"` trong `toJsonSafe`.

- [ ] **Step 3: Chạy unit test xác nhận FAIL trước khi cài implementation**
  - Run: `cd app/server && npx vitest run tests/unit/errors_and_serialize.test.ts`
  - Expected: FAIL vì module `src/lib/errors.ts` và `src/lib/serialize.ts` chưa tồn tại.

- [ ] **Step 4: Khởi tạo `app/server`, chạy `prisma db pull` từ PostgreSQL đang chạy và cài đặt các module `src/lib/*`**
  - Khởi tạo `package.json` (Express, `@prisma/client`, `prisma`, `redis`, `zod`, `bcryptjs`, `jsonwebtoken`, `swagger-ui-express`, `cors`, `helmet`, `vitest`, `supertest`, `@testcontainers/postgresql`, `tsx`).
  - Chạy `DATABASE_URL="postgresql://db_migrator:migrator_secret_2026@localhost:5433/hotel_ota?schema=public" npx prisma db pull` và `npx prisma generate`.
  - Xác nhận `schema.prisma` có đủ 16 model và `booking_items.stay_period` là `Unsupported("daterange")`.
  - Cài đặt `src/config/env.ts`, `src/lib/prisma.ts`, `src/lib/redis.ts`, `src/lib/errors.ts`, `src/lib/audit.ts`, `src/lib/serialize.ts`.

- [ ] **Step 5: Chạy unit test xác nhận PASS**
  - Run: `cd app/server && npx vitest run tests/unit/errors_and_serialize.test.ts`
  - Expected: PASS (0 failures).

---

### Task 2: JWT Auth, Middleware RBAC/BR01 & OpenAPI/Swagger (`/api-docs`) (Bước 1b)

**Files:**
- Create: `app/server/src/middlewares/auth.ts`
- Create: `app/server/src/middlewares/validate.ts`
- Create: `app/server/src/middlewares/errorHandler.ts`
- Create: `app/server/src/modules/auth/auth.schema.ts`, `auth.service.ts`, `auth.routes.ts`
- Create: `app/server/src/docs/openapi.ts`
- Create: `app/server/src/app.ts`, `app/server/src/server.ts`
- Test: `app/server/tests/unit/auth_middleware.test.ts`

**Interfaces:**
- Consumes: `prisma`, `env`, `AppError`, `mapDbErrorToHttp` từ Task 1.
- Produces:
  - `requireAuth`, `optionalAuth`, `requireRole(...roles)`, `assertHotelOwnership(partnerId, hotelId)`
  - `validateBody(zodSchema)`, `validateQuery(zodSchema)`, `validateParams(zodSchema)`
  - Express `app` exportable cho Supertest và `/api-docs` Swagger UI.

- [ ] **Step 1: Viết unit test RED cho JWT verification, `requireRole`, chặn tự đăng ký `ADMIN`, và Swagger `/api-docs.json`**
  - Test đăng ký role `ADMIN` bị `400`; token `CUSTOMER` gọi route `PARTNER` bị `403`; `GET /api-docs.json` trả `openapi: "3.0.3"`.

- [ ] **Step 2: Chạy test xác nhận FAIL**
  - Run: `cd app/server && npx vitest run tests/unit/auth_middleware.test.ts`
  - Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Cài đặt middlewares (`auth`, `validate`, `errorHandler`), module `auth` (`POST /register`, `POST /login`, `GET /me`), `openapi.ts`, `app.ts`, `server.ts`**
  - Dùng `bcryptjs` băm mật khẩu, `jsonwebtoken` ký/xác thực JWT chứa `{ sub, role, email }`.

- [ ] **Step 4: Chạy test xác nhận PASS**
  - Run: `cd app/server && npx vitest run tests/unit/auth_middleware.test.ts`
  - Expected: PASS.

---

### Task 3: Nghiệp vụ Catalog, Hotels, Rooms, Policies & `room_inventory` qua Prisma + Redis (Bước 2a)

**Files:**
- Create: `app/server/src/modules/catalog/catalog.routes.ts`, `catalog.service.ts`, `catalog.schema.ts`
- Create: `app/server/src/modules/hotels/hotels.routes.ts`, `hotels.service.ts`, `hotels.schema.ts`
- Create: `app/server/src/modules/rooms/rooms.routes.ts`, `rooms.service.ts`, `rooms.schema.ts`
- Modify: `app/server/src/app.ts`, `app/server/src/docs/openapi.ts`
- Test: `app/server/tests/integration/partner_catalog.test.ts`

**Interfaces:**
- Consumes: `prisma`, `withAuditActor`, `cacheGetJson`, `cacheSetJson`, `bumpSearchVersion`, `requireAuth`, `requireRole`, `assertHotelOwnership`.
- Produces:
  - `/api/v1/locations/tree`, `/api/v1/admin/locations*`, `/api/v1/amenities`, `/api/v1/admin/amenities*`
  - `/api/v1/hotels/:id` (từ `v_public_hotel_listings`), `/api/v1/partner/profile`, `/api/v1/partner/hotels*`, `/api/v1/admin/hotels*`
  - `/api/v1/partner/hotels/:hotelId/policies*`, `/api/v1/partner/hotels/:hotelId/room-types*`, `/api/v1/partner/room-types/:roomTypeId/rooms*`, `/api/v1/partner/room-types/:roomTypeId/available-rooms` (`Q19`), `/api/v1/partner/room-types/:roomTypeId/inventory` (BR06).

- [ ] **Step 1: Viết test tích hợp RED cho luồng `PARTNER` tạo khách sạn/phòng/quỹ phòng, chặn cập nhật `total_allotment < booked_count + held_count` (BR06), chặn partner khác sửa khách sạn (BR01), và `ADMIN` duyệt khách sạn ghi `audit_logs` với `actor_id`**

- [ ] **Step 2: Chạy test xác nhận FAIL**
  - Run: `cd app/server && npx vitest run tests/integration/partner_catalog.test.ts`
  - Expected: FAIL (routes chưa tồn tại / 404).

- [ ] **Step 3: Cài đặt `catalog`, `hotels` (bọc `withAuditActor` khi tạo/sửa/duyệt), và `rooms` (bao gồm `Q19` & bulk upsert `room_inventory` + xóa cache Redis liên quan)**

- [ ] **Step 4: Chạy test xác nhận PASS**
  - Run: `cd app/server && npx vitest run tests/integration/partner_catalog.test.ts`
  - Expected: PASS.

---

### Task 4: Search (`Q01`+`Q04`+`Q11` + Redis), 5 Luồng SP Bookings, Reviews, Reports & Audit Logs (Bước 2b)

**Files:**
- Create: `app/server/src/modules/search/search.routes.ts`, `search.service.ts`, `search.schema.ts`
- Create: `app/server/src/modules/bookings/bookings.routes.ts`, `bookings.service.ts`, `bookings.schema.ts`
- Create: `app/server/src/modules/reviews/reviews.routes.ts`, `reviews.service.ts`, `reviews.schema.ts`
- Create: `app/server/src/modules/reports/reports.routes.ts`, `reports.service.ts`
- Modify: `app/server/src/app.ts`, `app/server/src/docs/openapi.ts`
- Test: `app/server/tests/integration/booking_search_flow.test.ts`

**Interfaces:**
- Consumes: `prisma`, `redisClient`, `bumpSearchVersion`, `mapDbErrorToHttp`, `sp_*` và `fn_*` trong PostgreSQL, `v_hotel_daily_occupancy`, `v_hotel_payment_summary`.
- Produces:
  - `GET /api/v1/hotels/search` (hỗ trợ `bypassCache=true` & `REDIS_ENABLED`)
  - `POST /api/v1/bookings/quote`, `POST /api/v1/bookings/hold`, `POST /api/v1/bookings/:id/pay`, `POST /api/v1/bookings/:id/cancel`, `GET /api/v1/bookings/me`, `GET /api/v1/bookings/:id`
  - `GET /api/v1/partner/bookings/today-checkins`, `POST /api/v1/partner/bookings/:id/check-in`, `POST /api/v1/partner/bookings/:id/check-out`
  - `POST /api/v1/admin/jobs/release-expired-holds` + timer dọn đơn hết hạn
  - `POST /api/v1/bookings/:id/review`, `GET /api/v1/hotels/:id/reviews`
  - `GET /api/v1/partner/reports/occupancy|payments|overview`, `GET /api/v1/admin/audit-logs`

- [ ] **Step 1: Viết test tích hợp RED cho toàn bộ luồng đầu–cuối:**
  - Tìm phòng làm nóng cache Redis → giữ phòng cuối qua `POST /bookings/hold` → tìm lại ngay không còn phòng (DT07 / BR14).
  - Giữ quá tải trả `409 Conflict`; thanh toán lặp cùng `Idempotency-Key` trả cùng `paymentId`; check-in chồng ngày cùng phòng trả `409 ROOM_SCHEDULE_OVERLAP`; review đơn chưa `COMPLETED` bị `400`; báo cáo đối tác đọc đúng view & `Q16`.

- [ ] **Step 2: Chạy test xác nhận FAIL**
  - Run: `cd app/server && npx vitest run tests/integration/booking_search_flow.test.ts`
  - Expected: FAIL.

- [ ] **Step 3: Cài đặt `search`, `bookings` (gọi 5 SP + `fn_calculate_booking_quote` qua `$queryRaw`/`$executeRaw` kèm bounded retry `40P01`/`40001`), `reviews`, `reports`, và `admin/audit-logs`**

- [ ] **Step 4: Chạy test xác nhận PASS**
  - Run: `cd app/server && npx vitest run tests/integration/booking_search_flow.test.ts`
  - Expected: PASS.

---

### Task 5: Bộ Kiểm thử Tự động 18 Ca PostgreSQL Thật (`T01`–`T18`) bằng Vitest + Testcontainers (Bước 3a)

**Files:**
- Create: `app/server/tests/db/testcontainers_setup.ts`
- Create: `app/server/tests/db/t01_to_t18.test.ts`

**Interfaces:**
- Consumes: Toàn bộ `database/init/01_schema_tables.sql` – `08_seed_demo.sql` trong container PostgreSQL 18 thật khởi tạo bởi `@testcontainers/postgresql`.
- Produces: 18 ca kiểm thử tự động độc lập `T01`–`T18` khớp 1–1 bảng nghiệm thu Mục VII.2 của đề cương.

- [ ] **Step 1: Viết `testcontainers_setup.ts` khởi chạy `postgres:18-alpine`, nạp tuần tự `01_` → `08_` với `db_migrator` và cung cấp pool kết nối cho `db_migrator`, `app_rw`, `reporting_ro`**

- [ ] **Step 2: Viết đầy đủ 18 test case `T01`–`T18` trong `t01_to_t18.test.ts`**
  - Từng test case (`T01` check ngày, `T02` check tồn kho, `T03` `ON DELETE RESTRICT` & bất biến `payments`/`audit_logs`, `T04` unique, `T05` chưa duyệt/trộn khách sạn, `T06` All-or-nothing đa loại phòng, `T07` snapshot giá & policy, `T08` thanh toán chuyển quỹ, `T09` idempotency, `T10` đơn quá hạn, `T11` tác vụ hết hạn chạy 2 lần, `T12` hủy đúng hạn/trễ hạn, `T13` `EXCLUDE USING GiST` chặn chồng ngày `23P01`, `T14` chấp nhận liền kề, `T15`–`T16` trigger review & 1–1, `T17` audit JSONB, `T18` phân quyền `reporting_ro` & `app_rw`).

- [ ] **Step 3: Chạy bộ Testcontainers xác nhận cả 18 ca PASS**
  - Run: `cd app/server && npx vitest run tests/db/t01_to_t18.test.ts`
  - Expected: `18 passed (18)` trên PostgreSQL 18 container thật.

---

### Task 6: Đo Hiệu năng 100k+ Dòng (`EXPLAIN ANALYZE` Trước/Sau Index & Benchmark Redis p50/p95 DT07) (Bước 3b)

**Files:**
- Create: `database/performance/benchmark_indexes.sql`
- Create: `app/server/tests/perf/redis_benchmark.ts`
- Create: `database/performance/results.md`

**Interfaces:**
- Consumes: `database/seeds/seed_scale.sql`, `database/init/02_indexes.sql`, `GET /api/v1/hotels/search`, `POST /api/v1/bookings/hold`, `POST /api/v1/bookings/:id/pay`, `POST /api/v1/bookings/:id/cancel`.
- Produces: Bằng chứng thực nghiệm định lượng cho Chương 5 & Chương 6 báo cáo cuối kỳ.

- [ ] **Step 1: Nạp `database/seeds/seed_scale.sql` lên PostgreSQL 18 và xác nhận ≥ 100.000 `room_inventory` & ≥ 100.000 `bookings`**
  - Run: `docker compose exec -T postgres psql -U db_migrator -d hotel_ota -v ON_ERROR_STOP=1 -f /workspace/database/seeds/seed_scale.sql`
  - Expected: `total_room_inventory >= 100000` và `total_bookings >= 100000`.

- [ ] **Step 2: Viết & chạy `database/performance/benchmark_indexes.sql` đo `EXPLAIN (ANALYZE, BUFFERS)` cho `Q01`, `Q15`, `Q16` ở 2 lượt: trước khi có index (tạm drop 9 index phụ trong `02_indexes.sql`, giữ nguyên PK/UNIQUE/GiST) và sau khi tạo lại `02_indexes.sql`**
  - Run: `docker compose exec -T postgres psql -U db_migrator -d hotel_ota -f /workspace/database/performance/benchmark_indexes.sql > database/performance/explain_raw.log`
  - Expected: `Q01`, `Q15`, `Q16` giảm rõ rệt Execution Time và Shared Hit/Read Buffers sau khi bật chỉ mục.

- [ ] **Step 3: Viết & chạy `app/server/tests/perf/redis_benchmark.ts` đo p50/p95 tìm phòng khi `REDIS_ENABLED=false` vs `REDIS_ENABLED=true` (warm cache, 200 requests), đồng thời chạy kịch bản đặt phòng cuối (hold → pay → cancel) chứng minh cache tự cập nhật chính xác (DT07)**
  - Run: `cd app/server && npx tsx tests/perf/redis_benchmark.ts`
  - Expected: Bảng so sánh p50/p95 giữa tắt/bật Redis và xác nhận phòng cuối biến mất ngay sau hold/pay rồi quay lại sau cancel.

- [ ] **Step 4: Tổng hợp số liệu thực đo vào `database/performance/results.md`**

---

### Task 7: Giao diện React 3 Vai trò (`app/client`) (Bước 4)

**Files:**
- Create: `app/client/package.json`, `app/client/tsconfig.json`, `app/client/vite.config.ts`, `app/client/index.html`, `app/client/Dockerfile`
- Create: `app/client/src/api/client.ts` (Axios/Fetch wrapper gắn JWT + `Idempotency-Key` + parse `AppError`)
- Create: `app/client/src/context/AuthContext.tsx`
- Create: `app/client/src/pages/customer/*` (Tìm phòng đa tiêu chí, chi tiết khách sạn, giữ nhiều phòng + đếm ngược 15p + thanh toán mô phỏng, đơn của tôi + hủy/đánh giá)
- Create: `app/client/src/pages/partner/*` (Quản lý khách sạn/hạng phòng/phòng vật lý/lịch giá & quỹ phòng, danh sách check-in hôm nay + chọn phòng vật lý `Q19`, check-out, báo cáo công suất & thu/hoàn)
- Create: `app/client/src/pages/admin/*` (Duyệt khách sạn, quản lý cây địa điểm & tiện ích, tra cứu `audit_logs`)
- Test: `app/client/tests/smoke_build.test.ts`

**Interfaces:**
- Consumes: REST API `/api/v1/*` định nghĩa trong `2026-12-05-backend-api-design.md`.
- Produces: Giao diện trình diễn xuyên suốt luồng đặt phòng & quản trị cho đủ 3 tác nhân `CUSTOMER`, `PARTNER`, `ADMIN`.

- [ ] **Step 1: Khởi tạo Vite React + TypeScript, cấu hình proxy `/api` & routing theo 3 vai trò**
- [ ] **Step 2: Xây dựng cổng `CUSTOMER` (Search → Hold → Mock Pay → My Bookings/Cancel/Review)**
- [ ] **Step 3: Xây dựng cổng `PARTNER` (Hotels/Rooms/Inventory → Today Check-in/Check-out → Reports)**
- [ ] **Step 4: Xây dựng cổng `ADMIN` (Hotel Approval → Locations/Amenities → Audit Logs)**
- [ ] **Step 5: Kiểm tra typecheck & production build**
  - Run: `cd app/client && npm run build`
  - Expected: `vite build` thoát mã `0`, không lỗi TypeScript.

---

### Task 8: Đóng gói Toàn bộ Hệ thống Docker Compose & Tài liệu Nộp (`README.md`, `CONTRIBUTING.md`) (Bước 5)

**Files:**
- Create: `app/server/Dockerfile`, `app/server/docker-entrypoint.sh`
- Modify: `docker-compose.yml` (gồm đủ 4 service: `postgres`, `redis`, `server`, `client`)
- Create: `README.md` (hướng dẫn chạy ≤ 5 lệnh, bảng phiên bản công nghệ)
- Create: `CONTRIBUTING.md` (bảng phân công nhóm 5 thành viên & quy ước nhánh/PR)

**Interfaces:**
- Consumes: `database/init/*`, `app/server`, `app/client`.
- Produces: Hệ thống chạy 1 lệnh `docker compose up --build` trên máy sạch.

- [ ] **Step 1: Viết `app/server/Dockerfile`, `app/client/Dockerfile` và cập nhật `docker-compose.yml` đầy đủ 4 services (`postgres` → `redis` → `server` → `client`)**
- [ ] **Step 2: Viết `README.md` (≤ 5 lệnh chạy từ máy sạch, ghi link Swagger `/api-docs`, hướng dẫn chạy Testcontainers & benchmark) và `CONTRIBUTING.md`**
- [ ] **Step 3: Kiểm thử dựng sạch từ volume trống**
  - Run: `docker compose down -v && docker compose up -d --build --wait && curl -fsS http://localhost:3000/api-docs.json | head -n 5 && curl -fsS http://localhost:5173 | head -n 5`
  - Expected: Cả 4 container healthy/running, API `/api-docs.json` và React client trả HTTP `200`.

---

## Self-Review

1. **Spec coverage:** Bao phủ 100% các phần trong [2026-12-05-backend-api-design.md](../specs/2026-12-05-backend-api-design.md) và lộ trình 5 bước (Tasks 1–2 = Bước 1; Tasks 3–4 = Bước 2; Tasks 5–6 = Bước 3; Task 7 = Bước 4; Task 8 = Bước 5).
2. **Prisma constraint:** Toàn bộ kế hoạch dùng `prisma db pull` từ PostgreSQL 18 và giữ nguyên `database/init/*.sql` làm nguồn DDL/SQL nâng cao duy nhất.
3. **Type & interface consistency:** `withAuditActor`, `mapDbErrorToHttp`, `toJsonSafe`, `bumpSearchVersion`, `app_rw` role, và 5 tên SP (`sp_create_booking_hold`, `sp_confirm_booking_payment`, `sp_cancel_booking`, `sp_check_in_booking`, `sp_check_out_booking`) khớp 100% với đặc tả và file SQL hiện có.
4. **Testing & Performance coverage:** Đủ 18 ca Vitest + Testcontainers (`T01`–`T18`), benchmark `EXPLAIN (ANALYZE, BUFFERS)` trước/sau index trên `100k+` dòng cho `Q01`, `Q15`, `Q16`, và benchmark Redis p50/p95 + vô hiệu hóa phòng cuối DT07.
