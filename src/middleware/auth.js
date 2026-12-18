const jwt = require('jsonwebtoken');
const pool = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'studiosync_dev_secret_change_me';

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Silakan login terlebih dahulu.' });
    }

    const token = authHeader.slice(7).trim();
    const payload = jwt.verify(token, JWT_SECRET);

    const [rows] = await pool.query(
      'SELECT id, tenant_id, name, email, phone, role, is_active FROM users WHERE id = ? LIMIT 1',
      [payload.id]
    );

    if (!rows.length || !rows[0].is_active) {
      return res.status(401).json({ message: 'Sesi tidak valid atau akun dinonaktifkan.' });
    }

    req.user = rows[0];
    next();
  } catch (err) {
    return res.status(401).json({ message: 'Token tidak valid atau telah kedaluwarsa.' });
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Autentikasi diperlukan.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Anda tidak memiliki akses ke fitur ini.' });
    }
    next();
  };
}

module.exports = {
  JWT_SECRET,
  requireAuth,
  requireRole
};
