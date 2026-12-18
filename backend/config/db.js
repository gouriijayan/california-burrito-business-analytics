const fs = require('node:fs');
const mysql = require('mysql2/promise');

// One shared pool per process. Opening a TCP + TLS + auth handshake per request would add
// tens of milliseconds (much more against a remote managed DB); a pool reuses warm connections
// and caps concurrent load on the database.
function buildSslOptions() {
  if (process.env.DB_SSL !== 'true') return undefined;
  if (process.env.DB_SSL_CA_PEM) return { ca: process.env.DB_SSL_CA_PEM, rejectUnauthorized: true };
  if (process.env.DB_SSL_CA) return { ca: fs.readFileSync(process.env.DB_SSL_CA, 'utf8'), rejectUnauthorized: true };
  return { rejectUnauthorized: true };
}

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: Number(process.env.DB_POOL_SIZE || 10),
  waitForConnections: true,
  queueLimit: 100,
  connectTimeout: 10000,
  // Return DATETIME/DATE as strings: the data has no timezone, so avoid JS Date conversion.
  dateStrings: true,
  // DECIMAL sums come back as JS numbers (max total ≈ 7e7 with 2 decimals: exact in a double).
  decimalNumbers: true,
  ssl: buildSslOptions(),
});

async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

module.exports = { pool, query };
