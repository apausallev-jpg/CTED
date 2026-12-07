require('dotenv').config();
const bcrypt = require('bcrypt');
const { pool, query } = require('./config/db');

async function seedAdmin() {
  const loginId = process.env.CTED_ADMIN_ID?.trim() || 'ADMIN-001';
  const password = process.env.CTED_ADMIN_PASSWORD;
  if (!password || password.length < 12 || Buffer.byteLength(password) > 72) {
    throw new Error('Set CTED_ADMIN_PASSWORD to at least 12 characters and at most 72 UTF-8 bytes.');
  }

  const hash = await bcrypt.hash(password, 12);
  const result = await query(
    `INSERT INTO users (student_id, first_name, last_name, password_hash, role, status, is_active)
     VALUES ($1, 'System', 'Admin', $2, 'admin', 'active', TRUE)
     ON CONFLICT (student_id) DO NOTHING`,
    [loginId, hash]
  );
  console.log(result.rowCount ? `Admin created with login ID ${loginId}` : `Login ID ${loginId} already exists`);
}

seedAdmin()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
