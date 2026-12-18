# Development log

Chronological record of milestones. Times are local (IST), 2026-12-18.

## Phase 0 — Initialization
- Environment: Windows 11, 7.6 GB RAM, Node 24.14, npm 11.11, Python 3.14, MySQL 8.0 (local service), Git 2.53.
- Read the assessment document; extracted mandatory requirements, bonus items and deliverables
  into `docs/IMPLEMENTATION_PLAN.md`.
- Hosting decision: Render (web service) + Aiven (managed MySQL), both with free tiers.
- Created `.gitignore` that excludes the dataset, the assessment document, `.env` and logs.
- GitHub CLI installed and authenticated; public repo created and first commit pushed.

## Phase 1 — Dataset analysis
- `scripts/profile_data.py` profiles the workbook (32.6 s load, 300,000 rows, 157 MB in memory).
- Data is clean: no nulls, duplicates, negatives, whitespace or case issues.
- BillNo verified as a globally unique order key (110,478 orders); 8,611 zero-price dip lines kept.
- Findings in `docs/DATA_ANALYSIS.md`.

## Phase 2 — Architecture
- Compared six data-handling approaches (TECHNICAL_DECISIONS TD-01); selected offline Python ETL → MySQL
  with SQL aggregation served by Express, React SPA served from the same origin.

## Phase 3 — Database design
- `database/schema.sql`: single `order_lines` fact table (DECIMAL money, STORED generated
  `line_revenue`, `source_row` unique for traceability) and `import_runs` audit table.
- `database/indexes.sql`: 4 query-driven secondary indexes (date; outlet+date; category+date; bill_no).
- Verified all three SQL files execute on MySQL 8.0.45.

## Phase 4 — ETL
- `scripts/import_data.py`: pandas extract (30.9 s), vectorised validation with per-row rejection
  reasons, BillNo identity check, `executemany` batches of 5,000 into a staging table
  (23.5 s, ~12.7K rows/s), index build 12.1 s, staging reconciliation, atomic RENAME swap.
  Total 73.1 s. 300,000 imported, 0 rejected.
- Re-running without `--replace` refuses to touch the populated live table (verified).
- `scripts/validate_data.py`: independent pandas-vs-SQL reconciliation — 16/16 checks pass
  (records, orders, units, revenue, date range, per-outlet/category/type/settlement revenue and
  orders, monthly revenue).

## Phase 5 — Backend API
- Express 5 API: `config/db.js` (mysql2 pool), `utils/filters.js` (validation + shared parameterized
  WHERE), `utils/cache.js` (bounded TTL/LRU cache), service/controller/route layers, centralised errors,
  helmet headers, CORS limited to dev origins, GET-only API.
- Endpoints verified with curl against the real data: unfiltered summary = 300,000 records,
  110,478 orders, 434,448 units, 69,480,952.00 revenue (matches reconciliation).
- `npm test`: 21/21 pass (12 unit, 9 integration incl. breakdown-sum invariants, date boundaries,
  injection attempts, empty ranges, cache hits).
- Baseline observation: cold unfiltered `/analytics/dashboard` ≈ 3.0 s; EXPLAIN ANALYZE shows
  `GROUP BY outlet_name` choosing a non-covering index scan (853 ms) over a 137 ms table scan.
  Addressed in the performance phase.

## Phase 6 — Frontend
- Vite + React 19 + Recharts 3, plain CSS. Components: Header, FilterBar (date range, presets
  relative to the dataset's last date, multi-select outlet/category/order type/settlement, reset,
  removable active-filter chips), KPISummary (6 cards), ChartCard (loading/empty states + table view),
  charts (trend line, outlet bars, menu bars with category/item and revenue/units toggles,
  order-type donut, settlement bars, hourly columns), deterministic insights, CSV export.
- One debounced `/api/analytics/dashboard` request per filter change; AbortController cancels
  superseded requests; previous data stays visible (dimmed, "Updating…") during refetch.
- Filters sync to the URL (shareable views). Palette validated (CVD/contrast) with a palette checker.
- Browser-verified: KPIs match API (₹6.95 Cr, 1,10,478 orders, 3,00,000 records), outlet + preset
  filters, chips, URL sync, mobile 375 px (no horizontal overflow), no console errors.
- Fix during review: weekly/monthly trend edge buckets cut by the date range are flagged as partial
  (hollow marker + tooltip note) instead of looking like a sales drop.
- Observed: filtered full-year requests take 1.5–3 s cold — performance phase next.

## Phase 8 — Performance
- Added `scripts/benchmark.py` (SQL timings + EXPLAIN access paths, API timings, EXPLAIN ANALYZE).
- Covering composite indexes fixed the bad `GROUP BY outlet_name` plan (1,182 → 465 ms) and sped up
  selective outlet/category queries 3–4×.
- Prototyped and rejected an order-counter column (small, inconsistent gain).
- Dashboard: two item queries merged into one; 21 dashboard views pre-warmed at startup (~10 s);
  cache TTL 1 h with dataset-version keys. Cached views ~3 ms; uncached narrow views 0.1–0.5 s.
- First-load debounce removed (saved 250 ms). Details: docs/PERFORMANCE.md.

## Phases 9, 10 and 12 — Enhancements, testing, documentation
- CSV export, rule-based insights, presets and multi-select filters checked in the browser, together
  with empty, error/retry, reset and rapid-change behaviour.
- Added `scripts/verify_api.py`: 10/10 filtered API summaries equal the Excel source.
- Removed per-request timing from response bodies (it defeated ETag revalidation).
- Corrected over-stated figures in PERFORMANCE.md; wrote README and TESTING.md.

## Phase 11 — Deployment (database)
- Imported into Aiven MySQL 8.4 over verified TLS: 300,000 rows, 16/16 checks equal to Excel.
- First measurement there was poor (uncached dashboard 11–16 s, warm-up 101 s). Profiled on Aiven, then
  added `order_summary`, cut the dashboard from 8 to 4 queries and saved warmed views in MySQL.
  Result: 2.7 s uncached, 2.5 s warm-up after a restart. Tested and rejected: binary collation.
- Added `/api/live` so a database outage does not make the host restart the web process.

## Phase 11 — Deployment (web)
- Deployed from `render.yaml`; Render added a suffix to the name: https://california-burrito-analytics-rmax.onrender.com.
- Verified against the Excel file (10/10 filter cases) and in a browser; see TESTING.md.

## Phase 12 — Final documentation
- Added the live URL, live timings and the final traceability table.
