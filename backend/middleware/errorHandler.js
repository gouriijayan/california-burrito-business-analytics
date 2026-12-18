const { HttpError } = require('../utils/httpError');

function notFound(req, res) {
  res.status(404).json({ error: { status: 404, message: `No route for ${req.method} ${req.path}` } });
}

// Centralised error responses: validation errors are explained, everything else is a generic
// message. Stack traces, SQL and connection details are only logged server-side.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { status: err.status, message: err.message } });
  }
  const dbUnavailable = ['ECONNREFUSED', 'PROTOCOL_CONNECTION_LOST', 'ETIMEDOUT', 'ER_ACCESS_DENIED_ERROR', 'ENOTFOUND'].includes(err.code);
  const status = dbUnavailable ? 503 : 500;
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} -> ${status}:`, err.code || '', err.message);
  return res.status(status).json({
    error: { status, message: dbUnavailable ? 'Database temporarily unavailable. Please retry shortly.' : 'Internal server error' },
  });
}

module.exports = { notFound, errorHandler };
