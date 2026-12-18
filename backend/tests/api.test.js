// Integration tests against the configured MySQL database (requires an imported dataset).
// Expected totals are the independently reconciled source figures (docs/DATA_ANALYSIS.md).
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app');
const { pool } = require('../config/db');

let server;
let base;

test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  server.close();
  await pool.end();
});

const get = async (p) => {
  const res = await fetch(base + p);
  return { status: res.status, body: await res.json(), headers: res.headers };
};

test('health reports database ok', async () => {
  const { status, body } = await get('/health');
  assert.equal(status, 200);
  assert.equal(body.database, 'ok');
});

test('unfiltered summary matches reconciled source totals', async () => {
  const { status, body } = await get('/analytics/summary');
  assert.equal(status, 200);
  const s = body.data;
  assert.equal(s.totalRecords, 300000);
  assert.equal(s.totalOrders, 110478);
  assert.equal(s.unitsSold, 434448);
  assert.equal(s.totalRevenue, 69480952);
  assert.equal(s.activeOutlets, 6);
  assert.equal(s.avgOrderValue, Math.round((69480952 / 110478) * 100) / 100);
});

test('breakdowns sum back to the summary totals', async () => {
  const { body } = await get('/analytics/dashboard');
  const d = body.data;
  const sum = (rows, key) => rows.reduce((acc, r) => acc + r[key], 0);
  const revenue = d.summary.totalRevenue;
  for (const section of ['outlets', 'categories', 'orderTypes', 'settlements', 'hourly']) {
    assert.ok(Math.abs(sum(d[section], 'revenue') - revenue) < 0.01, `${section} revenue`);
  }
  assert.ok(Math.abs(sum(d.trend.points, 'revenue') - revenue) < 0.01, 'trend revenue');
  // Order-level dimensions partition orders exactly (each order has one outlet/type/settlement/hour).
  for (const section of ['outlets', 'orderTypes', 'settlements', 'hourly']) {
    assert.equal(sum(d[section], 'orders'), d.summary.totalOrders, `${section} orders`);
  }
  // Categories do not partition orders: one order can contain several categories.
  assert.ok(sum(d.categories, 'orders') > d.summary.totalOrders);
});

test('order summary and line items give identical dashboards', async () => {
  // Selecting every category matches every row but forces the order_lines path.
  const { body: options } = await get('/filters/options');
  const everyCategory = options.data.categories.join(',');
  for (const q of ['start=2026-03-01&end=2026-04-15', 'outlet=MG Road&orderType=Delivery&end=2025-12-31', '']) {
    const fromSummary = await get(`/analytics/dashboard?${q}`);
    const fromLines = await get(`/analytics/dashboard?${q}&category=${everyCategory}`);
    assert.equal(fromLines.status, 200);
    assert.deepEqual(fromLines.body.data, fromSummary.body.data, q || 'all data');
  }
});

test('date boundaries: a single day includes the whole end day', async () => {
  const day = await get('/analytics/summary?start=2026-03-01&end=2026-03-01');
  const twoDays = await get('/analytics/summary?start=2026-03-01&end=2026-03-02');
  const next = await get('/analytics/summary?start=2026-03-02&end=2026-03-02');
  assert.ok(day.body.data.totalRecords > 0);
  assert.equal(day.body.data.totalRecords + next.body.data.totalRecords, twoDays.body.data.totalRecords);
  assert.equal(day.body.data.lastDate, '2026-03-01');
});

test('combined filters narrow results consistently', async () => {
  const all = await get('/analytics/summary?outlet=Koramangala');
  const combo = await get('/analytics/summary?outlet=Koramangala&orderType=Delivery&category=Burgers');
  assert.ok(combo.body.data.totalRecords < all.body.data.totalRecords);
  assert.equal(combo.body.data.activeOutlets, 1);
  const types = await get('/analytics/order-types?outlet=Koramangala&category=Burgers&orderType=Delivery');
  assert.deepEqual(types.body.data.map((r) => r.orderType), ['Delivery']);
});

test('a range with no data returns zeros, not errors', async () => {
  const { status, body } = await get('/analytics/dashboard?start=2030-01-01&end=2030-01-31');
  assert.equal(status, 200);
  assert.equal(body.data.summary.totalRecords, 0);
  assert.equal(body.data.summary.avgOrderValue, 0);
  assert.deepEqual(body.data.outlets, []);
});

test('second identical request is served from cache', async () => {
  await get('/analytics/categories?orderType=Takeaway');
  const { headers, body } = await get('/analytics/categories?orderType=Takeaway');
  assert.equal(headers.get('x-cache'), 'HIT');
  assert.equal(body.meta.cached, true);
});

test('invalid input returns 400 with a message and no internals', async () => {
  for (const q of ['?start=2026-13-01', '?start=2026-03-05&end=2026-03-01', '?outlet=Nowhere',
    '?bogus=1', "?category=Burgers'%20OR%201=1--"]) {
    const { status, body } = await get(`/analytics/summary${q}`);
    assert.equal(status, 400, q);
    assert.ok(body.error.message);
    assert.ok(!/sql|stack|select/i.test(JSON.stringify(body)), q);
  }
  assert.equal((await get('/analytics/items?limit=0')).status, 400);
  assert.equal((await get('/analytics/revenue-trend?granularity=hour')).status, 400);
});

test('unknown routes and methods are rejected', async () => {
  assert.equal((await get('/nope')).status, 404);
  const res = await fetch(`${base}/analytics/summary`, { method: 'POST' });
  assert.equal(res.status, 405);
});
