const express = require('express');
const pool = require('../config/db');

const router = express.Router();

// GET /api/public/health
router.get('/health', async (req, res, next) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (err) {
    next(err);
  }
});

// GET /api/public/studios
router.get('/studios', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const params = [];
    let searchClause = '';

    if (q) {
      searchClause = 'AND (t.name LIKE ? OR t.city LIKE ? OR t.tagline LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like);
    }

    const [rows] = await pool.query(
      `SELECT
         t.id, t.name, t.slug, t.tagline, t.city, t.rating, t.plan_tier,
         ts.logo_url, ts.accent_color, ts.secondary_color, ts.open_time, ts.close_time,
         COUNT(r.id) AS room_count,
         MIN(r.price_per_hour) AS min_price
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
       LEFT JOIN rooms r ON r.tenant_id = t.id AND r.is_active = 1
       WHERE t.is_active = 1 ${searchClause}
       GROUP BY t.id, ts.id
       ORDER BY t.id ASC`,
      params
    );

    res.json({ studios: rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
