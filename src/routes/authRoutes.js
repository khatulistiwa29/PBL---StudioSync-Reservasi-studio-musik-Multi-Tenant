const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { JWT_SECRET, requireAuth } = require('../middleware/auth');
const { isNonEmptyString, isValidEmail, sendValidationError } = require('../middleware/validate');

const router = express.Router();

// POST /api/auth/register (Customer registration)
router.post('/register', async (req, res, next) => {
  try {
    const { name, email, password, phone, tenant_slug } = req.body || {};
    const errors = [];

    if (!isNonEmptyString(name, 120)) {
      errors.push({ field: 'name', message: 'Nama lengkap wajib diisi (maks 120 karakter).' });
    }
    if (!isValidEmail(email)) {
      errors.push({ field: 'email', message: 'Format email tidak valid.' });
    }
    if (typeof password !== 'string' || password.length < 6) {
      errors.push({ field: 'password', message: 'Password minimal 6 karakter.' });
    }
    if (errors.length) return sendValidationError(res, errors);

    const normalizedEmail = email.trim().toLowerCase();
    const [existing] = await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [normalizedEmail]);
    if (existing.length) {
      return res.status(409).json({ message: 'Email sudah terdaftar. Silakan login.' });
    }

    let tenantId = null;
    if (tenant_slug && typeof tenant_slug === 'string') {
      const [tRows] = await pool.query(
        'SELECT id FROM tenants WHERE slug = ? AND is_active = 1 LIMIT 1',
        [tenant_slug.trim().toLowerCase()]
      );
      if (tRows.length) tenantId = tRows[0].id;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      `INSERT INTO users (tenant_id, name, email, phone, password_hash, role, is_active)
       VALUES (?, ?, ?, ?, ?, 'customer', 1)`,
      [tenantId, name.trim(), normalizedEmail, phone ? String(phone).trim().slice(0, 40) : null, passwordHash]
    );

    const user = {
      id: result.insertId,
      tenant_id: tenantId,
      name: name.trim(),
      email: normalizedEmail,
      phone: phone ? String(phone).trim().slice(0, 40) : null,
      role: 'customer'
    };

    const token = jwt.sign(
      { id: user.id, role: user.role, tenant_id: user.tenant_id },
      JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.status(201).json({ message: 'Registrasi berhasil.', token, user });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const errors = [];

    if (!isValidEmail(email)) {
      errors.push({ field: 'email', message: 'Email wajib diisi dengan format valid.' });
    }
    if (typeof password !== 'string' || password.length === 0) {
      errors.push({ field: 'password', message: 'Password wajib diisi.' });
    }
    if (errors.length) return sendValidationError(res, errors);

    const normalizedEmail = email.trim().toLowerCase();
    const [rows] = await pool.query(
      `SELECT u.*, t.slug AS tenant_slug, t.name AS tenant_name, t.is_active AS tenant_active
       FROM users u
       LEFT JOIN tenants t ON t.id = u.tenant_id
       WHERE u.email = ?
       LIMIT 1`,
      [normalizedEmail]
    );

    if (!rows.length) {
      return res.status(401).json({ message: 'Email atau password salah.' });
    }

    const userRow = rows[0];
    if (!userRow.is_active) {
      return res.status(403).json({ message: 'Akun Anda dinonaktifkan.' });
    }

    const validPassword = await bcrypt.compare(password, userRow.password_hash);
    if (!validPassword) {
      return res.status(401).json({ message: 'Email atau password salah.' });
    }

    if (userRow.role === 'studio_admin' && !userRow.tenant_active) {
      return res.status(403).json({ message: 'Studio Anda sedang dinonaktifkan oleh Super Admin.' });
    }

    const user = {
      id: userRow.id,
      tenant_id: userRow.tenant_id,
      tenant_slug: userRow.tenant_slug || null,
      tenant_name: userRow.tenant_name || null,
      name: userRow.name,
      email: userRow.email,
      phone: userRow.phone,
      role: userRow.role
    };

    const token = jwt.sign(
      { id: user.id, role: user.role, tenant_id: user.tenant_id },
      JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    res.json({ message: 'Login berhasil.', token, user });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    let tenant = null;
    if (req.user.tenant_id) {
      const [tRows] = await pool.query(
        'SELECT id, name, slug, is_active FROM tenants WHERE id = ? LIMIT 1',
        [req.user.tenant_id]
      );
      if (tRows.length) tenant = tRows[0];
    }
    res.json({ user: req.user, tenant });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
