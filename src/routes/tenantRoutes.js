const express = require('express');
const pool = require('../config/db');
const { resolveTenant } = require('../middleware/tenantResolver');
const {
  isValidDateString,
  generateHourlySlots,
  timeToMinutes
} = require('../utils/timeUtils');

const router = express.Router();

// GET /api/tenants/:slug -> Public tenant profile, CSS theming settings, and active rooms
router.get('/:slug', resolveTenant, async (req, res, next) => {
  try {
    const tenant = req.tenant;
    const [rooms] = await pool.query(
      `SELECT id, tenant_id, name, description, capacity, price_per_hour, equipment_list, image_url
       FROM rooms
       WHERE tenant_id = ? AND is_active = 1
       ORDER BY price_per_hour ASC, id ASC`,
      [tenant.id]
    );

    res.json({
      studio: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        tagline: tenant.tagline,
        description: tenant.description,
        address: tenant.address,
        city: tenant.city,
        phone: tenant.phone,
        email: tenant.email,
        rating: tenant.rating,
        plan_tier: tenant.plan_tier,
        settings: {
          logo_url: tenant.logo_url,
          accent_color: tenant.accent_color || '#7C3AED',
          secondary_color: tenant.secondary_color || '#22D3EE',
          open_time: tenant.open_time || '09:00:00',
          close_time: tenant.close_time || '23:00:00',
          slot_interval_minutes: tenant.slot_interval_minutes || 60
        }
      },
      rooms
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/tenants/:slug/availability?roomId=1&date=YYYY-MM-DD
router.get('/:slug/availability', resolveTenant, async (req, res, next) => {
  try {
    const tenant = req.tenant;
    const roomId = Number(req.query.roomId);
    const date = req.query.date;

    if (!Number.isInteger(roomId) || roomId <= 0) {
      return res.status(400).json({ message: 'Parameter roomId harus valid.' });
    }
    if (!isValidDateString(date)) {
      return res.status(400).json({ message: 'Parameter date harus berformat YYYY-MM-DD.' });
    }

    const [roomRows] = await pool.query(
      'SELECT id, name, price_per_hour FROM rooms WHERE id = ? AND tenant_id = ? AND is_active = 1 LIMIT 1',
      [roomId, tenant.id]
    );
    if (!roomRows.length) {
      return res.status(404).json({ message: 'Ruangan tidak ditemukan pada studio ini.' });
    }

    const [bookedRows] = await pool.query(
      `SELECT id, start_time, end_time, status
       FROM bookings
       WHERE tenant_id = ? AND room_id = ? AND booking_date = ? AND status IN ('pending', 'confirmed')
       ORDER BY start_time ASC`,
      [tenant.id, roomId, date]
    );

    const openTime = tenant.open_time || '09:00:00';
    const closeTime = tenant.close_time || '23:00:00';
    const rawSlots = generateHourlySlots(openTime, closeTime);

    const slots = rawSlots.map((slot) => {
      const slotStart = timeToMinutes(slot.start_time);
      const slotEnd = timeToMinutes(slot.end_time);

      const overlapping = bookedRows.find((b) => {
        const bStart = timeToMinutes(b.start_time);
        const bEnd = timeToMinutes(b.end_time);
        return bStart < slotEnd && bEnd > slotStart;
      });

      return {
        ...slot,
        is_available: !overlapping,
        status: overlapping ? overlapping.status : 'available'
      };
    });

    res.json({
      date,
      room: roomRows[0],
      open_time: openTime,
      close_time: closeTime,
      slots,
      booked_intervals: bookedRows
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
