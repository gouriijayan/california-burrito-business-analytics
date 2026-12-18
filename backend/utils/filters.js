const { HttpError } = require('./httpError');

// Query parameter -> column. Columns come only from this allowlist, never from the request.
const LIST_FILTERS = {
  outlet: 'outlet_name',
  category: 'item_group',
  orderType: 'order_type',
  settlement: 'settlement',
};
const OPTION_KEYS = {
  outlet: 'outlets',
  category: 'categories',
  orderType: 'orderTypes',
  settlement: 'settlements',
};
const FILTER_PARAMS = ['start', 'end', ...Object.keys(LIST_FILTERS)];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_VALUES_PER_FILTER = 50;

function parseDate(value, name) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw new HttpError(400, `${name} must be a date in YYYY-MM-DD format`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  // Rejects impossible dates such as 2026-02-30 (Date would silently roll them over).
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, `${name} is not a valid calendar date`);
  }
  return date;
}

function addOneDay(isoDate) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function toList(raw) {
  const values = (Array.isArray(raw) ? raw : [raw])
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim())
    .filter(Boolean);
  return [...new Set(values)].sort();
}

/**
 * Validate request query parameters and return normalised filters.
 * @param {object} query        req.query
 * @param {object} options      allowed values per filter (from filterOptions service)
 * @param {string[]} extraParams endpoint-specific parameters that are also allowed
 */
function parseFilters(query, options, extraParams = []) {
  const allowed = new Set([...FILTER_PARAMS, ...extraParams]);
  const unexpected = Object.keys(query).filter((key) => !allowed.has(key));
  if (unexpected.length) {
    throw new HttpError(400, `Unexpected query parameter(s): ${unexpected.join(', ')}`);
  }

  const filters = {};
  if (query.start !== undefined) { parseDate(query.start, 'start'); filters.start = query.start; }
  if (query.end !== undefined) { parseDate(query.end, 'end'); filters.end = query.end; }
  if (filters.start && filters.end && filters.start > filters.end) {
    throw new HttpError(400, 'start must be on or before end');
  }

  for (const param of Object.keys(LIST_FILTERS)) {
    if (query[param] === undefined) continue;
    const values = toList(query[param]);
    if (values.length > MAX_VALUES_PER_FILTER) {
      throw new HttpError(400, `${param} accepts at most ${MAX_VALUES_PER_FILTER} values`);
    }
    const known = new Set(options[OPTION_KEYS[param]] || []);
    const invalid = values.filter((v) => !known.has(v));
    if (invalid.length) {
      throw new HttpError(400, `Unknown ${param} value(s): ${invalid.join(', ')}`);
    }
    if (values.length) filters[param] = values;
  }
  return filters;
}

/**
 * Build one parameterized WHERE clause shared by every analytics query, so all endpoints
 * apply identical filter semantics. Dates are a half-open range on the raw column
 * ([start 00:00, end+1 day 00:00)) so the order_datetime indexes stay usable and the whole
 * end day is included.
 */
function buildWhere(filters) {
  const clauses = [];
  const params = [];
  if (filters.start) { clauses.push('order_datetime >= ?'); params.push(`${filters.start} 00:00:00`); }
  if (filters.end) { clauses.push('order_datetime < ?'); params.push(`${addOneDay(filters.end)} 00:00:00`); }
  for (const [param, column] of Object.entries(LIST_FILTERS)) {
    const values = filters[param];
    if (!values || !values.length) continue;
    clauses.push(`${column} IN (${values.map(() => '?').join(', ')})`);
    params.push(...values);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

/** Stable cache key: same filters in any order/format produce the same key. */
function filterKey(filters) {
  return JSON.stringify(Object.keys(filters).sort().map((k) => [k, filters[k]]));
}

module.exports = { parseFilters, buildWhere, filterKey, addOneDay, FILTER_PARAMS, LIST_FILTERS };
