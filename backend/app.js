const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const analyticsRoutes = require('./routes/analyticsRoutes');
const { pool } = require('./config/db');
const { cache } = require('./controllers/analyticsController');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();
app.disable('x-powered-by');
app.set('etag', 'strong'); // unchanged JSON responses become 304s on repeat requests

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // Recharts sets inline style attributes on SVG elements.
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
    },
  },
}));

// Production serves the SPA from this same origin, so CORS is only needed for the Vite dev
// server; allow exactly the configured origins.
const corsOrigins = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
if (corsOrigins.length) app.use('/api', cors({ origin: corsOrigins, methods: ['GET'] }));

// Only GET endpoints exist; reject anything else on the API early.
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') {
    return res.status(405).json({ error: { status: 405, message: 'Method not allowed' } });
  }
  return next();
});

// Liveness for the hosting platform: no database call, because restarting the web process
// cannot fix a database outage.
app.get('/api/live', (req, res) => res.json({ status: 'ok' }));

app.get('/api/health', async (req, res) => {
  const started = Date.now();
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'ok', dbLatencyMs: Date.now() - started, uptimeSeconds: Math.round(process.uptime()), cache: cache.stats() });
  } catch (err) {
    console.error('Health check DB error:', err.code || err.message);
    res.status(503).json({ status: 'degraded', database: 'unavailable' });
  }
});

app.use('/api', analyticsRoutes);
app.use('/api', notFound);

// Serve the built React app (production). Hashed assets are immutable and cached for a year.
const distDir = path.join(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(distDir)) {
  app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(distDir, { maxAge: 0 }));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(distDir, 'index.html')));
}

app.use(notFound);
app.use(errorHandler);

module.exports = app;
