const pool = require('./db');

let ensurePromise = null;

/**
 * Ensures payment columns exist on bookings table even on previously seeded databases.
 */
async function ensurePaymentColumns() {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      try {
        const [pmCols] = await pool.query("SHOW COLUMNS FROM bookings LIKE 'payment_method'");
        if (!pmCols.length) {
          await pool.query(
            "ALTER TABLE bookings ADD COLUMN payment_method VARCHAR(40) NOT NULL DEFAULT 'qris' AFTER total_price"
          );
        }

        const [psCols] = await pool.query("SHOW COLUMNS FROM bookings LIKE 'payment_status'");
        if (!psCols.length) {
          await pool.query(
            "ALTER TABLE bookings ADD COLUMN payment_status ENUM('unpaid', 'paid', 'refunded') NOT NULL DEFAULT 'unpaid' AFTER payment_method"
          );
        }
      } catch (err) {
        ensurePromise = null;
        throw err;
      }
    })();
  }
  return ensurePromise;
}

module.exports = { ensurePaymentColumns };
