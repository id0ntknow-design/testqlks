import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/lib/prisma.js';
import { getSearchVersion, redisClient } from '../../src/lib/redis.js';

function signToken(userId: bigint, role: 'ADMIN' | 'PARTNER' | 'CUSTOMER', email: string): string {
  return jwt.sign({ sub: userId.toString(), role, email }, env.JWT_SECRET, { expiresIn: '1h' });
}

function addDaysIso(daysFromToday: number): string {
  const dt = new Date(Date.now() + daysFromToday * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

describe('Task 4 Integration: Search (Q01+Q04+Q11+Redis), 5 SP Bookings, Reviews, Reports & Audit Logs', () => {
  const app = createApp();
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;

  let adminId: bigint;
  let adminToken: string;

  let partnerAId: bigint;
  let partnerAToken: string;
  let partnerBToken: string;

  let customerAId: bigint;
  let customerAToken: string;
  let customerBToken: string;

  let districtLocationId: bigint;
  let districtLocationCode: string;
  let wifiAmenityId: bigint;
  let poolAmenityId: bigint;

  let hotelId: string;
  let roomTypeId: string;
  let room1Id: string;
  let room2Id: string;

  const checkIn1 = addDaysIso(30);
  const checkOut1 = addDaysIso(32); // 2 nights: +30, +31
  const overlapIn = addDaysIso(31);
  const overlapOut = addDaysIso(33); // overlaps +31
  const laterIn = addDaysIso(34);
  const laterOut = addDaysIso(36); // 2 nights: +34, +35

  let booking1Id: string;
  let booking1PaymentId: string;
  let booking2Id: string;
  let booking3Id: string;
  let expiredHoldBookingId: string;

  beforeAll(async () => {
    const admin = await prisma.users.findUniqueOrThrow({
      where: { email: 'admin@hotelota.vn' },
      select: { id: true, email: true },
    });
    adminId = admin.id;
    adminToken = signToken(admin.id, 'ADMIN', admin.email);

    const wifi = await prisma.amenities.findUniqueOrThrow({
      where: { code: 'FREE_WIFI' },
      select: { id: true },
    });
    wifiAmenityId = wifi.id;

    const pool = await prisma.amenities.findUniqueOrThrow({
      where: { code: 'POOL' },
      select: { id: true },
    });
    poolAmenityId = pool.id;

    // Register isolated partners & customers
    const pARes = await request(app).post('/api/v1/auth/register').send({
      email: `t4-partner-a-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Task4 Partner Alpha',
      phone: '0904111222',
      role: 'PARTNER',
    });
    expect(pARes.status).toBe(201);
    partnerAId = BigInt(pARes.body.user.id);
    partnerAToken = pARes.body.accessToken;

    const pBRes = await request(app).post('/api/v1/auth/register').send({
      email: `t4-partner-b-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Task4 Partner Beta',
      phone: '0904111333',
      role: 'PARTNER',
    });
    expect(pBRes.status).toBe(201);
    partnerBToken = pBRes.body.accessToken;

    const cARes = await request(app).post('/api/v1/auth/register').send({
      email: `t4-cust-a-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Task4 Customer Alpha',
      phone: '0914111222',
      role: 'CUSTOMER',
    });
    expect(cARes.status).toBe(201);
    customerAId = BigInt(cARes.body.user.id);
    customerAToken = cARes.body.accessToken;

    const cBRes = await request(app).post('/api/v1/auth/register').send({
      email: `t4-cust-b-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Task4 Customer Beta',
      phone: '0914111333',
      role: 'CUSTOMER',
    });
    expect(cBRes.status).toBe(201);
    customerBToken = cBRes.body.accessToken;

    // Create an isolated child district under VN-HN so Q04 recursive search from VN-HN includes it
    const vnHn = await prisma.locations.findUniqueOrThrow({
      where: { code: 'VN-HN' },
      select: { id: true },
    });
    districtLocationCode = `T4D-${Date.now().toString().slice(-6)}`;
    const locRes = await request(app)
      .post('/api/v1/admin/locations')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        parentId: vnHn.id.toString(),
        code: districtLocationCode,
        name: 'Quận Test Task 4',
        level: 'DISTRICT',
      });
    expect(locRes.status).toBe(201);
    districtLocationId = BigInt(locRes.body.id);

    // Partner profile + hotel + approval + policy + room type + 2 rooms + inventory (+30..+37)
    const profRes = await request(app)
      .post('/api/v1/partner/profile')
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({
        businessName: `Công ty Test Task4 ${suffix}`,
        taxCode: `T4TAX${Date.now()}`,
        contactPhone: '0904111222',
      });
    expect([200, 201]).toContain(profRes.status);

    const htlRes = await request(app)
      .post('/api/v1/partner/hotels')
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({
        locationId: districtLocationId.toString(),
        code: `HTL-T4-${Date.now().toString().slice(-6)}`,
        name: 'Khách sạn Test Task 4',
        address: '99 Trần Hưng Đạo, Hà Nội',
        description: 'Khách sạn phục vụ kiểm thử luồng đặt phòng Task 4',
        starRating: 4,
        amenityIds: [wifiAmenityId.toString(), poolAmenityId.toString()],
      });
    expect(htlRes.status).toBe(201);
    hotelId = htlRes.body.id;

    const appRes = await request(app)
      .patch(`/api/v1/admin/hotels/${hotelId}/approval`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ approvalStatus: 'APPROVED', isActive: true });
    expect(appRes.status).toBe(200);

    const polRes = await request(app)
      .post(`/api/v1/partner/hotels/${hotelId}/policies`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({
        name: 'Chính sách miễn phí 48h',
        freeCancelHours: 48,
        penaltyPercent: 25,
        isDefault: true,
      });
    expect(polRes.status).toBe(201);

    const rtRes = await request(app)
      .post(`/api/v1/partner/hotels/${hotelId}/room-types`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({
        code: 'DLX',
        name: 'Deluxe Task 4',
        description: 'Phòng kiểm thử',
        maxAdults: 2,
        maxChildren: 1,
        basePrice: 1000000,
        totalRooms: 2,
      });
    expect(rtRes.status).toBe(201);
    roomTypeId = rtRes.body.id;

    const r1 = await request(app)
      .post(`/api/v1/partner/room-types/${roomTypeId}/rooms`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({ roomNumber: '401', floor: 4 });
    expect(r1.status).toBe(201);
    room1Id = r1.body.id;

    const r2 = await request(app)
      .post(`/api/v1/partner/room-types/${roomTypeId}/rooms`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({ roomNumber: '402', floor: 4 });
    expect(r2.status).toBe(201);
    room2Id = r2.body.id;

    // Open inventory:
    // - [30..31] -> 1 room available (for last-room hold & DT07 search invalidation test)
    // - [32..36] -> 2 rooms available (for overlap & cancel tests)
    const inv1 = await request(app)
      .put(`/api/v1/partner/room-types/${roomTypeId}/inventory`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({
        from: checkIn1,
        to: addDaysIso(31),
        totalAllotment: 1,
        nightlyPrice: 1100000,
        isClosed: false,
      });
    expect(inv1.status).toBe(200);

    const inv2 = await request(app)
      .put(`/api/v1/partner/room-types/${roomTypeId}/inventory`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({
        from: addDaysIso(32),
        to: addDaysIso(36),
        totalAllotment: 2,
        nightlyPrice: 1200000,
        isClosed: false,
      });
    expect(inv2.status).toBe(200);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (redisClient.isReady) {
      await redisClient.quit();
    }
  });

  it('DT07 / BR14: Search Q01+Q04+Q11 warms Redis cache, then last-room hold invalidates cache and removes sold-out hotel', async () => {
    // Search by parent VN-HN (Q04 recursive includes districtLocationCode) + Q11 amenities (FREE_WIFI,POOL) + starRating=4
    const queryStr = `locationCode=VN-HN&checkIn=${checkIn1}&checkOut=${checkOut1}&guests=2&roomsNeeded=1&amenityCodes=FREE_WIFI,POOL&starRating=4`;

    const res1 = await request(app).get(`/api/v1/hotels/search?${queryStr}`);
    expect(res1.status).toBe(200);
    expect(res1.body.cache).toBeDefined();
    expect(res1.body.cache.hit).toBe(false);
    const matched1 = res1.body.items.find((h: { hotelId: string }) => h.hotelId === hotelId);
    expect(matched1).toBeDefined();
    expect(matched1.availableRoomTypes).toHaveLength(1);
    expect(matched1.availableRoomTypes[0].roomTypeId).toBe(roomTypeId);
    expect(matched1.availableRoomTypes[0].minAvailableRooms).toBe(1);
    expect(matched1.availableRoomTypes[0].estimatedTotalAmount).toBe(2200000);

    // Second search hits Redis cache (also test lowercase locationCode normalization)
    const res2 = await request(app).get(
      `/api/v1/hotels/search?locationCode=vn-hn&checkIn=${checkIn1}&checkOut=${checkOut1}&guests=2&roomsNeeded=1&amenityCodes=FREE_WIFI,POOL&starRating=4`,
    );
    expect(res2.status).toBe(200);
    if (env.REDIS_ENABLED) {
      expect(res2.body.cache.hit).toBe(true);
    }

    // A direct inventory change leaves the location cache intact.
    await prisma.room_inventory.updateMany({
      where: { room_type_id: BigInt(roomTypeId), stay_date: new Date(checkIn1) },
      data: { is_closed: true },
    });
    try {
      const closed = await request(app).get(`/api/v1/hotels/search?${queryStr}`);
      expect(closed.status).toBe(200);
      expect(closed.body.cache.hit).toBe(env.REDIS_ENABLED);
      expect(closed.body.items.some((hotel: { hotelId: string }) => hotel.hotelId === hotelId)).toBe(false);
    } finally {
      await prisma.room_inventory.updateMany({
        where: { room_type_id: BigInt(roomTypeId), stay_date: new Date(checkIn1) },
        data: { is_closed: false },
      });
    }

    // bypassCache=true bypasses Redis cache
    const bypassRes = await request(app).get(`/api/v1/hotels/search?${queryStr}&bypassCache=true`);
    expect(bypassRes.status).toBe(200);
    expect(bypassRes.body.cache.hit).toBe(false);

    // Quote check before hold
    const quoteRes = await request(app)
      .post('/api/v1/bookings/quote')
      .send({
        hotelId,
        checkInDate: checkIn1,
        checkOutDate: checkOut1,
        items: [{ roomTypeId, quantity: 1 }],
      });
    expect(quoteRes.status).toBe(200);
    expect(quoteRes.body.nights).toBe(2);
    expect(quoteRes.body.totalAmount).toBe(2200000);

    const verBeforeHold = Number(await getSearchVersion());

    // Hold the last available room
    const holdRes = await request(app)
      .post('/api/v1/bookings/hold')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        hotelId,
        checkInDate: checkIn1,
        checkOutDate: checkOut1,
        guestCount: 2,
        holdMinutes: 15,
        items: [{ roomTypeId, quantity: 1 }],
      });
    expect(holdRes.status).toBe(201);
    expect(holdRes.body.status).toBe('HOLD');
    expect(holdRes.body.totalAmount).toBe(2200000);
    expect(holdRes.body.bookingCode).toMatch(/^BK-/);
    booking1Id = holdRes.body.bookingId;

    if (env.REDIS_ENABLED) {
      const verAfterHold = Number(await getSearchVersion());
      expect(verAfterHold).toBeGreaterThan(verBeforeHold);
    }

    // Immediate re-search: cache miss AND hotel no longer has available rooms for [checkIn1, checkOut1)
    const res3 = await request(app).get(`/api/v1/hotels/search?${queryStr}`);
    expect(res3.status).toBe(200);
    expect(res3.body.cache.hit).toBe(false);
    const matched3 = res3.body.items.find((h: { hotelId: string }) => h.hotelId === hotelId);
    expect(matched3).toBeUndefined();

    // Q11 negative test: requiring SEA_VIEW (not on hotel) must exclude our hotel even on open dates
    const q11Miss = await request(app).get(
      `/api/v1/hotels/search?locationCode=${districtLocationCode}&checkIn=${laterIn}&checkOut=${laterOut}&guests=2&roomsNeeded=1&amenityCodes=FREE_WIFI,SEA_VIEW`,
    );
    expect(q11Miss.status).toBe(200);
    expect(q11Miss.body.items.find((h: { hotelId: string }) => h.hotelId === hotelId)).toBeUndefined();
  });

  it('Overbooking returns 409 Conflict (INSUFFICIENT_ROOM_INVENTORY)', async () => {
    const overbookRes = await request(app)
      .post('/api/v1/bookings/hold')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        hotelId,
        checkInDate: checkIn1,
        checkOutDate: checkOut1,
        guestCount: 2,
        holdMinutes: 15,
        items: [{ roomTypeId, quantity: 1 }],
      });
    expect(overbookRes.status).toBe(409);
    expect(overbookRes.body.error.code).toBe('INSUFFICIENT_ROOM_INVENTORY');
  });

  it('Payment enforces BR01, Idempotency-Key requirement, and idempotent replay returns same paymentId', async () => {
    // Missing Idempotency-Key -> 400
    const missingKeyRes = await request(app)
      .post(`/api/v1/bookings/${booking1Id}/pay`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ method: 'MOCK_CARD' });
    expect(missingKeyRes.status).toBe(400);
    expect(missingKeyRes.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    // Oversized Idempotency-Key (> 100 chars) -> 400 VALIDATION_ERROR
    const longKeyRes = await request(app)
      .post(`/api/v1/bookings/${booking1Id}/pay`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', 'x'.repeat(101))
      .send({ method: 'MOCK_CARD' });
    expect(longKeyRes.status).toBe(400);
    expect(longKeyRes.body.error.code).toBe('VALIDATION_ERROR');

    // BR01: other customer cannot pay -> 403
    const otherCustPay = await request(app)
      .post(`/api/v1/bookings/${booking1Id}/pay`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .set('Idempotency-Key', `pay-b1-unauth-${suffix}`)
      .send({ method: 'MOCK_CARD' });
    expect(otherCustPay.status).toBe(403);

    // Valid payment
    const idemKey = `pay-b1-${suffix}`;
    const pay1Res = await request(app)
      .post(`/api/v1/bookings/${booking1Id}/pay`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ method: 'MOCK_CARD' });
    expect(pay1Res.status).toBe(200);
    expect(pay1Res.body.status).toBe('CONFIRMED');
    expect(pay1Res.body.paymentStatus).toBe('SUCCESS');
    expect(pay1Res.body.paymentId).toBeDefined();
    booking1PaymentId = pay1Res.body.paymentId;

    // Repeated payment with same Idempotency-Key returns exact same paymentId
    const pay2Res = await request(app)
      .post(`/api/v1/bookings/${booking1Id}/pay`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ method: 'MOCK_CARD' });
    expect(pay2Res.status).toBe(200);
    expect(pay2Res.body.paymentId).toBe(booking1PaymentId);
    expect(pay2Res.body.status).toBe('CONFIRMED');
  });

  it('Review before COMPLETED fails with 400; Check-in -> Check-out -> Review succeeds; GiST 23P01 overlap returns 409 ROOM_SCHEDULE_OVERLAP', async () => {
    // Review while CONFIRMED (not COMPLETED) -> 400 REVIEW_REQUIRES_COMPLETED_BOOKING
    const earlyRevRes = await request(app)
      .post(`/api/v1/bookings/${booking1Id}/review`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ rating: 5, comment: 'Quá sớm để đánh giá' });
    expect(earlyRevRes.status).toBe(400);
    expect(earlyRevRes.body.error.code).toBe('REVIEW_REQUIRES_COMPLETED_BOOKING');

    // BR01: other partner cannot check-in booking1 -> 403
    const unauthCheckIn = await request(app)
      .post(`/api/v1/partner/bookings/${booking1Id}/check-in`)
      .set('Authorization', `Bearer ${partnerBToken}`)
      .send({ roomIds: [room1Id] });
    expect(unauthCheckIn.status).toBe(403);

    // Partner A checks in booking1 with room1
    const checkInRes = await request(app)
      .post(`/api/v1/partner/bookings/${booking1Id}/check-in`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({ roomIds: [room1Id] });
    expect(checkInRes.status).toBe(200);
    expect(checkInRes.body.status).toBe('CHECKED_IN');

    // Partner A checks out booking1 -> COMPLETED, room1.status = AVAILABLE (while booking_items.is_active_stay remains TRUE for [checkIn1, checkOut1))
    const checkOutRes = await request(app)
      .post(`/api/v1/partner/bookings/${booking1Id}/check-out`)
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(checkOutRes.status).toBe(200);
    expect(checkOutRes.body.status).toBe('COMPLETED');

    // Now test 23P01 ROOM_SCHEDULE_OVERLAP:
    // First increase allotment on +31 (day 2 of booking1) to 2 so a second booking on [overlapIn=+31, overlapOut=+33) can be held & paid
    const bumpInv = await request(app)
      .put(`/api/v1/partner/room-types/${roomTypeId}/inventory`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({
        from: overlapIn,
        to: overlapIn,
        totalAllotment: 2,
        nightlyPrice: 1100000,
        isClosed: false,
      });
    expect(bumpInv.status).toBe(200);

    const hold2Res = await request(app)
      .post('/api/v1/bookings/hold')
      .set('Authorization', `Bearer ${customerBToken}`)
      .send({
        hotelId,
        checkInDate: overlapIn,
        checkOutDate: overlapOut,
        guestCount: 2,
        holdMinutes: 15,
        items: [{ roomTypeId, quantity: 1 }],
      });
    expect(hold2Res.status).toBe(201);
    booking2Id = hold2Res.body.bookingId;

    const payB2Res = await request(app)
      .post(`/api/v1/bookings/${booking2Id}/pay`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .set('Idempotency-Key', `pay-b2-${suffix}`)
      .send({ method: 'MOCK_WALLET' });
    expect(payB2Res.status).toBe(200);

    // Same Idempotency-Key used on booking1 cannot be reused on booking2 -> 409 IDEMPOTENCY_KEY_CONFLICT
    const conflictKeyRes = await request(app)
      .post(`/api/v1/bookings/${booking2Id}/pay`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .set('Idempotency-Key', `pay-b1-${suffix}`)
      .send({ method: 'MOCK_CARD' });
    expect(conflictKeyRes.status).toBe(409);
    expect(conflictKeyRes.body.error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');

    // Attempt to check-in booking2 ([+31, +33)) using room1 (which has active stay [+30, +32)) -> 23P01 ROOM_SCHEDULE_OVERLAP!
    const overlapCheckIn = await request(app)
      .post(`/api/v1/partner/bookings/${booking2Id}/check-in`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({ roomIds: [room1Id] });
    expect(overlapCheckIn.status).toBe(409);
    expect(overlapCheckIn.body.error.code).toBe('ROOM_SCHEDULE_OVERLAP');

    // Check-in booking2 with room2 succeeds!
    const validCheckIn2 = await request(app)
      .post(`/api/v1/partner/bookings/${booking2Id}/check-in`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({ roomIds: [room2Id] });
    expect(validCheckIn2.status).toBe(200);

    // Customer A reviews completed booking1 -> 201 Created
    const revRes = await request(app)
      .post(`/api/v1/bookings/${booking1Id}/review`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ rating: 5, comment: 'Dịch vụ rất tốt!' });
    expect(revRes.status).toBe(201);
    expect(revRes.body.rating).toBe(5);

    // Duplicate review on booking1 -> 409
    const dupRevRes = await request(app)
      .post(`/api/v1/bookings/${booking1Id}/review`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ rating: 4, comment: 'Đánh giá lại' });
    expect(dupRevRes.status).toBe(409);

    // Public reviews endpoint lists the new review
    const pubReviewsRes = await request(app).get(`/api/v1/hotels/${hotelId}/reviews`);
    expect(pubReviewsRes.status).toBe(200);
    expect(pubReviewsRes.body.items.length).toBe(1);
    expect(pubReviewsRes.body.items[0].rating).toBe(5);
  });

  it('Cancel booking refunds according to policy snapshot and bumps search cache; expired holds job releases expired holds', async () => {
    // Hold & pay booking3 for [+34, +36) (> 48h away -> 100% free refund)
    const hold3Res = await request(app)
      .post('/api/v1/bookings/hold')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        hotelId,
        checkInDate: laterIn,
        checkOutDate: laterOut,
        guestCount: 2,
        holdMinutes: 15,
        items: [{ roomTypeId, quantity: 1 }],
      });
    expect(hold3Res.status).toBe(201);
    booking3Id = hold3Res.body.bookingId;

    const pay3Res = await request(app)
      .post(`/api/v1/bookings/${booking3Id}/pay`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `pay-b3-${suffix}`)
      .send({ method: 'MOCK_BANK_TRANSFER' });
    expect(pay3Res.status).toBe(200);

    const verBeforeCancel = Number(await getSearchVersion());
    const cancelRes = await request(app)
      .post(`/api/v1/bookings/${booking3Id}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reason: 'Đổi kế hoạch du lịch' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('CANCELLED');
    expect(cancelRes.body.refundAmount).toBe(2400000);

    // Bodyless POST /pay and bodyless POST /cancel (Express 5 req.body === undefined) both return 200
    const holdBodylessRes = await request(app)
      .post('/api/v1/bookings/hold')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        hotelId,
        checkInDate: laterIn,
        checkOutDate: laterOut,
        guestCount: 2,
        holdMinutes: 15,
        items: [{ roomTypeId, quantity: 1 }],
      });
    expect(holdBodylessRes.status).toBe(201);
    const bodylessBookingId = holdBodylessRes.body.bookingId;

    const bodylessPayRes = await request(app)
      .post(`/api/v1/bookings/${bodylessBookingId}/pay`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `pay-bodyless-${suffix}`);
    expect(bodylessPayRes.status).toBe(200);
    expect(bodylessPayRes.body.status).toBe('CONFIRMED');

    const bodylessCancelRes = await request(app)
      .post(`/api/v1/bookings/${bodylessBookingId}/cancel`)
      .set('Authorization', `Bearer ${customerAToken}`);
    expect(bodylessCancelRes.status).toBe(200);
    expect(bodylessCancelRes.body.status).toBe('CANCELLED');
    expect(bodylessCancelRes.body.refundAmount).toBe(2400000);

    if (env.REDIS_ENABLED) {
      const verAfterCancel = Number(await getSearchVersion());
      expect(verAfterCancel).toBeGreaterThan(verBeforeCancel);
    }

    // Hold another booking and backdate its hold_expires_at, then release via ADMIN job
    const holdExpRes = await request(app)
      .post('/api/v1/bookings/hold')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        hotelId,
        checkInDate: laterIn,
        checkOutDate: laterOut,
        guestCount: 2,
        holdMinutes: 15,
        items: [{ roomTypeId, quantity: 1 }],
      });
    expect(holdExpRes.status).toBe(201);
    expiredHoldBookingId = holdExpRes.body.bookingId;

    await prisma.bookings.update({
      where: { id: BigInt(expiredHoldBookingId) },
      data: { hold_expires_at: new Date(Date.now() - 5 * 60_000) },
    });

    // Non-admin blocked -> 403
    const nonAdminJob = await request(app)
      .post('/api/v1/admin/jobs/release-expired-holds')
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(nonAdminJob.status).toBe(403);

    const jobRes = await request(app)
      .post('/api/v1/admin/jobs/release-expired-holds')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(jobRes.status).toBe(200);
    expect(jobRes.body.releasedCount).toBeGreaterThanOrEqual(1);

    const expiredAfter = await prisma.bookings.findUniqueOrThrow({
      where: { id: BigInt(expiredHoldBookingId) },
      select: { status: true },
    });
    expect(expiredAfter.status).toBe('CANCELLED');
  });

  it('Bookings read endpoints (/bookings/me, /bookings/:id, /partner/bookings/today-checkins) enforce BR01 and omit stay_period', async () => {
    const meRes = await request(app)
      .get('/api/v1/bookings/me')
      .set('Authorization', `Bearer ${customerAToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.items.length).toBeGreaterThanOrEqual(3);
    expect(meRes.body.items.some((b: { id: string }) => b.id === booking1Id)).toBe(true);
    expect(meRes.body.items[0].items[0].stay_period).toBeUndefined();

    // Detail as owner customer
    const detailCustRes = await request(app)
      .get(`/api/v1/bookings/${booking1Id}`)
      .set('Authorization', `Bearer ${customerAToken}`);
    expect(detailCustRes.status).toBe(200);
    expect(detailCustRes.body.id).toBe(booking1Id);
    expect(detailCustRes.body.items).toHaveLength(1);
    expect(detailCustRes.body.items[0].stay_period).toBeUndefined();
    expect(detailCustRes.body.nightRates).toHaveLength(2);
    expect(detailCustRes.body.payments).toHaveLength(1);
    expect(detailCustRes.body.totalCharged).toBe(2200000);

    // Detail blocked for unrelated customer & unrelated partner (BR01)
    const detailUnauthCust = await request(app)
      .get(`/api/v1/bookings/${booking1Id}`)
      .set('Authorization', `Bearer ${customerBToken}`);
    expect(detailUnauthCust.status).toBe(403);

    const detailUnauthPartner = await request(app)
      .get(`/api/v1/bookings/${booking1Id}`)
      .set('Authorization', `Bearer ${partnerBToken}`);
    expect(detailUnauthPartner.status).toBe(403);

    // Detail allowed for hotel owner partner and admin
    const detailPartner = await request(app)
      .get(`/api/v1/bookings/${booking1Id}`)
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(detailPartner.status).toBe(200);

    // Today check-ins (Q16):
    // 1) Create a CONFIRMED booking for PostgreSQL CURRENT_DATE on our test hotel and verify default Q16 returns it for Partner A
    const dbDates = await prisma.$queryRaw<Array<{ today_str: string; tomorrow_str: string }>>`
      SELECT TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD') AS today_str,
             TO_CHAR(CURRENT_DATE + 1, 'YYYY-MM-DD') AS tomorrow_str
    `;
    const dbToday = dbDates[0]!.today_str;
    const dbTomorrow = dbDates[0]!.tomorrow_str;

    const todayInvRes = await request(app)
      .put(`/api/v1/partner/room-types/${roomTypeId}/inventory`)
      .set('Authorization', `Bearer ${partnerAToken}`)
      .send({
        from: dbToday,
        to: dbTomorrow,
        totalAllotment: 2,
        nightlyPrice: 1200000,
        isClosed: false,
      });
    expect(todayInvRes.status).toBe(200);

    const todayHoldRes = await request(app)
      .post('/api/v1/bookings/hold')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        hotelId,
        checkInDate: dbToday,
        checkOutDate: dbTomorrow,
        guestCount: 2,
        holdMinutes: 15,
        items: [{ roomTypeId, quantity: 1 }],
      });
    expect(todayHoldRes.status).toBe(201);
    const todayBookingId = todayHoldRes.body.bookingId;

    const todayPayRes = await request(app)
      .post(`/api/v1/bookings/${todayBookingId}/pay`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `pay-today-${suffix}`)
      .send({ method: 'MOCK_CARD' });
    expect(todayPayRes.status).toBe(200);

    const partnerATodayRes = await request(app)
      .get('/api/v1/partner/bookings/today-checkins')
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(partnerATodayRes.status).toBe(200);
    expect(
      partnerATodayRes.body.items.some((b: { bookingId: string }) => b.bookingId === todayBookingId),
    ).toBe(true);

    // BR01: Partner B does not see Partner A's check-in
    const partnerBTodayRes = await request(app)
      .get('/api/v1/partner/bookings/today-checkins')
      .set('Authorization', `Bearer ${partnerBToken}`);
    expect(partnerBTodayRes.status).toBe(200);
    expect(
      partnerBTodayRes.body.items.some((b: { bookingId: string }) => b.bookingId === todayBookingId),
    ).toBe(false);

    // 2) Verify seeded BK-DEMO-CNF04 for doitac.hanoi@hotelota.vn on its exact check_in_date
    const cnf04 = await prisma.bookings.findUniqueOrThrow({
      where: { booking_code: 'BK-DEMO-CNF04' },
      select: { check_in_date: true },
    });
    const cnf04Date = cnf04.check_in_date.toISOString().slice(0, 10);
    const hnPartner = await prisma.users.findUniqueOrThrow({
      where: { email: 'doitac.hanoi@hotelota.vn' },
      select: { id: true, email: true },
    });
    const hnPartnerToken = signToken(hnPartner.id, 'PARTNER', hnPartner.email);

    const todayRes = await request(app)
      .get(`/api/v1/partner/bookings/today-checkins?date=${cnf04Date}`)
      .set('Authorization', `Bearer ${hnPartnerToken}`);
    expect(todayRes.status).toBe(200);
    expect(
      todayRes.body.items.some((b: { bookingCode: string }) => b.bookingCode === 'BK-DEMO-CNF04'),
    ).toBe(true);

    // 3) Partner bookings list (`GET /api/v1/partner/bookings`, BR01 enforced, omits stay_period)
    const partnerBookingsRes = await request(app)
      .get(`/api/v1/partner/bookings?hotelId=${hotelId}`)
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(partnerBookingsRes.status).toBe(200);
    expect(partnerBookingsRes.body.items.some((b: { id: string }) => b.id === booking1Id)).toBe(true);
    expect(partnerBookingsRes.body.items[0].items[0].stay_period).toBeUndefined();

    const forbiddenPartnerListRes = await request(app)
      .get(`/api/v1/partner/bookings?hotelId=${hotelId}`)
      .set('Authorization', `Bearer ${partnerBToken}`);
    expect(forbiddenPartnerListRes.status).toBe(403);

    // 4) Seeded demo accounts login via Demo@123456
    for (const demo of [
      { email: 'an.nguyen@example.vn', role: 'CUSTOMER' },
      { email: 'doitac.hanoi@hotelota.vn', role: 'PARTNER' },
      { email: 'admin@hotelota.vn', role: 'ADMIN' },
    ]) {
      const loginRes = await request(app).post('/api/v1/auth/login').send({
        email: demo.email,
        password: env.DEMO_SEED_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.user.role).toBe(demo.role);
    }
  });

  it('Partner reports (occupancy, payments, overview) read Views & Q08/Q09/Q10/Q13/Q14/Q17 scoped by BR01, and Admin audit-logs returns Q20 logs', async () => {
    const occRes = await request(app)
      .get('/api/v1/partner/reports/occupancy')
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(occRes.status).toBe(200);
    expect(Array.isArray(occRes.body.dailyOccupancy)).toBe(true);
    expect(occRes.body.dailyOccupancy.length).toBeGreaterThan(0);
    expect(
      occRes.body.dailyOccupancy.every((row: { hotelId: string }) => row.hotelId === hotelId),
    ).toBe(true);
    expect(Array.isArray(occRes.body.soldOutRoomTypes)).toBe(true);

    const payRepRes = await request(app)
      .get('/api/v1/partner/reports/payments')
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(payRepRes.status).toBe(200);
    expect(payRepRes.body.hotelSummaries).toHaveLength(1);
    expect(payRepRes.body.hotelSummaries[0].hotelId).toBe(hotelId);
    expect(payRepRes.body.hotelSummaries[0].totalCharged).toBeGreaterThanOrEqual(7000000);
    expect(payRepRes.body.hotelSummaries[0].totalRefunded).toBe(4800000);
    expect(payRepRes.body.hotelSummaries[0].netCollected).toBeGreaterThanOrEqual(2200000);
    expect(Array.isArray(payRepRes.body.monthlyBreakdown)).toBe(true);
    expect(Array.isArray(payRepRes.body.dailyCumulative)).toBe(true);

    const overviewRes = await request(app)
      .get('/api/v1/partner/reports/overview')
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.cancellationStats.length).toBeGreaterThanOrEqual(1);
    expect(overviewRes.body.monthlyOccupancy.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(overviewRes.body.unreviewedCompletedBookings)).toBe(true);

    // BR01: Partner B querying Partner A's hotelId in reports gets 403
    const forbiddenReport = await request(app)
      .get(`/api/v1/partner/reports/payments?hotelId=${hotelId}`)
      .set('Authorization', `Bearer ${partnerBToken}`);
    expect(forbiddenReport.status).toBe(403);

    // Admin audit logs (non-admin blocked, admin gets filtered logs)
    const unauthAudit = await request(app)
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', `Bearer ${partnerAToken}`);
    expect(unauthAudit.status).toBe(403);

    const auditBookingsRes = await request(app)
      .get(`/api/v1/admin/audit-logs?entityType=bookings&entityId=${booking1Id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditBookingsRes.status).toBe(200);
    expect(auditBookingsRes.body.items.length).toBeGreaterThanOrEqual(3); // INSERT(HOLD) + CONFIRMED + CHECKED_IN + COMPLETED
    expect(auditBookingsRes.body.items.every((row: { entityId: string }) => row.entityId === booking1Id)).toBe(true);
    expect(auditBookingsRes.body.items.some((row: { actorId: string | null }) => row.actorId === customerAId.toString())).toBe(true);
    expect(auditBookingsRes.body.items.some((row: { actorId: string | null }) => row.actorId === partnerAId.toString())).toBe(true);

    const auditHotelRes = await request(app)
      .get(`/api/v1/admin/audit-logs?entityType=hotels&entityId=${hotelId}&actorId=${adminId.toString()}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditHotelRes.status).toBe(200);
    expect(auditHotelRes.body.items.length).toBeGreaterThanOrEqual(1);

    // Audit logs reject invalid/rolled-over dates and reversed ranges with 400 VALIDATION_ERROR
    const invalidAuditDate1 = await request(app)
      .get('/api/v1/admin/audit-logs?from=2026-02-31')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(invalidAuditDate1.status).toBe(400);
    expect(invalidAuditDate1.body.error.code).toBe('VALIDATION_ERROR');

    const invalidAuditDate2 = await request(app)
      .get('/api/v1/admin/audit-logs?from=5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(invalidAuditDate2.status).toBe(400);
    expect(invalidAuditDate2.body.error.code).toBe('VALIDATION_ERROR');

    const invalidAuditRange = await request(app)
      .get('/api/v1/admin/audit-logs?from=2026-12-10&to=2026-12-05')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(invalidAuditRange.status).toBe(400);
    expect(invalidAuditRange.body.error.code).toBe('VALIDATION_ERROR');

    // OpenAPI spec documents Task 4 endpoints
    const openApiRes = await request(app).get('/api-docs.json');
    expect(openApiRes.status).toBe(200);
    expect(openApiRes.body.paths['/api/v1/hotels/search']).toBeDefined();
    expect(openApiRes.body.paths['/api/v1/bookings/hold']).toBeDefined();
    expect(openApiRes.body.paths['/api/v1/partner/reports/overview']).toBeDefined();
    expect(openApiRes.body.paths['/api/v1/admin/audit-logs']).toBeDefined();
  });
});
