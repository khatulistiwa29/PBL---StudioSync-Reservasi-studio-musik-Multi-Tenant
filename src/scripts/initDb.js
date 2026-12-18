require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

async function main() {
  const schemaPath = path.resolve(__dirname, '../../../database/schema.sql');
  const seedPath = path.resolve(__dirname, '../../../database/seed.sql');

  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const seedSql = fs.readFileSync(seedPath, 'utf8');

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true
  });

  console.log('Running database/schema.sql...');
  await connection.query(schemaSql);

  console.log('Running database/seed.sql...');
  await connection.query(seedSql);

  // Ensure all seeded demo accounts have a verified bcrypt hash for password "password123"
  const demoPassword = 'password123';
  const hash = await bcrypt.hash(demoPassword, 10);
  await connection.query('USE studiosync; UPDATE users SET password_hash = ?;', [hash]);

  console.log('Database StudioSync berhasil diinisialisasi & di-seed.');
  console.log('Password akun demo: password123');
  await connection.end();
}

main().catch((err) => {
  console.error('Gagal menginisialisasi database:', err.message);
  process.exit(1);
});
