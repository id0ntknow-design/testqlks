import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/lib/prisma.js';
import { getSearchVersion, redisClient } from '../../src/lib/redis.js';

function signAdminToken(userId: bigint, email: string): string {
  return jwt.sign(
    { sub: userId.toString(), role: 'ADMIN', email },
    env.JWT_SECRET,
    { expiresIn: '1h' },
  );
}

function addDaysIso(daysFromToday: number): string {
  const dt = new Date(Date.now() + daysFromToday * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

describe('Task 3 Integration: Catalog, Hotels, Policies, Rooms & room_inventory', () => {
  const app = createApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;

  let adminId: bigint;
  let adminToken: string;
  let partnerAToken: string;
  let partnerAId: bigint;
  let partnerBToken: string;
  let customerId: bigint;
  let customerToken: string;

  let vnHnLocationId: bigint;
  let createdLocationId: bigint;
  let createdAmenityId: bigint;
  let hotelAId: string;
  let policyDefaultId: string;
  let roomTypeId: string;
  let extraRoomId: string;

  beforeAll(async () => {
    const admin = await prisma.users.findUniqueOrThrow({
      where: { email: 'admin@hotelota.vn' },
      select: { id: true, email: true },
    });
    adminId = admin.id;
    adminToken = signAdminToken(admin.id, admin.email);

    const hanoi = await prisma.locations.findUniqueOrThrow({
      where: { code: 'VN-HN' },
      select: { id: true },
    });
    vnHnLocationId = hanoi.id;

    const pARes = await request(app).post('/api/v1/auth/register').send({
      email: `partner-a-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Partner Alpha',
      phone: '0901112233',
      role: 'PARTNER',
    });
    expect(pARes.status).toBe(201);
    partnerAToken = pARes.body.accessToken;
    partnerAId = BigInt(pARes.body.user.id);

    const pBRes = await request(app).post('/api/v1/auth/register').send({
      email: `partner-b-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Partner Beta',
      phone: '0902223344',
      role: 'PARTNER',
    });
    expect(pBRes.status).toBe(201);
    partnerBToken = pBRes.body.accessToken;

    const custRes = await request(app).post('/api/v1/auth/register').send({
      email: `cust-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Customer Tester',
      phone: '0903334455',
      role: 'CUSTOMER',
    });
    expect(custRes.status).toBe(201);
    customerToken = custRes.body.accessToken;
    customerId = BigInt(custRes.body.user.id);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (redisClient.isReady) {
      await redisClient.quit();
    }
  });

  describe('Catalog endpoints & Redis cache invalidation', () => {
    it('GET /api/v1/locations/tree returns 4-tier hierarchy and caches in Redis', async () => {
      const res1 = await request(app).get('/api/v1/locations/tree');
      expect(res1.status).toBe(200);
      expect(Array.isArray(res1.body.items)).toBe(true);
      expect(res1.body.items.length).toBeGreaterThan(0);

      const vn = res1.body.items.find((n: { code: string }) => n.code === 'VN');
      expect(vn).toBeDefined();
      expect(vn.level).toBe('COUNTRY');
      expect(Array.isArray(vn.children)).toBe(true);

      const res2 = await request(app).get('/api/v1/locations/tree');
      expect(res2.status).toBe(200);
      if (env.REDIS_ENABLED) {
        expect(res2.body.cache?.hit).toBe(true);
      }
    });

    it('POST & PATCH /api/v1/admin/locations require ADMIN, validate parentId, and invalidate Redis', async () => {
      const forbidden = await request(app)
        .post('/api/v1/admin/locations')
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          parentId: vnHnLocationId.toString(),
          code: `VN-HN-TST-${suffix}`.slice(0, 50),
          name: 'Khu test',
          level: 'DISTRICT',
        });
      expect(forbidden.status).toBe(403);

      const locCode = `TST-D-${Date.now().toString().slice(-6)}`;
      const verBefore = Number(await getSearchVersion());

      const createRes = await request(app)
        .post('/api/v1/admin/locations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          parentId: vnHnLocationId.toString(),
          code: locCode,
          name: 'Quận Test SDD',
          level: 'DISTRICT',
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.code).toBe(locCode);
      createdLocationId = BigInt(createRes.body.id);

      if (env.REDIS_ENABLED) {
        const verAfter = Number(await getSearchVersion());
        expect(verAfter).toBeGreaterThan(verBefore);
      }

      // Self-parent must be rejected
      const selfParentRes = await request(app)
        .patch(`/api/v1/admin/locations/${createdLocationId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ parentId: createdLocationId.toString() });
      expect(selfParentRes.status).toBe(400);

      const patchRes = await request(app)
        .patch(`/api/v1/admin/locations/${createdLocationId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Quận Test SDD Updated' });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.name).toBe('Quận Test SDD Updated');

      // Re-reading tree reflects newly created location
      const treeRes = await request(app).get('/api/v1/locations/tree');
      expect(treeRes.status).toBe(200);
      const vn = treeRes.body.items.find((n: { code: string }) => n.code === 'VN');
      const hn = vn.children.find((n: { code: string }) => n.code === 'VN-HN');
      expect(hn.children.some((n: { code: string }) => n.code === locCode)).toBe(true);
    });

    it('GET /api/v1/amenities & ADMIN POST/PATCH /api/v1/admin/amenities work and invalidate cache', async () => {
      const listRes1 = await request(app).get('/api/v1/amenities');
      expect(listRes1.status).toBe(200);
      expect(Array.isArray(listRes1.body.items)).toBe(true);
      expect(listRes1.body.items.length).toBeGreaterThanOrEqual(8);

      const amCode = `SPA_${Date.now().toString().slice(-6)}`;
      const createRes = await request(app)
        .post('/api/v1/admin/amenities')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: amCode,
          name: 'Spa thư giãn',
          category: 'WELLNESS',
        });
      expect(createRes.status).toBe(201);
      createdAmenityId = BigInt(createRes.body.id);

      const patchRes = await request(app)
        .patch(`/api/v1/admin/amenities/${createdAmenityId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Spa cao cấp' });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.name).toBe('Spa cao cấp');

      const listRes2 = await request(app).get('/api/v1/amenities');
      expect(listRes2.status).toBe(200);
      expect(
        listRes2.body.items.some((a: { code: string; name: string }) => a.code === amCode && a.name === 'Spa cao cấp'),
      ).toBe(true);
    });
  });

  describe('Partner profile, Hotel creation, BR01 ownership & ADMIN approval audit_logs', () => {
    it('PARTNER creates profile, creates PENDING hotel, and records INSERT audit_log with actor_id', async () => {
      const profileRes = await request(app)
        .post('/api/v1/partner/profile')
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          businessName: `Khách sạn Alpha ${suffix}`,
          taxCode: `TAX${Date.now()}`,
          contactPhone: '0901112233',
        });
      expect([200, 201]).toContain(profileRes.status);
      expect(profileRes.body.userId).toBe(partnerAId.toString());

      const hotelCode = `HTL-TST-${Date.now().toString().slice(-6)}`;
      const createHotelRes = await request(app)
        .post('/api/v1/partner/hotels')
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          locationId: vnHnLocationId.toString(),
          code: hotelCode,
          name: 'Khách sạn Test SDD Hà Nội',
          address: '100 Phố Huế, Hai Bà Trưng, Hà Nội',
          description: 'Khách sạn thử nghiệm tích hợp Task 3',
          starRating: 4,
          amenityIds: [createdAmenityId.toString()],
        });
      expect(createHotelRes.status).toBe(201);
      expect(createHotelRes.body.approvalStatus).toBe('PENDING');
      hotelAId = createHotelRes.body.id;

      // PENDING hotel must NOT be exposed publicly via v_public_hotel_listings
      const publicPendingRes = await request(app).get(`/api/v1/hotels/${hotelAId}`);
      expect(publicPendingRes.status).toBe(404);

      // trg_audit_log_hotels must record actor_id = partnerAId
      const insertAudit = await prisma.audit_logs.findFirst({
        where: {
          entity_type: 'hotels',
          entity_id: hotelAId,
          action: 'INSERT',
        },
        orderBy: { id: 'desc' },
      });
      expect(insertAudit).not.toBeNull();
      expect(insertAudit?.actor_id).toBe(partnerAId);

      // Partner lists own hotels
      const partnerListRes = await request(app)
        .get('/api/v1/partner/hotels')
        .set('Authorization', `Bearer ${partnerAToken}`);
      expect(partnerListRes.status).toBe(200);
      expect(partnerListRes.body.items.some((h: { id: string }) => h.id === hotelAId)).toBe(true);
    });

    it('BR01: blocks another partner from modifying hotelA or its sub-resources (403)', async () => {
      const patchRes = await request(app)
        .patch(`/api/v1/partner/hotels/${hotelAId}`)
        .set('Authorization', `Bearer ${partnerBToken}`)
        .send({ name: 'Hijacked Name' });
      expect(patchRes.status).toBe(403);
      expect(patchRes.body.error.code).toBe('FORBIDDEN');

      const policyRes = await request(app)
        .post(`/api/v1/partner/hotels/${hotelAId}/policies`)
        .set('Authorization', `Bearer ${partnerBToken}`)
        .send({
          name: 'Unauthorized Policy',
          freeCancelHours: 24,
          penaltyPercent: 50,
          isDefault: true,
        });
      expect(policyRes.status).toBe(403);

      // Customer role also blocked
      const customerBlocked = await request(app)
        .patch(`/api/v1/partner/hotels/${hotelAId}`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ name: 'Customer Hack' });
      expect(customerBlocked.status).toBe(403);
    });

    it('ADMIN approves hotelA, writes audit_logs with actor_id, and makes public detail visible without partner PII', async () => {
      const adminListRes = await request(app)
        .get('/api/v1/admin/hotels?approvalStatus=PENDING')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminListRes.status).toBe(200);
      expect(adminListRes.body.items.some((h: { id: string }) => h.id === hotelAId)).toBe(true);

      const approveRes = await request(app)
        .patch(`/api/v1/admin/hotels/${hotelAId}/approval`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ approvalStatus: 'APPROVED', isActive: true });
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.approvalStatus).toBe('APPROVED');

      const approvalAudit = await prisma.audit_logs.findFirst({
        where: {
          entity_type: 'hotels',
          entity_id: hotelAId,
          action: 'UPDATE',
        },
        orderBy: { id: 'desc' },
      });
      expect(approvalAudit).not.toBeNull();
      expect(approvalAudit?.actor_id).toBe(adminId);
      expect((approvalAudit?.old_data as Record<string, unknown>)?.approval_status).toBe('PENDING');
      expect((approvalAudit?.new_data as Record<string, unknown>)?.approval_status).toBe('APPROVED');

      // Public hotel detail reads v_public_hotel_listings and hides partner info
      const publicRes = await request(app).get(`/api/v1/hotels/${hotelAId}`);
      expect(publicRes.status).toBe(200);
      expect(publicRes.body.hotelId).toBe(hotelAId);
      expect(publicRes.body.partnerId).toBeUndefined();
      expect(publicRes.body.taxCode).toBeUndefined();
      expect(publicRes.body.contactPhone).toBeUndefined();

      if (env.REDIS_ENABLED) {
        const cachedRaw = await redisClient.get(`ota:v1:hotel:public:${hotelAId}`);
        expect(cachedRaw).not.toBeNull();

        const publicHitRes = await request(app).get(`/api/v1/hotels/${hotelAId}`);
        expect(publicHitRes.status).toBe(200);
        expect(publicHitRes.body.cache?.hit).toBe(true);

        // Partner update invalidates ota:v1:hotel:public:{hotelAId}
        const updateHotelRes = await request(app)
          .patch(`/api/v1/partner/hotels/${hotelAId}`)
          .set('Authorization', `Bearer ${partnerAToken}`)
          .send({ description: 'Mô tả cập nhật mới' });
        expect(updateHotelRes.status).toBe(200);
        const afterInvalidate = await redisClient.get(`ota:v1:hotel:public:${hotelAId}`);
        expect(afterInvalidate).toBeNull();
      }

      const openApiRes = await request(app).get('/api-docs.json');
      expect(openApiRes.status).toBe(200);
      expect(openApiRes.body.paths['/api/v1/locations/tree']).toBeDefined();
      expect(openApiRes.body.paths['/api/v1/partner/room-types/{roomTypeId}/inventory']).toBeDefined();
    });
  });

  describe('Policies, Room Types, Physical Rooms (Q19), and room_inventory (BR06)', () => {
    it('PARTNER creates policies (enforcing single default), room type, physical rooms, and deletes unused room', async () => {
      const pol1Res = await request(app)
        .post(`/api/v1/partner/hotels/${hotelAId}/policies`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          name: 'Chính sách linh hoạt 48h',
          freeCancelHours: 48,
          penaltyPercent: 25,
          isDefault: true,
        });
      expect(pol1Res.status).toBe(201);
      expect(pol1Res.body.isDefault).toBe(true);

      const pol2Res = await request(app)
        .post(`/api/v1/partner/hotels/${hotelAId}/policies`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          name: 'Chính sách tiêu chuẩn 24h',
          freeCancelHours: 24,
          penaltyPercent: 50,
          isDefault: true,
        });
      expect(pol2Res.status).toBe(201);
      policyDefaultId = pol2Res.body.id;

      const patchPolRes = await request(app)
        .patch(`/api/v1/partner/hotels/${hotelAId}/policies/${policyDefaultId}`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({ penaltyPercent: 30 });
      expect(patchPolRes.status).toBe(200);
      expect(patchPolRes.body.penaltyPercent).toBe(30);

      const rtRes = await request(app)
        .post(`/api/v1/partner/hotels/${hotelAId}/room-types`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          code: 'DLX',
          name: 'Deluxe Test Room',
          description: '35m2',
          maxAdults: 2,
          maxChildren: 1,
          basePrice: 1200000,
          totalRooms: 4,
        });
      expect(rtRes.status).toBe(201);
      roomTypeId = rtRes.body.id;

      const patchRtRes = await request(app)
        .patch(`/api/v1/partner/hotels/${hotelAId}/room-types/${roomTypeId}`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({ basePrice: 1300000 });
      expect(patchRtRes.status).toBe(200);
      expect(patchRtRes.body.basePrice).toBe(1300000);

      // Create physical rooms
      const r1 = await request(app)
        .post(`/api/v1/partner/room-types/${roomTypeId}/rooms`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({ roomNumber: '101', floor: 1 });
      expect(r1.status).toBe(201);

      const r2 = await request(app)
        .post(`/api/v1/partner/room-types/${roomTypeId}/rooms`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({ roomNumber: '102', floor: 1 });
      expect(r2.status).toBe(201);

      const r3 = await request(app)
        .post(`/api/v1/partner/room-types/${roomTypeId}/rooms`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({ roomNumber: '103', floor: 1 });
      expect(r3.status).toBe(201);
      extraRoomId = r3.body.id;

      // Put 102 in MAINTENANCE -> excluded by Q19 available-rooms
      const maintRes = await request(app)
        .patch(`/api/v1/partner/room-types/${roomTypeId}/rooms/${r2.body.id}`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({ status: 'MAINTENANCE' });
      expect(maintRes.status).toBe(200);
      expect(maintRes.body.status).toBe('MAINTENANCE');

      const availRes = await request(app)
        .get(
          `/api/v1/partner/room-types/${roomTypeId}/available-rooms?checkIn=${addDaysIso(10)}&checkOut=${addDaysIso(12)}`,
        )
        .set('Authorization', `Bearer ${partnerAToken}`);
      expect(availRes.status).toBe(200);
      const availNums = availRes.body.items.map((r: { roomNumber: string }) => r.roomNumber);
      expect(availNums).toContain('101');
      expect(availNums).toContain('103');
      expect(availNums).not.toContain('102');

      // Delete unused room 103
      const delRes = await request(app)
        .delete(`/api/v1/partner/room-types/${roomTypeId}/rooms/${extraRoomId}`)
        .set('Authorization', `Bearer ${partnerAToken}`);
      expect(delRes.status).toBe(200);
    });

    it('Q19 excludes rooms with overlapping active stays on seeded HTL-HCM-01', async () => {
      const hcmHotel = await prisma.hotels.findUniqueOrThrow({
        where: { code: 'HTL-HCM-01' },
        select: { id: true, partner_id: true },
      });
      const hcmRt = await prisma.room_types.findFirstOrThrow({
        where: { hotel_id: hcmHotel.id, code: 'DLX' },
        select: { id: true },
      });
      const hcmPartner = await prisma.users.findUniqueOrThrow({
        where: { id: hcmHotel.partner_id },
        select: { id: true, email: true },
      });
      const hcmPartnerToken = jwt.sign(
        { sub: hcmPartner.id.toString(), role: 'PARTNER', email: hcmPartner.email },
        env.JWT_SECRET,
        { expiresIn: '1h' },
      );

      // BK-DEMO-CKI03 holds DLX-01 as active_stay; read its exact dates from DB so test is date-independent
      const ckiBooking = await prisma.bookings.findUniqueOrThrow({
        where: { booking_code: 'BK-DEMO-CKI03' },
        select: { check_in_date: true, check_out_date: true },
      });
      const ckiStart = ckiBooking.check_in_date.toISOString().slice(0, 10);
      const ckiEnd = ckiBooking.check_out_date.toISOString().slice(0, 10);
      const adjacentEnd = new Date(ckiBooking.check_out_date.getTime() + 2 * 86_400_000)
        .toISOString()
        .slice(0, 10);

      const overlapRes = await request(app)
        .get(
          `/api/v1/partner/room-types/${hcmRt.id.toString()}/available-rooms?checkIn=${ckiStart}&checkOut=${ckiEnd}`,
        )
        .set('Authorization', `Bearer ${hcmPartnerToken}`);
      expect(overlapRes.status).toBe(200);
      const overlapNums = overlapRes.body.items.map((r: { roomNumber: string }) => r.roomNumber);
      expect(overlapNums).not.toContain('DLX-01');
      expect(overlapNums).toContain('DLX-02');

      // Adjacent period [ckiEnd, ckiEnd + 2) does NOT overlap -> DLX-01 IS available
      const adjacentRes = await request(app)
        .get(
          `/api/v1/partner/room-types/${hcmRt.id.toString()}/available-rooms?checkIn=${ckiEnd}&checkOut=${adjacentEnd}`,
        )
        .set('Authorization', `Bearer ${hcmPartnerToken}`);
      expect(adjacentRes.status).toBe(200);
      const adjacentNums = adjacentRes.body.items.map((r: { roomNumber: string }) => r.roomNumber);
      expect(adjacentNums).toContain('DLX-01');

      // Referenced room DLX-01 cannot be deleted (ON DELETE RESTRICT -> 409 REFERENCED_RECORD_IN_USE)
      const hcmRoomDlx01 = await prisma.rooms.findFirstOrThrow({
        where: { room_type_id: hcmRt.id, room_number: 'DLX-01' },
        select: { id: true },
      });
      const delReferencedRes = await request(app)
        .delete(`/api/v1/partner/room-types/${hcmRt.id.toString()}/rooms/${hcmRoomDlx01.id.toString()}`)
        .set('Authorization', `Bearer ${hcmPartnerToken}`);
      expect(delReferencedRes.status).toBe(409);
      expect(delReferencedRes.body.error.code).toBe('REFERENCED_RECORD_IN_USE');
    });

    it('BR06: bulk upserts room_inventory and rejects totalAllotment < bookedCount + heldCount', async () => {
      const dFrom = addDaysIso(20);
      const dTo = addDaysIso(22);

      // Open 4 rooms for 3 nights
      const upsertRes = await request(app)
        .put(`/api/v1/partner/room-types/${roomTypeId}/inventory`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          from: dFrom,
          to: dTo,
          totalAllotment: 4,
          nightlyPrice: 1300000,
          isClosed: false,
        });
      expect(upsertRes.status).toBe(200);
      expect(upsertRes.body.items).toHaveLength(3);

      const getInvRes = await request(app)
        .get(`/api/v1/partner/room-types/${roomTypeId}/inventory?from=${dFrom}&to=${dTo}`)
        .set('Authorization', `Bearer ${partnerAToken}`);
      expect(getInvRes.status).toBe(200);
      expect(getInvRes.body.items).toHaveLength(3);
      expect(getInvRes.body.items[0].totalAllotment).toBe(4);

      // Hold 2 rooms for [dFrom, dTo) using sp_create_booking_hold so held_count = 2
      const itemsJson = JSON.stringify([{ room_type_id: Number(roomTypeId), quantity: 2 }]);
      const holdRows = await prisma.$queryRaw<Array<{ p_booking_id: bigint; p_booking_code: string }>>`
        CALL sp_create_booking_hold(
          ${customerId}::bigint,
          ${BigInt(hotelAId)}::bigint,
          ${itemsJson}::jsonb,
          ${dFrom}::date,
          ${dTo}::date,
          ${2}::smallint,
          ${15}::int,
          NULL::bigint,
          NULL::varchar
        )
      `;
      const bookingId = holdRows[0]?.p_booking_id;
      expect(bookingId).toBeDefined();

      // Now held_count = 2 on dFrom and dFrom+1. Attempting to lower totalAllotment to 1 MUST fail (400 or 409)
      const invalidReduceRes = await request(app)
        .put(`/api/v1/partner/room-types/${roomTypeId}/inventory`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          from: dFrom,
          to: dTo,
          totalAllotment: 1,
          nightlyPrice: 1300000,
          isClosed: false,
        });
      expect([400, 409]).toContain(invalidReduceRes.status);
      expect(['CHECK_CONSTRAINT_VIOLATION', 'INVENTORY_CAPACITY_VIOLATION']).toContain(
        invalidReduceRes.body.error.code,
      );

      // Verify transaction rolled back completely (even the 3rd night dTo stayed at 4!)
      const verifyAfterFail = await request(app)
        .get(`/api/v1/partner/room-types/${roomTypeId}/inventory?from=${dFrom}&to=${dTo}`)
        .set('Authorization', `Bearer ${partnerAToken}`);
      expect(verifyAfterFail.status).toBe(200);
      for (const row of verifyAfterFail.body.items) {
        expect(row.totalAllotment).toBe(4);
      }

      // Lowering totalAllotment to 2 (= booked_count + held_count) succeeds
      const exactReduceRes = await request(app)
        .put(`/api/v1/partner/room-types/${roomTypeId}/inventory`)
        .set('Authorization', `Bearer ${partnerAToken}`)
        .send({
          from: dFrom,
          to: dTo,
          totalAllotment: 2,
          nightlyPrice: 1350000,
          isClosed: false,
        });
      expect(exactReduceRes.status).toBe(200);
      expect(exactReduceRes.body.items[0].totalAllotment).toBe(2);

      // Clean up the test hold via sp_cancel_booking so held_count returns to 0
      await prisma.$queryRaw`
        CALL sp_cancel_booking(
          ${bookingId}::bigint,
          ${customerId}::bigint,
          'Test cleanup'::text,
          ${`cancel-cleanup-${suffix}`}::varchar,
          NULL::numeric
        )
      `;
    });
  });
});
