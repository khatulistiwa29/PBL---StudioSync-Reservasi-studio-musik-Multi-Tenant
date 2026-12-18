const pool = require('../config/db');

/**
 * Extract tenant slug from route param, header, query string, or *.studiosync.local subdomain
 */
function extractTenantSlug(req) {
  if (req.params && req.params.slug) {
    return String(req.params.slug).trim().toLowerCase();
  }
  if (req.headers['x-tenant-slug']) {
    return String(req.headers['x-tenant-slug']).trim().toLowerCase();
  }
  if (req.query && req.query.studio) {
    return String(req.query.studio).trim().toLowerCase();
  }
  const host = (req.hostname || '').toLowerCase();
  if (host.endsWith('.studiosync.local')) {
    const sub = host.replace('.studiosync.local', '');
    if (sub && sub !== 'www') return sub;
  }
  return null;
}

/**
 * Middleware: resolves active tenant & settings and attaches to req.tenant
 */
async function resolveTenant(req, res, next) {
  try {
    const slug = extractTenantSlug(req);
    if (!slug) {
      return res.status(400).json({ message: 'Slug studio tidak ditemukan.' });
    }

    const [rows] = await pool.query(
      `SELECT t.*, ts.logo_url, ts.accent_color, ts.secondary_color, ts.open_time, ts.close_time, ts.slot_interval_minutes
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       WHERE t.slug = ?
       LIMIT 1`,
      [slug]
    );

    if (!rows.length) {
      return res.status(404).json({ message: 'Studio tidak ditemukan.' });
    }

    const tenant = rows[0];
    if (!tenant.is_active) {
      return res.status(403).json({ message: 'Studio ini sedang dinonaktifkan oleh platform.' });
    }

    req.tenant = tenant;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  extractTenantSlug,
  resolveTenant
};
