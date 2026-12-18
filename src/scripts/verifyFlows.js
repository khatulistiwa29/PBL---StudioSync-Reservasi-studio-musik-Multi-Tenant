/**
 * End-to-End API Flow Verification Script for StudioSync
 * Tests: health check, public studios, tenant profile, customer login,
 * booking creation, double-booking 409 conflict, admin confirmation, and cancellation.
 */
require('dotenv').config();
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../app');

function request(baseUrl, method, path, body, token) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  }).then(async (res) => ({
    status: res.status,
    data: await res.json().catch(() => ({}))
  }));
}

async function run() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Health & Public Studios
    const health = await request(baseUrl, 'GET', '/public/health');
    assert.equal(health.status, 200, 'Database health check should pass');

    const studiosRes = await request(baseUrl, 'GET', '/public/studios');
    assert.equal(studiosRes.status, 200);
    assert.ok(studiosRes.data.studios.length >= 3, 'Should have at least 3 seeded studios');

    // 2. Customer Login
    const custLogin = await request(baseUrl, 'POST', '/auth/login', {
      email: 'andi@band.id',
      password: 'password123'
    });
    assert.equal(custLogin.status, 200);
    const custToken = custLogin.data.token;

    // 3. Create Booking on Nebula Sound Lab (future date to avoid seed collisions)
    const futureDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const createRes = await request(
      baseUrl,
      'POST',
      '/tenants/nebula-sound/bookings',
      {
        room_id: 1,
        booking_date: futureDate,
        start_time: '10:00',
        duration_hours: 2,
        notes: 'E2E automated test booking'
      },
      custToken
    );
    assert.equal(createRes.status, 201, `Expected 201, got ${createRes.status}: ${createRes.data.message}`);
    const bookingId = createRes.data.booking.id;

    // 4. Double-booking Conflict Check (11:00 - 13:00 overlaps 10:00 - 12:00)
    const conflictRes = await request(
      baseUrl,
      'POST',
      '/tenants/nebula-sound/bookings',
      {
        room_id: 1,
        booking_date: futureDate,
        start_time: '11:00',
        duration_hours: 2
      },
      custToken
    );
    assert.equal(conflictRes.status, 409, 'Overlapping booking must return 409 Conflict');

    // 5. Studio Admin Confirms Booking (Tenant-scoped)
    const adminLogin = await request(baseUrl, 'POST', '/auth/login', {
      email: 'admin@nebulasound.id',
      password: 'password123'
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    const confirmRes = await request(
      baseUrl,
      'PATCH',
      `/admin/studio/bookings/${bookingId}/status`,
      { status: 'confirmed' },
      adminToken
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.data.status, 'confirmed');

    // 6. Customer Cancels Booking to leave DB clean
    const cancelRes = await request(
      baseUrl,
      'PATCH',
      `/bookings/${bookingId}/cancel`,
      null,
      custToken
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.status, 'cancelled');

    console.log('ALL E2E FLOWS PASSED: public, auth, booking, 409 conflict guard, admin confirm, customer cancel.');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('E2E Verification failed:', err);
  process.exit(1);
});
