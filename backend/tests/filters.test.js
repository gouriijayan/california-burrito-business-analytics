// Unit tests for filter parsing and SQL WHERE construction (no database needed).
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFilters, buildWhere, filterKey, addOneDay } = require('../utils/filters');
const { TtlCache } = require('../utils/cache');

const options = {
  outlets: ['HSR Layout', 'Koramangala'],
  categories: ['Burgers', 'Drinks'],
  orderTypes: ['Delivery', 'Dine-In'],
  settlements: ['SwiggyPay'],
};

test('empty query produces no WHERE clause', () => {
  assert.deepEqual(buildWhere(parseFilters({}, options)), { sql: '', params: [] });
});

test('end date is inclusive via an exclusive next-day upper bound', () => {
  const where = buildWhere(parseFilters({ start: '2026-03-01', end: '2026-03-31' }, options));
  assert.equal(where.sql, 'WHERE order_datetime >= ? AND order_datetime < ?');
  assert.deepEqual(where.params, ['2026-03-01 00:00:00', '2026-04-01 00:00:00']);
});

test('addOneDay handles month, year and leap-day boundaries', () => {
  assert.equal(addOneDay('2025-12-31'), '2026-01-01');
  assert.equal(addOneDay('2028-02-28'), '2028-02-29');
  assert.equal(addOneDay('2026-02-28'), '2026-03-01');
});

test('multi-value filters become parameterized IN lists', () => {
  const filters = parseFilters({ outlet: 'Koramangala,HSR Layout', category: ['Burgers'] }, options);
  const where = buildWhere(filters);
  assert.equal(where.sql, 'WHERE outlet_name IN (?, ?) AND item_group IN (?)');
  assert.deepEqual(where.params, ['HSR Layout', 'Koramangala', 'Burgers']);
});

test('values never reach the SQL text', () => {
  const where = buildWhere(parseFilters({ orderType: 'Dine-In' }, options));
  assert.ok(!where.sql.includes('Dine-In'));
});

test('rejects malformed and impossible dates', () => {
  assert.throws(() => parseFilters({ start: '01-03-2026' }, options), /YYYY-MM-DD/);
  assert.throws(() => parseFilters({ start: '2026-02-30' }, options), /valid calendar date/);
});

test('rejects inverted date ranges', () => {
  assert.throws(() => parseFilters({ start: '2026-03-02', end: '2026-03-01' }, options), /on or before/);
});

test('rejects unknown filter values, including injection attempts', () => {
  assert.throws(() => parseFilters({ outlet: 'Nowhere' }, options), (err) => err.status === 400);
  assert.throws(() => parseFilters({ outlet: "Koramangala' OR 1=1 --" }, options), (err) => err.status === 400);
});

test('rejects unexpected parameters but allows endpoint extras', () => {
  assert.throws(() => parseFilters({ foo: '1' }, options), /Unexpected/);
  assert.doesNotThrow(() => parseFilters({ limit: '5' }, options, ['limit']));
});

test('filter key is independent of value order and duplicates', () => {
  const a = filterKey(parseFilters({ outlet: 'Koramangala,HSR Layout' }, options));
  const b = filterKey(parseFilters({ outlet: 'HSR Layout,Koramangala,Koramangala' }, options));
  assert.equal(a, b);
});

test('TtlCache evicts least recently used entries and expires by TTL', async () => {
  const cache = new TtlCache({ ttlMs: 50, maxEntries: 2 });
  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a'); // a is now most recent
  cache.set('c', 3); // evicts b
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(cache.get('a'), undefined);
});

test('TtlCache.wrap shares one in-flight computation and does not cache failures', async () => {
  const cache = new TtlCache({ ttlMs: 1000, maxEntries: 10 });
  let calls = 0;
  const compute = () => new Promise((r) => { calls += 1; setTimeout(() => r(42), 10); });
  const [x, y] = await Promise.all([cache.wrap('k', compute), cache.wrap('k', compute)]);
  assert.equal(calls, 1);
  assert.equal(x.value, 42);
  assert.equal(y.value, 42);
  await assert.rejects(cache.wrap('bad', () => Promise.reject(new Error('boom'))));
  assert.equal(cache.get('bad'), undefined);
});
