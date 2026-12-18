# Performance

All numbers below were measured with the scripts in this repository against the real dataset
(300,000 rows), except where marked as an estimate. Reproduce with:

```bash
python scripts/benchmark.py sql            # SQL timings + EXPLAIN access paths
python scripts/benchmark.py plan           # full EXPLAIN ANALYZE output
python scripts/benchmark.py api --base http://localhost:4000
```

## Environment (local)
- Windows 11 laptop, 8 logical CPUs, 7.6 GB RAM; other applications running. Timings vary
  noticeably between runs (see the spread in the tables), so only large differences are meaningful.
- MySQL 8.0.45 Community, default config (InnoDB buffer pool 128 MB; table data 37.6 MB,
  indexes 18.5 MB before the covering-index change → all data fits in memory).
- Node 24.14, Express 5, mysql2 pool of 10. Python 3.14 for the ETL and benchmark client.
- "First" = first execution in the run; "median"/"min" over 5 further runs (warm buffer pool).

## ETL
| Step | Time |
|---|---:|
| Excel read (pandas + openpyxl, 13.2 MB workbook) | 30.9 s |
| Transform + validate (300,000 rows) | ~4 s |
| Batch insert, `executemany`, 5,000 rows/batch | 23.5 s (~12,700 rows/s) |
| Secondary index build (after load) | 12.1 s |
| **Total import** | **73.1 s** |

Batching sends one multi-row `INSERT` and one commit per 5,000 rows: 60 round trips instead of
300,000. Building indexes after the load avoids maintaining four B-trees per inserted batch.

## SQL — baseline (initial indexes)

| Query | First (ms) | Median (ms) | Min (ms) | Access path (EXPLAIN) |
|---|---:|---:|---:|---|
| summary - all data | 536 | 809 | 646 | ALL(-) rows~298455 |
| revenue by outlet - all data | 2865 | 1182 | 1163 | index(idx_ol_outlet_datetime) rows~298455 |
| revenue by category - all data | 1484 | 1373 | 1333 | index(idx_ol_group_datetime) rows~298455 |
| items - all data | 1444 | 1353 | 1229 | ALL(-) rows~298455 |
| weekly trend - all data | 652 | 737 | 642 | ALL(-) rows~298455 |
| order types - all data | 843 | 950 | 854 | ALL(-) rows~298455 |
| hourly - all data | 873 | 698 | 564 | ALL(-) rows~298455 |
| summary - one outlet, full year | 406 | 289 | 262 | ref(idx_ol_outlet_datetime) rows~137310 |
| summary - Delivery, full year | 247 | 284 | 270 | ALL(-) rows~298455 |
| summary - one week | 40 | 28 | 27 | range(idx_ol_datetime) rows~5755 |
| summary - outlet + month | 41 | 32 | 29 | range(idx_ol_outlet_datetime) rows~5974 |
| daily trend, category + quarter | 177 | 862 | 125 | range(idx_ol_group_datetime) rows~49348 |

**Finding (EXPLAIN ANALYZE):** for `GROUP BY outlet_name` MySQL chose to walk
`idx_ol_outlet_datetime` because it is already sorted by outlet. The index did not contain
`line_revenue`/`quantity`, so every one of the 300,000 entries needed a lookup into the clustered
index: `Index scan … actual time=0.501..853`, versus `Table scan … actual time=0.09..137` for a
plain scan. An index that "matches" the GROUP BY made the query ~6× slower.

## SQL — after making the composite indexes covering

`(outlet_name, order_datetime)` → `(outlet_name, order_datetime, bill_no, quantity, line_revenue)`,
same for `item_group`. Index storage grows by roughly the size of those three columns per row.

| Query | First (ms) | Median (ms) | Min (ms) | Access path (EXPLAIN) |
|---|---:|---:|---:|---|
| summary - all data | 559 | 669 | 504 | index(idx_ol_outlet_datetime covering) |
| revenue by outlet - all data | 534 | **465** (was 1182) | 387 | index(idx_ol_outlet_datetime covering) |
| revenue by category - all data | 1033 | **682** (was 1373) | 498 | index(idx_ol_group_datetime covering) |
| items - all data | 2936 | 1982 | 1861 | ALL(-) |
| weekly trend - all data | 1216 | 885 | 843 | index(idx_ol_group_datetime covering) |
| order types - all data | 1059 | 887 | 808 | ALL(-) |
| hourly - all data | 1790 | 515 | 497 | index(idx_ol_group_datetime covering) |
| summary - one outlet, full year | 109 | **76** (was 289) | 63 | ref(idx_ol_outlet_datetime covering) |
| summary - Delivery, full year | 332 | 262 | 200 | ALL(-) |
| summary - one week | 106 | 19 | 18 | range(idx_ol_datetime) |
| summary - outlet + month | 10 | **9** (was 32) | 9 | range(idx_ol_outlet_datetime covering) |
| daily trend, category + quarter | 74 | **60** (min 125 before) | 51 | range(idx_ol_group_datetime covering) |

Selective queries (one outlet, outlet + month, category + quarter) improved 3–4×. Broad
unfiltered aggregations stay in the 0.5–0.9 s range on this machine: they must read every row
whichever access path is used (O(n)), and indexes cannot change that. Items and
order types kept the same plan (full scan); items measured slower in the second run (1353 → 1982 ms),
which I attribute to machine load but did not isolate.

## Experiment rejected: order-counter column
Hypothesis: `COUNT(DISTINCT bill_no)` dominates. Prototype: an `is_first_line` flag (1 on one line
per bill), so order counts become `SUM(is_first_line)` for order-level filters.
Results were identical to `COUNT(DISTINCT)` for every query, but the speed-up was small and
inconsistent (summary 473 → 483 ms, order types 968 → 692 ms, hourly 687 → 415 ms, weekly trend
796 → 793 ms). The scan itself dominates, so the extra column and a second, filter-dependent
code path were not worth it. Prototype reverted.

## Live site (Render free plan + Aiven free plan)
Measured from a laptop over the internet against https://california-burrito-analytics-rmax.onrender.com, server already awake; 5 repeat requests.

| Endpoint | First (ms) | First cache | Repeat median (ms) | Payload (bytes) |
|---|---:|---|---:|---:|
| `/api/health` | 220 | - | 187.8 | 145 |
| `/api/filters/options` | 942 | - | 182.1 | 475 |
| `/api/analytics/summary` | 182 | HIT | 172.7 | 262 |
| `/api/analytics/dashboard` | 159 | HIT | 210.5 | 8,120 |
| `/api/analytics/dashboard?outlet=Koramangala` | 201 | HIT | 207.3 | 7,485 |
| `/api/analytics/dashboard?orderType=Delivery` | 197 | HIT | 192.1 | 7,749 |
| `/api/analytics/dashboard?start=2026-03-01&end=2026-03-31&outlet=Koramangala` | 1046 | MISS | 178.8 | 5,808 |
| `/api/analytics/dashboard?start=2026-01-01&end=2026-03-31&category=Burgers` | 3001 | MISS | 292.0 | 9,840 |
| `/api/analytics/dashboard?start=2026-03-01&end=2026-03-07` | 344 | MISS | 187.0 | 4,704 |

Three further uncached combinations took 1.3–1.8 s. One browser page load: first byte 266 ms, dashboard data
received at 3.1 s. The first response after
sitting idle took 12.5 s in one measurement.

## Hosted database (Aiven free plan)
MySQL 8.4.13 with a 32 MB buffer pool. The Node server ran on the laptop, so each query also includes about
60 ms of network round trip. Cache disabled; repeat median of 2 (before) and 3 (after) requests.

| Endpoint | Before: first / repeat (ms) | After: first / repeat (ms) |
|---|---:|---:|
| `/api/analytics/dashboard` | 10,891 / 15,997 | 2,703 / 2,781 |
| `…?outlet=Koramangala` | 5,215 / 6,175 | 2,145 / 1,801 |
| `…?orderType=Delivery` | 15,917 / 17,095 | 3,754 / 3,727 |
| `…?start=2026-03-01&end=2026-03-31&outlet=Koramangala` | 2,086 / 3,659 | 224 / 243 |
| `…?start=2026-01-01&end=2026-03-31&category=Burgers` | 1,952 / 2,751 | 802 / 1,229 |
| `…?start=2026-03-01&end=2026-03-07` | 751 / 620 | 203 / 293 |
| Warm-up after a restart | 101 s (21 views) | 2.5 s (24 views, from saved copies) |
| Warm-up after a new import | 101 s (21 views) | 54 s (24 views computed) |

"After" = `order_summary` table, 4 queries instead of 8, and saved views (TD-10). Import to Aiven: 94 s.

**The local sections below were measured before this change** and are kept as the record of how the index
and cache decisions were made.

## API — uncached (server started with `CACHE_TTL_SECONDS=0`)

| Endpoint | First (ms) | Repeat median (ms) | Payload (bytes) |
|---|---:|---:|---:|
| `/api/health` | 160 | 3.2 | 139 |
| `/api/filters/options` | 3 | 2.9 | 475 |
| `/api/analytics/summary` | 474 | 556 | 282 |
| `/api/analytics/dashboard` | 2121 | 1917 | 8,153 |
| `/api/analytics/dashboard?outlet=Koramangala` | 1273 | 932 | 7,515 |
| `/api/analytics/dashboard?orderType=Delivery` | 1819 | 3414 | 7,817 |
| `…?start=2026-03-01&end=2026-03-31&outlet=Koramangala` | 102 | 113 | 5,837 |
| `…?start=2026-01-01&end=2026-03-31&category=Burgers` | 675 | 568 | 9,876 |
| `…?start=2026-03-01&end=2026-03-07` | 210 | 276 | 4,736 |

The dashboard endpoint runs 8 aggregate queries in parallel (the two "top items" rankings share one
query, ranked in JS). Unfiltered or single-filter full-year views therefore cost about one full scan
per query; narrower date ranges use the indexes and returned in ~0.1–0.7 s.
Before the covering indexes and the merged items query, a single uncached request to the unfiltered
dashboard took 2.97 s (one `curl` sample). The payload is ≤ 10 KB of
aggregates in every case — the 300,000 rows never leave the database.

## API — with the in-memory cache and startup warm-up

| Endpoint | First (ms) | First cache status | Repeat median (ms) |
|---|---:|---|---:|
| `/api/analytics/dashboard` | 3 | HIT (pre-warmed) | 2.6 |
| `/api/analytics/dashboard?outlet=Koramangala` | 3 | HIT (pre-warmed) | 2.4 |
| `/api/analytics/dashboard?orderType=Delivery` | 2 | HIT (pre-warmed) | 3.3 |
| `…?start=2026-03-01&end=2026-03-31&outlet=Koramangala` | 279 | MISS | 3.9 |
| `…?start=2026-01-01&end=2026-03-31&category=Burgers` | 483 | MISS | 2.6 |
| `…?start=2026-03-01&end=2026-03-07` | 451 | MISS | 2.3 |

Warm-up computes 21 dashboard views (default + each outlet, category, order type and settlement
over the full range) sequentially after startup: **~10 s** in the background.

### Caching design
- `Map`-based TTL + LRU cache, 500 entries max, 1 h TTL (the data is static between imports).
  Each dashboard entry is ~8 KB of JSON, so a full cache is a few MB (estimate, not profiled).
- Key = `dataVersion | endpoint | normalised filters | extras`. `dataVersion` is the id of the latest
  successful import run, re-read at most every 60 s; a reimport therefore changes every key and the
  cache is cleared automatically.
- Concurrent identical requests share one in-flight computation; failures are never cached.
- Limitation: per process. With several instances each warms its own cache (acceptable for one
  free-tier instance); a shared cache would be needed for horizontal scaling.
- Strong ETags let unchanged cached responses revalidate as 304s (per-request timing is sent in the
  `Server-Timing` header, not the body, so it does not change the ETag).

## Browser
- Production bundle: app JS 8.7 KB gz, React 64.6 KB gz, charts (Recharts) 132.3 KB gz, CSS
  2.7 KB gz. Hashed assets are served with `Cache-Control: immutable, max-age=1y`.
- Local initial load (cached assets): `DOMContentLoaded` 120 ms; options response at 141 ms;
  dashboard data at 430 ms, of which 250 ms was the filter debounce → debounce removed for the first
  load (now the dashboard request starts ~50 ms after the options response).
- Filter changes: one request per change (250 ms debounce for bursts of clicks), superseded requests
  aborted; cached views ~3 ms, uncached narrower views 0.1–0.7 s locally.

## Targets
| Target (aspirational) | Result (local) |
|---|---|
| Warm aggregate API < 500 ms | Met for cached views (≈ 3 ms); uncached: week and outlet + month met, category + quarter slightly over (483–675 ms) |
| Filter update < ~1 s | Met for cached and narrow views; **not met** uncached for broad multi-filter full-year combinations not covered by warm-up (≈1–3 s) |
| Initial usable dashboard < 2–3 s | Met locally (< 1 s). Live site: 3.1 s in one browser load, slightly over. |

## Remaining limitations and next steps
- Uncommon broad combinations still take about 2–4 s the first time on the hosted free plan, because item
  and category queries read line items. Larger datasets would need daily pre-aggregates for those.
- MySQL runs with default settings; tuning (e.g. buffer pool) was unnecessary at this size.
