const { query } = require('../config/db');
const { buildWhere, addOneDay } = require('../utils/filters');

// All aggregation happens in MySQL: each query returns at most a few hundred rows of
// aggregates, never raw line items. Every function receives already-validated filters.

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function getFilterOptions() {
  const [outlets, categories, orderTypes, settlements, brands, range, run] = await Promise.all([
    query('SELECT DISTINCT outlet_name AS v FROM order_summary ORDER BY v'),
    query('SELECT DISTINCT item_group AS v FROM order_lines ORDER BY v'),
    query('SELECT DISTINCT order_type AS v FROM order_summary ORDER BY v'),
    query('SELECT DISTINCT settlement AS v FROM order_summary ORDER BY v'),
    query('SELECT DISTINCT brand AS v FROM order_lines ORDER BY v'),
    query('SELECT DATE(MIN(order_datetime)) AS minDate, DATE(MAX(order_datetime)) AS maxDate FROM order_summary'),
    query(`SELECT id, finished_at AS importedAt, imported_rows AS importedRows, rejected_rows AS rejectedRows
           FROM import_runs WHERE status = 'succeeded' ORDER BY id DESC LIMIT 1`),
  ]);
  const pick = (rows) => rows.map((r) => r.v);
  return {
    outlets: pick(outlets),
    categories: pick(categories),
    orderTypes: pick(orderTypes),
    settlements: pick(settlements),
    brands: pick(brands),
    minDate: range[0].minDate,
    maxDate: range[0].maxDate,
    dataVersion: run[0] ? run[0].id : 0,
    lastImport: run[0] || null,
  };
}

/**
 * Table and measure expressions for order-level questions, defined once. Without a category
 * filter the one-row-per-order summary gives exact results from far fewer rows. With one, only
 * matching lines may count, so the line items are needed and orders must be de-duplicated.
 */
function orderSource(filters) {
  return filters.category
    ? { table: 'order_lines', lines: 'COUNT(*)', orders: 'COUNT(DISTINCT bill_no)', units: 'SUM(quantity)', revenue: 'SUM(line_revenue)' }
    : { table: 'order_summary', lines: 'SUM(line_count)', orders: 'COUNT(*)', units: 'SUM(units)', revenue: 'SUM(revenue)' };
}

/**
 * Small cube (a few hundred rows) over every order-level dimension. An order has exactly one
 * outlet, type, settlement and hour, so its counts can be summed along any of them: one query
 * answers the KPIs and four breakdowns.
 */
async function getOrderCube(filters) {
  const where = buildWhere(filters);
  const src = orderSource(filters);
  const rows = await query(
    `SELECT outlet_name AS outlet, order_type AS orderType, settlement, HOUR(order_datetime) AS hour,
            ${src.lines} AS \`lines\`, ${src.orders} AS orders, ${src.units} AS units, ${src.revenue} AS revenue,
            DATE(MIN(order_datetime)) AS firstDate, DATE(MAX(order_datetime)) AS lastDate
     FROM ${src.table} ${where.sql}
     GROUP BY outlet_name, order_type, settlement, hour`,
    where.params,
  );
  return rows.map((r) => ({ ...r, lines: Number(r.lines), orders: Number(r.orders), units: Number(r.units), revenue: Number(r.revenue) }));
}

function rollUp(cube, dimension) {
  const groups = new Map();
  for (const row of cube) {
    const g = groups.get(row[dimension]) || { [dimension]: row[dimension], revenue: 0, orders: 0, units: 0 };
    g.revenue += row.revenue;
    g.orders += row.orders;
    g.units += row.units;
    groups.set(row[dimension], g);
  }
  return [...groups.values()].map((g) => ({ ...g, revenue: round2(g.revenue) }));
}

function summarise(cube) {
  const total = (key) => cube.reduce((sum, row) => sum + row[key], 0);
  const totalRecords = total('lines');
  const totalOrders = total('orders');
  const totalRevenue = round2(total('revenue'));
  const dates = cube.flatMap((r) => [r.firstDate, r.lastDate]).sort(); // ISO dates sort as text
  return {
    totalRecords,
    totalRevenue,
    totalOrders,
    unitsSold: total('units'),
    activeOutlets: new Set(cube.map((r) => r.outlet)).size,
    // Matching line revenue / matching orders (see README "Metric definitions").
    avgOrderValue: totalOrders ? round2(totalRevenue / totalOrders) : 0,
    avgLinesPerOrder: totalOrders ? round2(totalRecords / totalOrders) : 0,
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
  };
}

const outletsFrom = (cube) => rollUp(cube, 'outlet')
  .map((o) => ({ ...o, avgOrderValue: o.orders ? round2(o.revenue / o.orders) : 0 }))
  .sort((a, b) => b.revenue - a.revenue);
const orderTypesFrom = (cube) => rollUp(cube, 'orderType').sort((a, b) => b.orders - a.orders);
const settlementsFrom = (cube) => rollUp(cube, 'settlement').sort((a, b) => b.orders - a.orders);
const hourlyFrom = (cube) => rollUp(cube, 'hour').sort((a, b) => a.hour - b.hour);

const getSummary = async (filters) => summarise(await getOrderCube(filters));
const getOutlets = async (filters) => outletsFrom(await getOrderCube(filters));
const getOrderTypes = async (filters) => orderTypesFrom(await getOrderCube(filters));
const getSettlements = async (filters) => settlementsFrom(await getOrderCube(filters));
const getHourly = async (filters) => hourlyFrom(await getOrderCube(filters));

const GRANULARITY_SQL = {
  day: 'DATE(order_datetime)',
  // Monday of the ISO week; edge weeks of a filtered range can be partial.
  week: 'DATE_SUB(DATE(order_datetime), INTERVAL WEEKDAY(order_datetime) DAY)',
  month: "DATE_FORMAT(order_datetime, '%Y-%m-01')",
};

function resolveGranularity(requested, filters, options) {
  if (requested && requested !== 'auto') return requested;
  const start = new Date(`${filters.start || options.minDate}T00:00:00Z`);
  const end = new Date(`${addOneDay(filters.end || options.maxDate)}T00:00:00Z`);
  const days = Math.round((end - start) / 86400000);
  if (days <= 92) return 'day';
  if (days <= 400) return 'week';
  return 'month';
}

async function getTrend(filters, granularity) {
  const where = buildWhere(filters);
  const src = orderSource(filters);
  const bucket = GRANULARITY_SQL[granularity]; // allowlisted key, validated by the controller
  const rows = await query(
    `SELECT ${bucket} AS period, ${src.revenue} AS revenue, ${src.orders} AS orders, ${src.units} AS units
     FROM ${src.table} ${where.sql}
     GROUP BY period ORDER BY period`,
    where.params,
  );
  return {
    granularity,
    points: rows.map((r) => ({ period: r.period, revenue: round2(r.revenue), orders: Number(r.orders), units: Number(r.units) })),
  };
}

async function getCategories(filters) {
  const where = buildWhere(filters);
  const rows = await query(
    `SELECT item_group AS category, SUM(line_revenue) AS revenue, SUM(quantity) AS units,
            COUNT(DISTINCT bill_no) AS orders
     FROM order_lines ${where.sql}
     GROUP BY item_group ORDER BY revenue DESC`,
    where.params,
  );
  return rows.map((r) => ({ category: r.category, revenue: round2(r.revenue), units: Number(r.units), orders: Number(r.orders) }));
}

const ITEM_SORTS = { revenue: 'revenue DESC', units: 'units DESC' };
// Upper bound for the dashboard's single items query (menu size is 45; bound guards growth).
const ALL_ITEMS_LIMIT = 500;

async function getItems(filters, { sort = 'revenue', limit = 10 } = {}) {
  const where = buildWhere(filters);
  const rows = await query(
    `SELECT item_name AS item, item_group AS category, SUM(line_revenue) AS revenue,
            SUM(quantity) AS units
     FROM order_lines ${where.sql}
     GROUP BY item_name, item_group
     ORDER BY ${ITEM_SORTS[sort]}, item_name
     LIMIT ?`,
    [...where.params, limit],
  );
  return rows.map((r) => ({ item: r.item, category: r.category, revenue: round2(r.revenue), units: Number(r.units) }));
}

async function getDashboard(filters, { granularity, itemLimit = 10 }) {
  // Four queries, run concurrently. Items are fetched once (the menu has 45) and ranked twice.
  const [cube, trend, categories, allItems] = await Promise.all([
    getOrderCube(filters),
    getTrend(filters, granularity),
    getCategories(filters),
    getItems(filters, { sort: 'revenue', limit: ALL_ITEMS_LIMIT }),
  ]);
  return {
    summary: summarise(cube),
    trend,
    outlets: outletsFrom(cube),
    categories,
    topItemsByRevenue: allItems.slice(0, itemLimit),
    topItemsByUnits: [...allItems]
      .sort((a, b) => b.units - a.units || a.item.localeCompare(b.item))
      .slice(0, itemLimit),
    orderTypes: orderTypesFrom(cube),
    settlements: settlementsFrom(cube),
    hourly: hourlyFrom(cube),
  };
}

// Persisted copies of the warm-up views (see warmCache); only that fixed set is ever stored.
async function loadSnapshots(dataVersion) {
  const rows = await query('SELECT cache_key AS cacheKey, payload FROM dashboard_snapshots WHERE data_version = ?', [dataVersion]);
  return new Map(rows.map((r) => [r.cacheKey, typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload]));
}

async function saveSnapshot(cacheKey, dataVersion, payload) {
  await query('REPLACE INTO dashboard_snapshots (cache_key, data_version, payload) VALUES (?, ?, ?)', [cacheKey, dataVersion, JSON.stringify(payload)]);
}

const deleteOldSnapshots = (dataVersion) => query('DELETE FROM dashboard_snapshots WHERE data_version <> ?', [dataVersion]);

module.exports = {
  getFilterOptions,
  getSummary,
  getTrend,
  getOutlets,
  getCategories,
  getItems,
  getOrderTypes,
  getSettlements,
  getHourly,
  getDashboard,
  loadSnapshots,
  saveSnapshot,
  deleteOldSnapshots,
  resolveGranularity,
  GRANULARITY_SQL,
  ITEM_SORTS,
};
