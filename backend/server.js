const path = require('node:path');
// Load the repository-level .env (shared with the Python scripts). Real environment
// variables (e.g. on Render) take precedence.
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const app = require('./app');
const { pool } = require('./config/db');
const { warmCache } = require('./controllers/analyticsController');

const port = Number(process.env.PORT || 4000);
const server = app.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
  warmCache();
});

function shutdown(signal) {
  console.log(`${signal} received, closing server`);
  server.close(() => pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
