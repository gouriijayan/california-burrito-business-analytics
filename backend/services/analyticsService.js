const { query } = require('../config/db');
const { buildWhere, addOneDay } = require('../utils/filters');

// All aggregation happens in MySQL: each query returns at most a few hundred rows of
// aggregates, never raw line items. Every function receives already-validated filters.

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function getFilterOptions() {
  const [outlets, categories, orderTypes, settlements, brands, range, run] = await Promise.all([
    query('SELECT DISTINCT outlet_name AS v FROM order_lines ORDER BY v'),
    query('SELECT DISTINCT item_group AS v FROM order_lines ORDER BY v'),
    query('SELECT DISTINCT order_type AS v FROM order_lines ORDER BY v'),
    query('SELECT DISTINCT settlement AS v FROM order_lines ORDER BY v'),
    query('SELECT DISTINCT brand AS v FROM order_lines ORDER BY v'),
    query('SELECT DATE(MIN(order_datetime)) AS minDate, DATE(MAX(order_datetime)) AS maxDate FROM order_lines'),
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

async function getSummary(filters) {
  const where = buildWhere(filters);
  const [row] = await query(
    `SELECT COUNT(*) AS totalRecords,
            COALESCE(SUM(line_revenue), 0) AS totalRevenue,
            COUNT(DISTINCT bill_no) AS totalOrders,
            COALESCE(SUM(quantity), 0) AS unitsSold,
            COUNT(DISTINCT outlet_name) AS activeOutlets,
            DATE(MIN(order_datetime)) AS firstDate,
            DATE(MAX(order_datetime)) AS lastDate
     FROM order_lines ${where.sql}`,
    where.params,
  );
  const totalOrders = Number(row.totalOrders);
  return {
    totalRecords: Number(row.totalRecords),
    totalRevenue: round2(row.totalRevenue),
    totalOrders,
    unitsSold: Number(row.unitsSold),
    activeOutlets: Number(row.activeOutlets),
    // Matching line revenue / matching orders (see README "Metric definitions").
    avgOrderValue: totalOrders ? round2(row.totalRevenue / totalOrders) : 0,
    avgLinesPerOrder: totalOrders ? round2(row.totalRecords / totalOrders) : 0,
    firstDate: row.firstDate,
    lastDate: row.lastDate,
  };
}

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
  const bucket = GRANULARITY_SQL[granularity]; // allowlisted key, validated by the controller
  const rows = await query(
    `SELECT ${bucket} AS period, SUM(line_revenue) AS revenue, COUNT(DISTINCT bill_no) AS orders,
            SUM(quantity) AS units
     FROM order_lines ${where.sql}
     GROUP BY period ORDER BY period`,
    where.params,
  );
  return {
    granularity,
    points: rows.map((r) => ({ period: r.period, revenue: round2(r.revenue), orders: Number(r.orders), units: Number(r.units) })),
  };
}

async function getOutlets(filters) {
  const where = buildWhere(filters);
  const rows = await query(
    `SELECT outlet_name AS outlet, SUM(line_revenue) AS revenue, COUNT(DISTINCT bill_no) AS orders,
            SUM(quantity) AS units
     FROM order_lines ${where.sql}
     GROUP BY outlet_name ORDER BY revenue DESC`,
    where.params,
  );
  return rows.map((r) => ({
    outlet: r.outlet,
    revenue: round2(r.revenue),
    orders: Number(r.orders),
    units: Number(r.units),
    avgOrderValue: r.orders ? round2(r.revenue / r.orders) : 0,
  }));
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
            SUM(quantity) AS units, COUNT(DISTINCT bill_no) AS orders
     FROM order_lines ${where.sql}
     GROUP BY item_name, item_group
     ORDER BY ${ITEM_SORTS[sort]}, item_name
     LIMIT ?`,
    [...where.params, limit],
  );
  return rows.map((r) => ({ item: r.item, category: r.category, revenue: round2(r.revenue), units: Number(r.units), orders: Number(r.orders) }));
}

async function getOrderTypes(filters) {
  const where = buildWhere(filters);
  const rows = await query(
    `SELECT order_type AS orderType, COUNT(DISTINCT bill_no) AS orders, SUM(line_revenue) AS revenue
     FROM order_lines ${where.sql}
     GROUP BY order_type ORDER BY orders DESC`,
    where.params,
  );
  return rows.map((r) => ({ orderType: r.orderType, orders: Number(r.orders), revenue: round2(r.revenue) }));
}

async function getSettlements(filters) {
  const where = buildWhere(filters);
  const rows = await query(
    `SELECT settlement, COUNT(DISTINCT bill_no) AS orders, SUM(line_revenue) AS revenue
     FROM order_lines ${where.sql}
     GROUP BY settlement ORDER BY orders DESC`,
    where.params,
  );
  return rows.map((r) => ({ settlement: r.settlement, orders: Number(r.orders), revenue: round2(r.revenue) }));
}

async function getHourly(filters) {
  const where = buildWhere(filters);
  const rows = await query(
    `SELECT HOUR(order_datetime) AS hour, COUNT(DISTINCT bill_no) AS orders, SUM(line_revenue) AS revenue
     FROM order_lines ${where.sql}
     GROUP BY hour ORDER BY hour`,
    where.params,
  );
  return rows.map((r) => ({ hour: Number(r.hour), orders: Number(r.orders), revenue: round2(r.revenue) }));
}

async function getDashboard(filters, { granularity, itemLimit = 10 }) {
  // Independent aggregates run concurrently on separate pooled connections. Items are fetched
  // once (the menu has ~45 items) and ranked both ways in JS, saving a second full scan.
  const [summary, trend, outlets, categories, allItems, orderTypes, settlements, hourly] = await Promise.all([
    getSummary(filters),
    getTrend(filters, granularity),
    getOutlets(filters),
    getCategories(filters),
    getItems(filters, { sort: 'revenue', limit: ALL_ITEMS_LIMIT }),
    getOrderTypes(filters),
    getSettlements(filters),
    getHourly(filters),
  ]);
  const topItemsByRevenue = allItems.slice(0, itemLimit);
  const topItemsByUnits = [...allItems]
    .sort((a, b) => b.units - a.units || a.item.localeCompare(b.item))
    .slice(0, itemLimit);
  return { summary, trend, outlets, categories, topItemsByRevenue, topItemsByUnits, orderTypes, settlements, hourly };
}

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
  resolveGranularity,
  GRANULARITY_SQL,
  ITEM_SORTS,
};
