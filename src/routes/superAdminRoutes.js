const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const {
  isNonEmptyString,
  isValidEmail,
  isValidSlug,
  isValidHexColor,
  sendValidationError
} = require('../middleware/validate');

const router = express.Router();

router.use(requireAuth, requireRole('super_admin'));

// GET /api/admin/super/overview
router.get('/overview', async (req, res, next) => {
  try {
    const [[platformStats]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM tenants) AS total_tenants,
         (SELECT COUNT(*) FROM tenants WHERE is_active = 1) AS active_tenants,
         (SELECT COUNT(*) FROM rooms WHERE is_active = 1) AS total_rooms,
         (SELECT COUNT(*) FROM users WHERE role = 'customer') AS total_customers,
         (SELECT COUNT(*) FROM bookings) AS total_bookings,
         (SELECT COALESCE(SUM(total_price), 0) FROM bookings WHERE status IN ('confirmed', 'completed')) AS total_gmv`
    );

    const [tenants] = await pool.query(
      `SELECT
         t.*,
         ts.accent_color, ts.secondary_color, ts.open_time, ts.close_time,
         (SELECT COUNT(*) FROM rooms r WHERE r.tenant_id = t.id AND r.is_active = 1) AS room_count,
         (SELECT COUNT(*) FROM bookings b WHERE b.tenant_id = t.id) AS booking_count,
         (SELECT COALESCE(SUM(b.total_price), 0) FROM bookings b WHERE b.tenant_id = t.id AND b.status IN ('confirmed', 'completed')) AS revenue
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       ORDER BY t.id DESC`
    );

    res.json({ stats: platformStats, tenants });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/super/tenants -> Create new tenant + settings + studio_admin account
router.post('/tenants', async (req, res, next) => {
  let connection = null;
  try {
    const {
      name,
      slug,
      city,
      tagline,
      plan_tier,
      accent_color,
      admin_name,
      admin_email,
      admin_password
    } = req.body || {};

    const errors = [];
    if (!isNonEmptyString(name, 120)) {
      errors.push({ field: 'name', message: 'Nama studio wajib diisi.' });
    }
    const cleanSlug = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
    if (!isValidSlug(cleanSlug)) {
      errors.push({ field: 'slug', message: 'Slug hanya boleh huruf kecil, angka, dan tanda hubung (min 3 karakter).' });
    }
    if (accent_color && !isValidHexColor(accent_color)) {
      errors.push({ field: 'accent_color', message: 'Warna aksen harus format hex (#RRGGBB).' });
    }
    if (!isNonEmptyString(admin_name, 120)) {
      errors.push({ field: 'admin_name', message: 'Nama Admin Studio wajib diisi.' });
    }
    if (!isValidEmail(admin_email)) {
      errors.push({ field: 'admin_email', message: 'Email Admin Studio tidak valid.' });
    }
    if (typeof admin_password !== 'string' || admin_password.length < 6) {
      errors.push({ field: 'admin_password', message: 'Password Admin Studio minimal 6 karakter.' });
    }

    if (errors.length) {
      return sendValidationError(res, errors);
    }

    const cleanEmail = admin_email.trim().toLowerCase();
    const tier = ['starter', 'pro', 'enterprise'].includes(plan_tier) ? plan_tier : 'pro';

    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [dupSlug] = await connection.query('SELECT id FROM tenants WHERE slug = ? LIMIT 1', [cleanSlug]);
    if (dupSlug.length) {
      await connection.rollback();
      return res.status(409).json({ message: 'Slug studio sudah digunakan.' });
    }

    const [dupEmail] = await connection.query('SELECT id FROM users WHERE email = ? LIMIT 1', [cleanEmail]);
    if (dupEmail.length) {
      await connection.rollback();
      return res.status(409).json({ message: 'Email Admin Studio sudah terdaftar.' });
    }

    const [tenantResult] = await connection.query(
      `INSERT INTO tenants (name, slug, tagline, city, plan_tier, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [
        name.trim(),
        cleanSlug,
        tagline ? String(tagline).trim().slice(0, 220) : 'Studio musik partner StudioSync',
        city ? String(city).trim().slice(0, 80) : 'Indonesia',
        tier
      ]
    );

    const newTenantId = tenantResult.insertId;

    await connection.query(
      `INSERT INTO tenant_settings (tenant_id, accent_color, secondary_color, open_time, close_time)
       VALUES (?, ?, '#22D3EE', '09:00:00', '23:00:00')`,
      [newTenantId, (accent_color || '#7C3AED').trim()]
    );

    const hash = await bcrypt.hash(admin_password, 10);
    await connection.query(
      `INSERT INTO users (tenant_id, name, email, password_hash, role, is_active)
       VALUES (?, ?, ?, ?, 'studio_admin', 1)`,
      [newTenantId, admin_name.trim(), cleanEmail, hash]
    );

    await connection.commit();

    res.status(201).json({
      message: 'Tenant studio dan akun Admin Studio berhasil dibuat.',
      tenant: { id: newTenantId, name: name.trim(), slug: cleanSlug, plan_tier: tier, is_active: 1 }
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

// PATCH /api/admin/super/tenants/:id/status -> Activate / deactivate tenant
router.patch('/tenants/:id/status', async (req, res, next) => {
  try {
    const tenantId = Number(req.params.id);
    const { is_active } = req.body || {};

    if (!Number.isInteger(tenantId) || tenantId <= 0) {
      return res.status(400).json({ message: 'ID tenant tidak valid.' });
    }
    if (typeof is_active !== 'boolean' && is_active !== 0 && is_active !== 1) {
      return res.status(400).json({ message: 'Nilai is_active harus boolean.' });
    }

    const activeFlag = is_active ? 1 : 0;
    const [result] = await pool.query(
      'UPDATE tenants SET is_active = ? WHERE id = ?',
      [activeFlag, tenantId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Tenant tidak ditemukan.' });
    }

    res.json({
      message: activeFlag ? 'Tenant diaktifkan kembali.' : 'Tenant berhasil dinonaktifkan.',
      is_active: activeFlag
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
