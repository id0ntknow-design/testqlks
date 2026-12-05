import assert from 'node:assert/strict';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/lib/prisma.js';
import { getSearchVersion, redisClient } from '../../src/lib/redis.js';

interface LatencyStats {
  count: number;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  cacheHits: number;
  cacheMisses: number;
  itemCount: number;
}

interface SearchApiResponse {
  cache: {
    hit: boolean;
    redisEnabled: boolean;
  };
  items: Array<{
    hotelId: string;
    hotelCode: string;
    hotelName: string;
    availableRoomTypes: Array<{
      roomTypeId: string;
      code: string;
      name: string;
      minAvailableRooms: number;
      estimatedTotalAmount: number;
    }>;
  }>;
}

function addDaysIso(daysFromToday: number): string {
  const dt = new Date(Date.now() + daysFromToday * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

function roundMs(value: number): number {
  return Number(value.toFixed(3));
}

function computeStats(
  samplesMs: number[],
  cacheHits: number,
  cacheMisses: number,
  itemCount: number,
): LatencyStats {
  assert(samplesMs.length > 0, 'Expected at least 1 latency sample');
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const n = sorted.length;
  const p50Index = Math.ceil(0.5 * n) - 1;
  const p95Index = Math.ceil(0.95 * n) - 1;
  const sum = sorted.reduce((acc, v) => acc + v, 0);

  return {
    count: n,
    minMs: roundMs(sorted[0] ?? 0),
    avgMs: roundMs(sum / n),
    p50Ms: roundMs(sorted[p50Index] ?? 0),
    p95Ms: roundMs(sorted[p95Index] ?? 0),
    maxMs: roundMs(sorted[n - 1] ?? 0),
    cacheHits,
    cacheMisses,
    itemCount,
  };
}

async function httpJson<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: T; elapsedMs: number }> {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}${path}`, init);
  const body = (await res.json()) as T;
  const elapsedMs = performance.now() - t0;
  return { status: res.status, body, elapsedMs };
}

function setRedisEnabled(enabled: boolean): void {
  (env as { REDIS_ENABLED: boolean }).REDIS_ENABLED = enabled;
}

async function runSearchBenchmark(
  baseUrl: string,
  searchPath: string,
  iterations: number,
  redisEnabled: boolean,
): Promise<LatencyStats> {
  setRedisEnabled(redisEnabled);

  if (redisEnabled) {
    if (!redisClient.isReady) {
      await redisClient.connect();
    }
    await redisClient.flushDb();

    // 1 cold prime request to populate location descendants + search result in Redis
    const prime = await httpJson<SearchApiResponse>(baseUrl, searchPath);
    assert.equal(prime.status, 200);
    assert.equal(prime.body.cache.redisEnabled, true);
    assert.equal(prime.body.cache.hit, false, 'Prime search request should be a cache miss');
    assert(prime.body.items.length > 0, 'Expected seeded hotels for benchmark search');
  }

  const samples: number[] = [];
  let cacheHits = 0;
  let cacheMisses = 0;
  let lastItemCount = 0;

  for (let i = 0; i < iterations; i += 1) {
    const res = await httpJson<SearchApiResponse>(baseUrl, searchPath);
    assert.equal(res.status, 200);
    assert.equal(res.body.cache.redisEnabled, redisEnabled);

    if (redisEnabled) {
      assert.equal(res.body.cache.hit, true, `Expected cache hit at warm iteration ${i}`);
    } else {
      assert.equal(res.body.cache.hit, false, `Expected cache miss when Redis disabled at ${i}`);
    }

    if (res.body.cache.hit) cacheHits += 1;
    else cacheMisses += 1;
    lastItemCount = res.body.items.length;
    samples.push(res.elapsedMs);
  }

  return computeStats(samples, cacheHits, cacheMisses, lastItemCount);
}

async function runDt07LastRoomInvalidation(baseUrl: string): Promise<void> {
  setRedisEnabled(true);
  if (!redisClient.isReady) {
    await redisClient.connect();
  }
  await redisClient.flushDb();

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
  const checkIn = addDaysIso(40);
  const lastNight = addDaysIso(41);
  const checkOut = addDaysIso(42);

  const admin = await prisma.users.findUniqueOrThrow({
    where: { email: 'admin@hotelota.vn' },
    select: { id: true, email: true },
  });
  const adminToken = jwt.sign(
    { sub: admin.id.toString(), role: 'ADMIN', email: admin.email },
    env.JWT_SECRET,
    { expiresIn: '1h' },
  );

  const partnerReg = await httpJson<{ accessToken: string }>(baseUrl, '/api/v1/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: `perf-dt07-partner-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Perf DT07 Partner',
      phone: '0907000111',
      role: 'PARTNER',
    }),
  });
  assert.equal(partnerReg.status, 201);
  const partnerToken = partnerReg.body.accessToken;

  const custReg = await httpJson<{ accessToken: string }>(baseUrl, '/api/v1/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: `perf-dt07-cust-${suffix}@example.vn`,
      password: 'Password@123',
      fullName: 'Perf DT07 Customer',
      phone: '0917000222',
      role: 'CUSTOMER',
    }),
  });
  assert.equal(custReg.status, 201);
  const customerToken = custReg.body.accessToken;

  const vnHn = await prisma.locations.findUniqueOrThrow({
    where: { code: 'VN-HN' },
    select: { id: true },
  });
  const locCode = `PERF-${Date.now().toString().slice(-6)}`;
  const locRes = await httpJson<{ id: string }>(baseUrl, '/api/v1/admin/locations', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      parentId: vnHn.id.toString(),
      code: locCode,
      name: 'Khu vực DT07 Benchmark',
      level: 'DISTRICT',
    }),
  });
  assert.equal(locRes.status, 201);

  const profRes = await httpJson(baseUrl, '/api/v1/partner/profile', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${partnerToken}`,
    },
    body: JSON.stringify({
      businessName: `Công ty DT07 ${suffix}`,
      taxCode: `DT07TAX${Date.now()}`,
      contactPhone: '0907000111',
    }),
  });
  assert([200, 201].includes(profRes.status));

  const hotelRes = await httpJson<{ id: string }>(baseUrl, '/api/v1/partner/hotels', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${partnerToken}`,
    },
    body: JSON.stringify({
      locationId: locRes.body.id,
      code: `HTL-DT07-${Date.now().toString().slice(-6)}`,
      name: 'Khách sạn DT07 Last Room',
      address: '100 Phố Huế, Hà Nội',
      description: 'Khách sạn kiểm thử DT07 Redis invalidation',
      starRating: 4,
      amenityIds: [],
    }),
  });
  assert.equal(hotelRes.status, 201);
  const hotelId = hotelRes.body.id;

  const approveRes = await httpJson(baseUrl, `/api/v1/admin/hotels/${hotelId}/approval`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ approvalStatus: 'APPROVED', isActive: true }),
  });
  assert.equal(approveRes.status, 200);

  const policyRes = await httpJson(baseUrl, `/api/v1/partner/hotels/${hotelId}/policies`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${partnerToken}`,
    },
    body: JSON.stringify({
      name: 'Miễn phí hủy 48h',
      freeCancelHours: 48,
      penaltyPercent: 25,
      isDefault: true,
    }),
  });
  assert.equal(policyRes.status, 201);

  const rtRes = await httpJson<{ id: string }>(
    baseUrl,
    `/api/v1/partner/hotels/${hotelId}/room-types`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${partnerToken}`,
      },
      body: JSON.stringify({
        code: 'DLX',
        name: 'Deluxe Last Room',
        description: 'Hạng phòng còn 1 phòng cuối',
        maxAdults: 2,
        maxChildren: 1,
        basePrice: 1200000,
        totalRooms: 1,
      }),
    },
  );
  assert.equal(rtRes.status, 201);
  const roomTypeId = rtRes.body.id;

  // Set exact allotment = 1 for the 2 target nights [checkIn, checkOut)
  const invRes = await httpJson(baseUrl, `/api/v1/partner/room-types/${roomTypeId}/inventory`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${partnerToken}`,
    },
    body: JSON.stringify({
      from: checkIn,
      to: lastNight,
      totalAllotment: 1,
      nightlyPrice: 1200000,
      isClosed: false,
    }),
  });
  assert.equal(invRes.status, 200);

  const searchPath = `/api/v1/hotels/search?locationCode=${locCode}&checkIn=${checkIn}&checkOut=${checkOut}&guests=2&roomsNeeded=1`;

  console.log('\n=== DT07 LAST-ROOM INVALIDATION SCENARIO ===');

  // 1. Prime search cache -> miss then hit, room available = 1
  const s1 = await httpJson<SearchApiResponse>(baseUrl, searchPath);
  assert.equal(s1.status, 200);
  assert.equal(s1.body.cache.hit, false);
  assert.equal(s1.body.items.length, 1);
  assert.equal(s1.body.items[0]?.availableRoomTypes[0]?.minAvailableRooms, 1);

  const s2 = await httpJson<SearchApiResponse>(baseUrl, searchPath);
  assert.equal(s2.status, 200);
  assert.equal(s2.body.cache.hit, true);
  assert.equal(s2.body.items.length, 1);
  assert.equal(s2.body.items[0]?.availableRoomTypes[0]?.minAvailableRooms, 1);
  const verBeforeHold = Number(await getSearchVersion());
  console.log(
    `1) Prime cache: miss -> hit=true | roomsLeft=${s2.body.items[0]?.availableRoomTypes[0]?.minAvailableRooms} | searchVer=${verBeforeHold}`,
  );

  // 2. Hold last room -> version bumps, immediate search is cache miss and returns 0 hotels
  const holdRes = await httpJson<{ bookingId: string; status: string }>(
    baseUrl,
    '/api/v1/bookings/hold',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${customerToken}`,
      },
      body: JSON.stringify({
        hotelId,
        checkInDate: checkIn,
        checkOutDate: checkOut,
        guestCount: 2,
        holdMinutes: 15,
        items: [{ roomTypeId, quantity: 1 }],
      }),
    },
  );
  assert.equal(holdRes.status, 201);
  assert.equal(holdRes.body.status, 'HOLD');
  const bookingId = holdRes.body.bookingId;
  const verAfterHold = Number(await getSearchVersion());
  assert(verAfterHold > verBeforeHold, 'Search version must increment after hold');

  const sAfterHold = await httpJson<SearchApiResponse>(baseUrl, searchPath);
  assert.equal(sAfterHold.status, 200);
  assert.equal(sAfterHold.body.cache.hit, false, 'Immediate search after hold must bypass stale cache');
  assert.equal(sAfterHold.body.items.length, 0, 'Last room must disappear after hold');
  console.log(
    `2) After HOLD (bookingId=${bookingId}): searchVer=${verAfterHold} | immediateSearch cache.hit=${sAfterHold.body.cache.hit} | availableHotels=${sAfterHold.body.items.length}`,
  );

  // 3. Pay booking -> version bumps, immediate search still unavailable
  const payRes = await httpJson<{ status: string; paymentStatus: string }>(
    baseUrl,
    `/api/v1/bookings/${bookingId}/pay`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${customerToken}`,
        'idempotency-key': `dt07-pay-${suffix}`,
      },
      body: JSON.stringify({ method: 'MOCK_CARD' }),
    },
  );
  assert.equal(payRes.status, 200);
  assert.equal(payRes.body.status, 'CONFIRMED');
  const verAfterPay = Number(await getSearchVersion());
  assert(verAfterPay > verAfterHold, 'Search version must increment after pay');

  const sAfterPay = await httpJson<SearchApiResponse>(baseUrl, searchPath);
  assert.equal(sAfterPay.status, 200);
  assert.equal(sAfterPay.body.cache.hit, false);
  assert.equal(sAfterPay.body.items.length, 0, 'Last room must remain unavailable after pay');
  console.log(
    `3) After PAY (status=${payRes.body.status}): searchVer=${verAfterPay} | immediateSearch cache.hit=${sAfterPay.body.cache.hit} | availableHotels=${sAfterPay.body.items.length}`,
  );

  // 4. Cancel booking -> version bumps, immediate search shows room available again (1 left), repeat is cache hit
  const cancelRes = await httpJson<{ status: string; refundAmount: number }>(
    baseUrl,
    `/api/v1/bookings/${bookingId}/cancel`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${customerToken}`,
        'idempotency-key': `dt07-cancel-${suffix}`,
      },
      body: JSON.stringify({ reason: 'DT07 benchmark cancel last room' }),
    },
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.body.status, 'CANCELLED');
  const verAfterCancel = Number(await getSearchVersion());
  assert(verAfterCancel > verAfterPay, 'Search version must increment after cancel');

  const sAfterCancel = await httpJson<SearchApiResponse>(baseUrl, searchPath);
  assert.equal(sAfterCancel.status, 200);
  assert.equal(sAfterCancel.body.cache.hit, false, 'Immediate search after cancel must rebuild cache');
  assert.equal(sAfterCancel.body.items.length, 1, 'Last room must reappear immediately after cancel');
  assert.equal(sAfterCancel.body.items[0]?.availableRoomTypes[0]?.minAvailableRooms, 1);

  const sAfterCancelWarm = await httpJson<SearchApiResponse>(baseUrl, searchPath);
  assert.equal(sAfterCancelWarm.status, 200);
  assert.equal(sAfterCancelWarm.body.cache.hit, true, 'Repeat search after rebuild must hit cache');
  assert.equal(sAfterCancelWarm.body.items.length, 1);
  console.log(
    `4) After CANCEL (status=${cancelRes.body.status}, refund=${cancelRes.body.refundAmount}): searchVer=${verAfterCancel} | immediateSearch cache.hit=${sAfterCancel.body.cache.hit} roomsLeft=${sAfterCancel.body.items[0]?.availableRoomTypes[0]?.minAvailableRooms} | repeatSearch cache.hit=${sAfterCancelWarm.body.cache.hit}`,
  );
}

async function main(): Promise<void> {
  const app = createApp();
  const server = http.createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  try {
    const address = server.address();
    assert(address && typeof address !== 'string', 'Expected TCP server address');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const checkIn = addDaysIso(1);
    const checkOut = addDaysIso(3);
    const searchPath = `/api/v1/hotels/search?locationCode=VN-HN&checkIn=${checkIn}&checkOut=${checkOut}&guests=2&roomsNeeded=1`;
    const iterations = 200;

    console.log('=== SEARCH LATENCY BENCHMARK (200 REQUESTS) ===');
    console.log(`Target: ${searchPath}`);

    const offStats = await runSearchBenchmark(baseUrl, searchPath, iterations, false);
    const onStats = await runSearchBenchmark(baseUrl, searchPath, iterations, true);

    assert.equal(offStats.itemCount, onStats.itemCount, 'Redis ON and OFF must return identical item counts');

    console.log('\n[REDIS_ENABLED=false]', JSON.stringify(offStats));
    console.log('[REDIS_ENABLED=true ]', JSON.stringify(onStats));
    console.log(
      `Speedup: p50=${(offStats.p50Ms / onStats.p50Ms).toFixed(2)}x | p95=${(offStats.p95Ms / onStats.p95Ms).toFixed(2)}x | avg=${(offStats.avgMs / onStats.avgMs).toFixed(2)}x`,
    );

    await runDt07LastRoomInvalidation(baseUrl);
    console.log('\nBENCHMARK_OK');
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    if (redisClient.isOpen) {
      await redisClient.quit();
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('BENCHMARK_FAILED:', err);
  process.exitCode = 1;
});
