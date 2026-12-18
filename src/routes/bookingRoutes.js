const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { resolveTenant } = require('../middleware/tenantResolver');
const { sendValidationError } = require('../middleware/validate');
const { ensurePaymentColumns } = require('../config/ensureSchema');
const { normalizePaymentMethod } = require('../utils/paymentMethods');
const {
  normalizeTime,
  computeEndTime,
  isWithinOperatingHours,
  isValidDateString,
  getTodayDateString
} = require('../utils/timeUtils');

const router = express.Router();

// POST /api/tenants/:slug/bookings -> Create reservation with double-booking prevention
router.post('/tenants/:slug/bookings', requireAuth, resolveTenant, async (req, res, next) => {
  let connection = null;
  try {
    await ensurePaymentColumns();
    const tenant = req.tenant;
    const { room_id, booking_date, start_time, duration_hours, payment_method, notes } = req.body || {};
    const errors = [];

    const roomIdNum = Number(room_id);
    const durationNum = Number(duration_hours);
    const normStart = normalizeTime(start_time);
    const normPayment = normalizePaymentMethod(payment_method);

    if (!Number.isInteger(roomIdNum) || roomIdNum <= 0) {
      errors.push({ field: 'room_id', message: 'Ruangan wajib dipilih.' });
    }
    if (!isValidDateString(booking_date)) {
      errors.push({ field: 'booking_date', message: 'Tanggal reservasi harus berformat YYYY-MM-DD.' });
    } else if (booking_date < getTodayDateString()) {
      errors.push({ field: 'booking_date', message: 'Tanggal reservasi tidak boleh di masa lalu.' });
    }
    if (!normStart) {
      errors.push({ field: 'start_time', message: 'Jam mulai tidak valid (contoh: 14:00).' });
    }
    if (!Number.isInteger(durationNum) || durationNum < 1 || durationNum > 8) {
      errors.push({ field: 'duration_hours', message: 'Durasi harus antara 1 hingga 8 jam.' });
    }
    if (!normPayment) {
      errors.push({ field: 'payment_method', message: 'Metode pembayaran tidak valid.' });
    }

    if (errors.length) {
      return sendValidationError(res, errors);
    }

    const endTime = computeEndTime(normStart, durationNum);
    const openTime = tenant.open_time || '09:00:00';
    const closeTime = tenant.close_time || '23:00:00';

    if (!endTime || !isWithinOperatingHours(normStart, endTime, openTime, closeTime)) {
      return res.status(400).json({
        message: `Jam reservasi harus berada dalam jam operasional studio (${openTime.slice(0, 5)} - ${closeTime.slice(0, 5)}).`
      });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Lock room row scoped by tenant_id to serialize concurrent booking requests
    const [roomRows] = await connection.query(
      'SELECT id, name, price_per_hour FROM rooms WHERE id = ? AND tenant_id = ? AND is_active = 1 FOR UPDATE',
      [roomIdNum, tenant.id]
    );

    if (!roomRows.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'Ruangan tidak ditemukan atau tidak aktif di studio ini.' });
    }

    // Check overlapping pending/confirmed bookings on the same room & date
    const [conflicts] = await connection.query(
      `SELECT id, start_time, end_time, status
       FROM bookings
       WHERE tenant_id = ?
         AND room_id = ?
         AND booking_date = ?
         AND status IN ('pending', 'confirmed')
         AND start_time < ?
         AND end_time > ?
       LIMIT 1`,
      [tenant.id, roomIdNum, booking_date, endTime, normStart]
    );

    if (conflicts.length) {
      await connection.rollback();
      const c = conflicts[0];
      return res.status(409).json({
        message: `Jadwal bentrok! Ruangan sudah dipesan pada ${c.start_time.slice(0, 5)} - ${c.end_time.slice(0, 5)} (${c.status}).`
      });
    }

    const totalPrice = Number(roomRows[0].price_per_hour) * durationNum;
    const cleanNotes = notes ? String(notes).trim().slice(0, 500) : null;

    const [insertResult] = await connection.query(
      `INSERT INTO bookings (tenant_id, room_id, user_id, booking_date, start_time, end_time, duration_hours, total_price, payment_method, payment_status, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', 'pending', ?)`,
      [tenant.id, roomIdNum, req.user.id, booking_date, normStart, endTime, durationNum, totalPrice, normPayment, cleanNotes]
    );

    await connection.commit();

    res.status(201).json({
      message: 'Reservasi berhasil dibuat. Silakan selesaikan pembayaran dan tunggu konfirmasi admin.',
      booking: {
        id: insertResult.insertId,
        tenant_id: tenant.id,
        studio_name: tenant.name,
        studio_slug: tenant.slug,
        room_id: roomIdNum,
        room_name: roomRows[0].name,
        booking_date,
        start_time: normStart,
        end_time: endTime,
        duration_hours: durationNum,
        total_price: totalPrice,
        payment_method: normPayment,
        payment_status: 'unpaid',
        status: 'pending',
        notes: cleanNotes
      }
    });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch {}
    }
    next(err);
  } finally {
    if (connection) connection.release();
  }
});

// GET /api/bookings/my -> Authenticated customer's booking history
router.get('/bookings/my', requireAuth, async (req, res, next) => {
  try {
    await ensurePaymentColumns();
    const [rows] = await pool.query(
      `SELECT
         b.id, b.tenant_id, b.room_id, b.booking_date, b.start_time, b.end_time,
         b.duration_hours, b.total_price, b.payment_method, b.payment_status, b.status, b.notes, b.created_at,
         t.name AS studio_name, t.slug AS studio_slug,
         ts.accent_color,
         r.name AS room_name
       FROM bookings b
       INNER JOIN tenants t ON t.id = b.tenant_id
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       INNER JOIN rooms r ON r.id = b.room_id
       WHERE b.user_id = ?
       ORDER BY b.booking_date DESC, b.start_time DESC, b.id DESC`,
      [req.user.id]
    );

    res.json({ bookings: rows });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/bookings/:id/cancel -> Cancel own booking
router.patch('/bookings/:id/cancel', requireAuth, async (req, res, next) => {
  try {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ message: 'ID reservasi tidak valid.' });
    }

    const [rows] = await pool.query(
      'SELECT id, user_id, status FROM bookings WHERE id = ? LIMIT 1',
      [bookingId]
    );

    if (!rows.length) {
      return res.status(404).json({ message: 'Reservasi tidak ditemukan.' });
    }

    const booking = rows[0];
    if (booking.user_id !== req.user.id) {
      return res.status(403).json({ message: 'Anda tidak berhak membatalkan reservasi ini.' });
    }
    if (!['pending', 'confirmed'].includes(booking.status)) {
      return res.status(400).json({ message: `Reservasi dengan status "${booking.status}" tidak dapat dibatalkan.` });
    }

    await pool.query(
      "UPDATE bookings SET status = 'cancelled' WHERE id = ? AND user_id = ?",
      [bookingId, req.user.id]
    );

    res.json({ message: 'Reservasi berhasil dibatalkan.', status: 'cancelled' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
