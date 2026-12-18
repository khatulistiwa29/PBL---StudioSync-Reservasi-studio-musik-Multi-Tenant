const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { ensurePaymentColumns } = require('../config/ensureSchema');
const { isNonEmptyString, isValidHexColor, sendValidationError } = require('../middleware/validate');
const { normalizeTime, timeToMinutes } = require('../utils/timeUtils');

const router = express.Router();

// Allow unified super_admin (manages all studios) and legacy studio_admin
router.use(requireAuth, requireRole('super_admin', 'studio_admin'), (req, res, next) => {
  if (req.user.role === 'studio_admin' && !req.user.tenant_id) {
    return res.status(403).json({ message: 'Akun Admin Studio tidak terikat ke tenant mana pun.' });
  }
  next();
});

function getScopedTenantId(req) {
  if (req.user.role === 'super_admin') {
    const raw = req.query.tenant_id || (req.body && req.body.tenant_id);
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return req.user.tenant_id;
}

// GET /api/admin/studio/overview
router.get('/overview', async (req, res, next) => {
  try {
    await ensurePaymentColumns();
    const tenantId = getScopedTenantId(req);

    const [studios] = await pool.query(
      `SELECT t.*, ts.logo_url, ts.accent_color, ts.secondary_color, ts.open_time, ts.close_time
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       ORDER BY t.id ASC`
    );

    let activeStudio = {
      id: 0,
      name: 'Semua Studio',
      slug: 'all',
      accent_color: '#6366F1',
      secondary_color: '#0284C7',
      open_time: '09:00:00',
      close_time: '23:00:00'
    };

    if (tenantId) {
      const found = studios.find((s) => s.id === tenantId);
      if (!found) {
        return res.status(404).json({ message: 'Tenant studio tidak ditemukan.' });
      }
      activeStudio = found;
    }

    const roomWhere = tenantId ? 'WHERE tenant_id = ? AND is_active = 1' : 'WHERE is_active = 1';
    const bookingWhere = tenantId ? 'WHERE tenant_id = ?' : '';
    const params = tenantId ? [tenantId, tenantId] : [];

    const [[stats]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM rooms ${roomWhere}) AS active_rooms,
         COUNT(*) AS total_bookings,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_bookings,
         SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed_bookings,
         COALESCE(SUM(CASE WHEN status IN ('confirmed', 'completed') THEN total_price ELSE 0 END), 0) AS total_revenue
       FROM bookings
       ${bookingWhere}`,
      params
    );

    res.json({
      studio: activeStudio,
      studios,
      is_global_admin: req.user.role === 'super_admin',
      stats
    });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/studio/settings
router.put('/settings', async (req, res, next) => {
  let connection = null;
  try {
    const tenantId = getScopedTenantId(req);
    if (!tenantId) {
      return res.status(400).json({ message: 'Pilih studio yang ingin diubah pengaturannya.' });
    }
    const {
      name,
      tagline,
      city,
      address,
      phone,
      logo_url,
      accent_color,
      secondary_color,
      open_time,
      close_time
    } = req.body || {};

    const errors = [];
    if (!isNonEmptyString(name, 120)) {
      errors.push({ field: 'name', message: 'Nama studio wajib diisi.' });
    }
    if (accent_color && !isValidHexColor(accent_color)) {
      errors.push({ field: 'accent_color', message: 'Warna aksen harus format hex (contoh: #7C3AED).' });
    }
    if (secondary_color && !isValidHexColor(secondary_color)) {
      errors.push({ field: 'secondary_color', message: 'Warna sekunder harus format hex (contoh: #22D3EE).' });
    }

    const normOpen = normalizeTime(open_time || '09:00');
    const normClose = normalizeTime(close_time || '23:00');
    if (!normOpen || !normClose || timeToMinutes(normClose) <= timeToMinutes(normOpen)) {
      errors.push({ field: 'open_time', message: 'Jam tutup harus lebih besar dari jam buka.' });
    }

    if (errors.length) {
      return sendValidationError(res, errors);
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    await connection.query(
      `UPDATE tenants
       SET name = ?, tagline = ?, city = ?, address = ?, phone = ?
       WHERE id = ?`,
      [
        name.trim(),
        tagline ? String(tagline).trim().slice(0, 220) : null,
        city ? String(city).trim().slice(0, 80) : null,
        address ? String(address).trim().slice(0, 255) : null,
        phone ? String(phone).trim().slice(0, 40) : null,
        tenantId
      ]
    );

    await connection.query(
      `INSERT INTO tenant_settings (tenant_id, logo_url, accent_color, secondary_color, open_time, close_time)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         logo_url = VALUES(logo_url),
         accent_color = VALUES(accent_color),
         secondary_color = VALUES(secondary_color),
         open_time = VALUES(open_time),
         close_time = VALUES(close_time)`,
      [
        tenantId,
        logo_url ? String(logo_url).trim().slice(0, 500) : '',
        (accent_color || '#7C3AED').trim(),
        (secondary_color || '#22D3EE').trim(),
        normOpen,
        normClose
      ]
    );

    await connection.commit();
    res.json({ message: 'Pengaturan studio dan tema berhasil diperbarui.' });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch {}
    }
    next(err);
  } finally {
    if (connection) connection.release();
  }
});

// GET /api/admin/studio/rooms
router.get('/rooms', async (req, res, next) => {
  try {
    const tenantId = getScopedTenantId(req);
    const whereSql = tenantId ? 'WHERE r.tenant_id = ?' : '';
    const params = tenantId ? [tenantId] : [];
    const [rooms] = await pool.query(
      `SELECT r.*, t.name AS studio_name, t.slug AS studio_slug
       FROM rooms r
       INNER JOIN tenants t ON t.id = r.tenant_id
       ${whereSql}
       ORDER BY r.tenant_id ASC, r.id DESC`,
      params
    );
    res.json({ rooms });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/studio/rooms
router.post('/rooms', async (req, res, next) => {
  try {
    const targetTenantId = getScopedTenantId(req);
    const { name, description, capacity, price_per_hour, equipment_list, image_url } = req.body || {};
    const errors = [];

    if (!targetTenantId) {
      errors.push({ field: 'tenant_id', message: 'Pilih studio untuk ruangan baru.' });
    }
    if (!isNonEmptyString(name, 120)) {
      errors.push({ field: 'name', message: 'Nama ruangan wajib diisi.' });
    }
    const priceNum = Number(price_per_hour);
    if (!Number.isInteger(priceNum) || priceNum < 10000) {
      errors.push({ field: 'price_per_hour', message: 'Harga per jam minimal Rp 10.000.' });
    }
    const capNum = Number(capacity || 5);
    if (!Number.isInteger(capNum) || capNum < 1 || capNum > 50) {
      errors.push({ field: 'capacity', message: 'Kapasitas harus antara 1 - 50 orang.' });
    }

    if (errors.length) return sendValidationError(res, errors);

    const [result] = await pool.query(
      `INSERT INTO rooms (tenant_id, name, description, capacity, price_per_hour, equipment_list, image_url, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        targetTenantId,
        name.trim(),
        description ? String(description).trim() : null,
        capNum,
        priceNum,
        equipment_list ? String(equipment_list).trim() : null,
        image_url ? String(image_url).trim().slice(0, 500) : null
      ]
    );

    const [created] = await pool.query('SELECT * FROM rooms WHERE id = ? LIMIT 1', [result.insertId]);
    res.status(201).json({ message: 'Ruangan berhasil ditambahkan.', room: created[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/studio/rooms/:id
router.put('/rooms/:id', async (req, res, next) => {
  try {
    const roomId = Number(req.params.id);
    if (!Number.isInteger(roomId) || roomId <= 0) {
      return res.status(400).json({ message: 'ID ruangan tidak valid.' });
    }

    const { name, description, capacity, price_per_hour, equipment_list, image_url, is_active } = req.body || {};
    const errors = [];

    if (!isNonEmptyString(name, 120)) {
      errors.push({ field: 'name', message: 'Nama ruangan wajib diisi.' });
    }
    const priceNum = Number(price_per_hour);
    if (!Number.isInteger(priceNum) || priceNum < 10000) {
      errors.push({ field: 'price_per_hour', message: 'Harga per jam minimal Rp 10.000.' });
    }
    const capNum = Number(capacity || 5);
    if (!Number.isInteger(capNum) || capNum < 1 || capNum > 50) {
      errors.push({ field: 'capacity', message: 'Kapasitas harus antara 1 - 50 orang.' });
    }

    if (errors.length) return sendValidationError(res, errors);

    const isGlobal = req.user.role === 'super_admin';
    const whereClause = isGlobal ? 'WHERE id = ?' : 'WHERE id = ? AND tenant_id = ?';
    const queryParams = [
      name.trim(),
      description ? String(description).trim() : null,
      capNum,
      priceNum,
      equipment_list ? String(equipment_list).trim() : null,
      image_url ? String(image_url).trim().slice(0, 500) : null,
      is_active === false || is_active === 0 ? 0 : 1,
      roomId
    ];
    if (!isGlobal) queryParams.push(req.user.tenant_id);

    const [result] = await pool.query(
      `UPDATE rooms
       SET name = ?, description = ?, capacity = ?, price_per_hour = ?, equipment_list = ?, image_url = ?, is_active = ?
       ${whereClause}`,
      queryParams
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Ruangan tidak ditemukan.' });
    }

    const [updated] = await pool.query('SELECT * FROM rooms WHERE id = ? LIMIT 1', [roomId]);
    res.json({ message: 'Data ruangan berhasil diperbarui.', room: updated[0] });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/studio/rooms/:id
router.delete('/rooms/:id', async (req, res, next) => {
  try {
    const roomId = Number(req.params.id);
    if (!Number.isInteger(roomId) || roomId <= 0) {
      return res.status(400).json({ message: 'ID ruangan tidak valid.' });
    }

    const isGlobal = req.user.role === 'super_admin';
    const findSql = isGlobal
      ? 'SELECT id, tenant_id FROM rooms WHERE id = ? LIMIT 1'
      : 'SELECT id, tenant_id FROM rooms WHERE id = ? AND tenant_id = ? LIMIT 1';
    const findParams = isGlobal ? [roomId] : [roomId, req.user.tenant_id];

    const [roomRows] = await pool.query(findSql, findParams);
    if (!roomRows.length) {
      return res.status(404).json({ message: 'Ruangan tidak ditemukan.' });
    }

    const [[bookingCount]] = await pool.query(
      'SELECT COUNT(*) AS cnt FROM bookings WHERE room_id = ?',
      [roomId]
    );

    if (bookingCount.cnt > 0) {
      await pool.query('UPDATE rooms SET is_active = 0 WHERE id = ?', [roomId]);
      return res.json({ message: 'Ruangan dinonaktifkan karena sudah memiliki riwayat reservasi.' });
    }

    await pool.query('DELETE FROM rooms WHERE id = ?', [roomId]);
    res.json({ message: 'Ruangan berhasil dihapus.' });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/studio/bookings?tenant_id=1&date=YYYY-MM-DD&status=pending
router.get('/bookings', async (req, res, next) => {
  try {
    await ensurePaymentColumns();
    const tenantId = getScopedTenantId(req);
    const { date, status } = req.query;
    const conditions = [];
    const params = [];

    if (tenantId) {
      conditions.push('b.tenant_id = ?');
      params.push(tenantId);
    }
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      conditions.push('b.booking_date = ?');
      params.push(date);
    }
    if (status && ['pending', 'confirmed', 'cancelled', 'completed'].includes(status)) {
      conditions.push('b.status = ?');
      params.push(status);
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [bookings] = await pool.query(
      `SELECT
         b.*, r.name AS room_name,
         t.name AS studio_name, t.slug AS studio_slug,
         ts.accent_color AS studio_accent,
         u.name AS customer_name, u.email AS customer_email, u.phone AS customer_phone
       FROM bookings b
       INNER JOIN tenants t ON t.id = b.tenant_id
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       INNER JOIN rooms r ON r.id = b.room_id
       INNER JOIN users u ON u.id = b.user_id
       ${whereSql}
       ORDER BY b.booking_date DESC, b.start_time ASC, b.id DESC`,
      params
    );

    res.json({ bookings });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/studio/bookings/:id/status
router.patch('/bookings/:id/status', async (req, res, next) => {
  let connection = null;
  try {
    await ensurePaymentColumns();
    const bookingId = Number(req.params.id);
    const { status } = req.body || {};

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ message: 'ID reservasi tidak valid.' });
    }
    if (!['confirmed', 'cancelled', 'completed'].includes(status)) {
      return res.status(400).json({ message: 'Status tujuan harus confirmed, cancelled, atau completed.' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const isGlobal = req.user.role === 'super_admin';
    const findSql = isGlobal
      ? 'SELECT * FROM bookings WHERE id = ? FOR UPDATE'
      : 'SELECT * FROM bookings WHERE id = ? AND tenant_id = ? FOR UPDATE';
    const findParams = isGlobal ? [bookingId] : [bookingId, req.user.tenant_id];

    const [rows] = await connection.query(findSql, findParams);
    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'Reservasi tidak ditemukan.' });
    }

    const current = rows[0];

    // If re-confirming a previously cancelled booking, check schedule conflict
    if (current.status === 'cancelled' && status === 'confirmed') {
      const [conflicts] = await connection.query(
        `SELECT id FROM bookings
         WHERE tenant_id = ? AND room_id = ? AND booking_date = ? AND id <> ?
           AND status IN ('pending', 'confirmed')
           AND start_time < ? AND end_time > ?
         LIMIT 1`,
        [current.tenant_id, current.room_id, current.booking_date, bookingId, current.end_time, current.start_time]
      );
      if (conflicts.length) {
        await connection.rollback();
        return res.status(409).json({ message: 'Tidak dapat mengonfirmasi ulang karena slot sudah terisi reservasi lain.' });
      }
    }

    let nextPaymentStatus = current.payment_status || 'unpaid';
    if (status === 'confirmed' || status === 'completed') {
      nextPaymentStatus = 'paid';
    } else if (status === 'cancelled' && current.payment_status === 'paid') {
      nextPaymentStatus = 'refunded';
    }

    await connection.query(
      'UPDATE bookings SET status = ?, payment_status = ? WHERE id = ?',
      [status, nextPaymentStatus, bookingId]
    );

    await connection.commit();
    res.json({
      message: `Status reservasi diubah menjadi ${status}.`,
      status,
      payment_status: nextPaymentStatus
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

module.exports = router;
