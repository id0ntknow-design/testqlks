# VinaStay

PostgreSQL 18, Redis 7, Express, Prisma và React. [Đề cương 3 tác nhân](De_cuong_do_an_CSDL_Dat_phong_khach_san_3_tac_nhan.md)

## Khởi tạo database

```sh
docker compose up --build -d
docker compose logs migrate
```

Service `migrate` chạy `prisma migrate deploy` sau khi PostgreSQL sẵn sàng. Service tạo tài khoản đăng nhập từ biến môi trường và nạp dữ liệu mẫu vào database trống khi `SEED_DEMO=true`. Đặt `SEED_DEMO=false` cho database cần khởi tạo riêng. Migrations quản lý bảng, chỉ mục, view, hàm, thủ tục, trigger và quyền SQL. API dùng tài khoản `app_rw`.

## Nâng cấp database đã tạo từ bộ SQL cũ

Tạo bản sao lưu trước khi nâng cấp. Với database đã chạy thành công bộ SQL 01–07 cũ và chưa từng dùng Prisma Migrate, chạy một lần lệnh sau từ `app/server`, với `DATABASE_URL` trỏ tới database đó bằng tài khoản `db_migrator`.

```sh
npx prisma migrate resolve --applied 20261205000000_baseline
```

Sau đó chạy `docker compose run --build --rm migrate` từ thư mục gốc. Migration tiếp theo áp dụng các ràng buộc mới và giữ dữ liệu hiện có. SQL có phiên bản nằm trong [prisma/migrations](app/server/prisma/migrations).

## Kiểm thử và sao lưu

Bộ kiểm thử PostgreSQL dùng Testcontainers và tự chạy migrations, seed trước khi thử. Chạy `npm test -- tests/db/t01_to_t18.test.ts` trong `app/server` với Docker đang hoạt động.

Chạy `bash database/scripts/backup.sh` để tạo bản sao lưu. `bash database/scripts/restore.sh` khôi phục vào database kiểm chứng riêng, đối chiếu số bảng nghiệp vụ, số đơn, tổng tiền và quyền đọc của hai vai trò. Khi phục hồi sang cụm PostgreSQL khác cần tạo trước các vai trò tương ứng để khôi phục quyền trong bản sao lưu.
