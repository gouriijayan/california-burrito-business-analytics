const service = require('../services/analyticsService');
const { parseFilters, filterKey } = require('../utils/filters');
const { TtlCache } = require('../utils/cache');
const { HttpError } = require('../utils/httpError');

const cache = new TtlCache({
  ttlMs: Number(process.env.CACHE_TTL_SECONDS ?? 3600) * 1000,
  maxEntries: Number(process.env.CACHE_MAX_ENTRIES ?? 500),
});

// Filter options double as the validation allowlist and carry the dataset version.
// Refreshed at most every 60 s, so a reimport is picked up within a minute.
const OPTIONS_TTL_MS = 60 * 1000;
let optionsState = { value: null, expiresAt: 0, pending: null };

async function getOptions() {
  if (optionsState.value && optionsState.expiresAt > Date.now()) return optionsState.value;
  if (!optionsState.pending) {
    optionsState.pending = service.getFilterOptions()
      .then((value) => {
        if (optionsState.value && optionsState.value.dataVersion !== value.dataVersion) cache.clear();
        optionsState = { value, expiresAt: Date.now() + OPTIONS_TTL_MS, pending: null };
        return value;
      })
      .catch((err) => { optionsState.pending = null; throw err; });
  }
  return optionsState.pending;
}

function parseLimit(raw, { min = 1, max = 50, fallback = 10 } = {}) {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(String(raw))) throw new HttpError(400, 'limit must be a positive integer');
  const n = Number(raw);
  if (n < min || n > max) throw new HttpError(400, `limit must be between ${min} and ${max}`);
  return n;
}

function parseEnum(raw, allowed, name, fallback) {
  if (raw === undefined) return fallback;
  if (!allowed.includes(raw)) throw new HttpError(400, `${name} must be one of: ${allowed.join(', ')}`);
  return raw;
}

/**
 * Shared handler wrapper: validate filters + extras, cache by (dataset version, endpoint,
 * normalised filters, extras), and wrap the payload with metadata.
 */
function analyticsHandler(name, { extraParams = [], parseExtras = () => ({}), run }) {
  return async (req, res) => {
    const started = process.hrtime.bigint();
    const options = await getOptions();
    const filters = parseFilters(req.query, options, extraParams);
    const extras = parseExtras(req.query, filters, options);
    const key = `${options.dataVersion}|${name}|${filterKey(filters)}|${JSON.stringify(extras)}`;
    const { value, hit } = await cache.wrap(key, () => run(filters, extras, options));
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    res.set('X-Cache', hit ? 'HIT' : 'MISS');
    res.set('Server-Timing', `app;dur=${durationMs.toFixed(1)}`);
    res.json({ data: value, meta: { filters, ...extras, cached: hit, durationMs: Math.round(durationMs * 10) / 10, dataVersion: options.dataVersion } });
  };
}

const granularityExtras = (query, filters, options) => ({
  granularity: service.resolveGranularity(
    parseEnum(query.granularity, ['auto', ...Object.keys(service.GRANULARITY_SQL)], 'granularity', 'auto'),
    filters,
    options,
  ),
});

/**
 * Pre-compute the default dashboard, then every single-filter full-range view (each outlet,
 * category, order type and settlement). Those broad views scan most of the table and are the
 * slowest uncached requests; narrower date ranges are fast enough uncached. Runs sequentially in
 * the background after startup so it never competes heavily with live requests. Failures are
 * logged and ignored (requests compute on demand).
 */
async function warmCache() {
  const started = Date.now();
  try {
    const options = await getOptions();
    const views = [{}];
    for (const [param, key] of [['outlet', 'outlets'], ['category', 'categories'], ['orderType', 'orderTypes'], ['settlement', 'settlements']]) {
      for (const value of options[key]) views.push({ [param]: [value] });
    }
    for (const filters of views) {
      const extras = granularityExtras({}, filters, options);
      const key = `${options.dataVersion}|dashboard|${filterKey(filters)}|${JSON.stringify(extras)}`;
      await cache.wrap(key, () => service.getDashboard(filters, { granularity: extras.granularity }));
    }
    console.log(`Cache warmed: ${views.length} dashboard views in ${Date.now() - started} ms`);
  } catch (err) {
    console.error('Cache warm-up skipped:', err.code || err.message);
  }
}

module.exports = {
  cache,
  getOptions,
  warmCache,
  options: async (req, res) => {
    if (Object.keys(req.query).length) throw new HttpError(400, 'This endpoint takes no query parameters');
    res.json({ data: await getOptions() });
  },
  summary: analyticsHandler('summary', { run: (f) => service.getSummary(f) }),
  trend: analyticsHandler('trend', {
    extraParams: ['granularity'],
    parseExtras: granularityExtras,
    run: (f, x) => service.getTrend(f, x.granularity),
  }),
  outlets: analyticsHandler('outlets', { run: (f) => service.getOutlets(f) }),
  categories: analyticsHandler('categories', { run: (f) => service.getCategories(f) }),
  items: analyticsHandler('items', {
    extraParams: ['sort', 'limit'],
    parseExtras: (q) => ({
      sort: parseEnum(q.sort, Object.keys(service.ITEM_SORTS), 'sort', 'revenue'),
      limit: parseLimit(q.limit),
    }),
    run: (f, x) => service.getItems(f, x),
  }),
  orderTypes: analyticsHandler('orderTypes', { run: (f) => service.getOrderTypes(f) }),
  settlements: analyticsHandler('settlements', { run: (f) => service.getSettlements(f) }),
  hourly: analyticsHandler('hourly', { run: (f) => service.getHourly(f) }),
  dashboard: analyticsHandler('dashboard', {
    extraParams: ['granularity'],
    parseExtras: granularityExtras,
    run: (f, x) => service.getDashboard(f, { granularity: x.granularity }),
  }),
};
