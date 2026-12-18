const fs = require('node:fs');
const mysql = require('mysql2/promise');

// Hosting dashboards may turn the certificate's line breaks into spaces or literal "\n";
// rebuild standard PEM from the base64 body so either form works.
function normalisePem(text) {
  const match = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(text.replaceAll('\\n', '\n'));
  if (!match) throw new Error('DB_SSL_CA_PEM does not contain a PEM certificate');
  const body = match[1].replace(/\s+/g, '').match(/.{1,64}/g).join('\n');
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`;
}

function buildSslOptions() {
  if (process.env.DB_SSL !== 'true') return undefined;
  if (process.env.DB_SSL_CA_PEM) return { ca: normalisePem(process.env.DB_SSL_CA_PEM), rejectUnauthorized: true };
  if (process.env.DB_SSL_CA) return { ca: fs.readFileSync(process.env.DB_SSL_CA, 'utf8'), rejectUnauthorized: true };
  return { rejectUnauthorized: true };
}

// One shared pool per process. Opening a TCP + TLS + auth handshake per request would add
// tens of milliseconds (much more against a remote managed DB); a pool reuses warm connections
// and caps concurrent load on the database.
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
