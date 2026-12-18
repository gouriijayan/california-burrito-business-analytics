# Technical decisions

Each record: context, alternatives, decision, rationale, trade-offs, verification.
Measured numbers referenced here are recorded in [PERFORMANCE.md](PERFORMANCE.md).

## Architecture overview

```mermaid
flowchart LR
    X[(data.xlsx<br/>300K line items)] -->|offline, once per dataset| E[Python ETL<br/>profile · clean · validate · batch load]
    E -->|staging table + atomic swap| M[(MySQL 8<br/>order_lines + import_runs)]
    B[Express API<br/>filters · parameterized SQL · TTL cache] -->|pooled connections| M
    R[React SPA<br/>Vite · Recharts] -->|GET /api/... JSON aggregates| B
    B -->|serves built SPA, same origin| R
```

| Component | Responsibility |
|---|---|
| Python ETL (`scripts/`) | Read Excel once, validate/clean, batch-insert, reconcile against MySQL. Runs offline, never on a web request. |
| MySQL | Durable storage, indexed filtering, all aggregation (SUM / COUNT DISTINCT / GROUP BY). |
| Express (`backend/`) | Validate query parameters, build one parameterized WHERE clause, run aggregate queries, cache results, serve the React build. |
| React (`frontend/`) | Filter state, fetching aggregates, charts, KPI cards, loading/error/empty states. |

Request flow: user changes a filter → React updates state → one `GET /api/analytics/dashboard?…`
(previous request aborted) → Express validates filters → cache lookup → on miss, the aggregate
queries run in parallel on the pool → JSON (a few KB) → React re-renders KPIs and charts.

## TD-01 Data handling strategy: offline ETL into MySQL, aggregate in SQL
- **Context:** 300K rows; the Excel load alone takes 32.6 s and ~157 MB (measured). The dashboard
  re-aggregates under arbitrary filter combinations.
- **Alternatives:**

| Approach | Startup | Memory | Filtered query cost | Concurrency | Deploy complexity | Verdict |
|---|---|---|---|---|---|---|
| 1. Read Excel per request | — | 157 MB per request | ≥ 30 s | very poor | low | Unusable |
| 2. Load Excel into Node memory at boot | ≥ 30 s boot | ~150–300 MB heap | JS loops O(n) per request | single process | low | Slow cold starts on a free host; reimplements GROUP BY in JS |
| 3. Aggregate everything in Python | n/a | — | — | — | second web server | Duplicates the API tier |
| 4. SQLite file | fast | low | good | single writer, file on disk | needs persistent disk (Render free has none) | Viable locally, awkward to host |
| 5. **MySQL** | instant | DB-managed | indexed / SQL aggregates | pooled, concurrent | managed DB needed | **Selected** |
| 6. Precomputed aggregate tables only | instant | tiny | very fast | good | extra ETL step | Cannot answer arbitrary filter combos + distinct order counts exactly |

- **Decision:** Python ETL loads a single MySQL table; Express runs SQL aggregates; a bounded
  in-memory cache covers repeat filter combinations.
- **Rationale:** a relational engine already implements filtering, indexing and grouping with
  predictable cost; the API transfers kilobytes of aggregates instead of megabytes of rows.
  300K rows does not need distributed processing — one MySQL instance aggregates it in a fraction
  of a second.
- **Trade-offs:** requires a hosted database (extra service) and an import step after data changes.
- **Verification:** reconciliation (`validate_data.py`) and benchmarks (`benchmark.py`).

## TD-02 Python for ingestion, Node.js for serving
- Python/pandas has the most reliable Excel reader (openpyxl) and convenient vectorised
  validation; ingestion is a batch job, so its 30 s Excel parse is paid once.
- Node/Express serves many small concurrent I/O-bound requests well and shares JavaScript with
  the React frontend. Only one web server exists; Python never serves HTTP.

## TD-03 Single denormalised fact table
- **Context:** read-heavy analytics; every query filters on order attributes (date, outlet, type,
  settlement) and item attributes (category) together.
- **Alternatives:** (A) one `order_lines` table with order attributes repeated per line;
  (B) normalised `orders`, `order_items`, `outlets`, `menu_items`.
- **Decision:** A.
- **Rationale:** no joins on the hot path, one WHERE builder for every endpoint, simple ETL.
  Data is immutable after import, so update anomalies cannot occur. Repeated strings cost
  ~20–40 MB at this size — negligible.
- **Trade-offs:** order-level metrics need `COUNT(DISTINCT bill_no)` rather than `COUNT(*)` on an
  orders table; larger rows than a normalised design. Hosted measurements later justified adding a
  derived order-level table for reads (TD-10).

## TD-04 Order identity = BillNo
Verified in [DATA_ANALYSIS.md](DATA_ANALYSIS.md): 110,478 BillNos, each with exactly one outlet,
timestamp, order type and settlement. The ETL re-checks this on every import.

## TD-05 Revenue as a STORED generated column
- **Alternatives:** compute `unit_price * quantity` in every query; ETL-computed plain column;
  generated column.
- **Decision:** `line_revenue DECIMAL(12,2) AS (unit_price * quantity) STORED`.
- **Rationale:** the database guarantees consistency (cannot drift from price × quantity),
  queries read `SUM(line_revenue)`, and the column can be part of an index. Cost: 6 bytes/row.

## TD-06 One consolidated dashboard endpoint (+ focused endpoints)
- **Alternatives:** ~9 per-chart endpoints; one endpoint returning everything.
- **Decision:** `GET /api/analytics/dashboard` returns all sections for a filter set (queries
  run in parallel on the pool, result cached as one entry); per-section endpoints remain for
  reuse/testing and CSV export.
- **Rationale:** one HTTP round trip per filter change, one cache entry, consistent snapshot;
  payload stays small (aggregates only). Trade-off: all charts share one loading state.

## TD-07 Hosting: Render web service + Aiven MySQL
- **Context:** deployment is mandatory; the stack needs a Node runtime and a MySQL database.
- **Alternatives:** Railway (MySQL + Node in one project; usage-billed after trial), Azure
  (App Service + Azure Database for MySQL; heavier setup), Vercel/Netlify (static + serverless;
  no managed MySQL, cold-started functions).
- **Decision:** Render free web service running Express, which also serves the built React app;
  Aiven free-tier managed MySQL 8 over TLS.
- **Rationale:** both have no-cost tiers, Render deploys directly from GitHub, Aiven is real MySQL 8.
  One public URL means no CORS configuration in production.
- **Trade-offs:** Render free instances sleep after ~15 minutes idle (first request is slow);
  Aiven free tier has limited CPU/storage.
- **Verification:** live URL smoke test.

## TD-08 Four secondary indexes, two of them covering
- **Context:** every request filters on date and often on outlet or category; many group by them.
- **Alternatives:** index every filter column; date index only; non-covering composites (tried first).
- **Decision:** `(order_datetime)`, `(bill_no)`, and covering composites on outlet + date and
  category + date. No index on `order_type`/`settlement` (3 and 4 values: poor selectivity).
- **Rationale:** equality column before the range column lets both parts be used. The non-covering
  version made `GROUP BY outlet_name` slower than a table scan; adding the measure columns fixed it.
- **Trade-offs:** more index storage and a longer import; order-type/settlement filters still scan.
- **Verification:** before/after timings and plans in PERFORMANCE.md.

## TD-09 In-process cache with startup warm-up
- **Context:** full-year aggregations read every row, and the data only changes on import.
- **Alternatives:** no cache; Redis; pre-aggregated tables.
- **Decision:** bounded `Map` cache keyed by dataset version and filters, warmed with 21 broad views.
- **Trade-offs:** per process; uncommon broad combinations still pay for a scan. Surviving restarts
  and reducing the scan cost are covered by TD-10.

## TD-10 Order-level summary table, combined query and saved views
- **Context:** local timings suggested SQL over `order_lines` was enough. On the hosted Aiven free plan
  (32 MB buffer pool) the uncached dashboard took 11–16 s: eight concurrent scans competed for a small
  server. Render's free tier also restarts after idling, which empties the in-memory cache.
- **Alternatives:** a paid database; daily pre-aggregates (the item-level one kept 203,628 rows, little
  reduction); binary text collation (no clear gain); loading rows into Node (moves aggregation out of SQL).
- **Decision:** (1) the ETL also builds `order_summary`, one row per order; (2) one grouped query over it
  feeds the KPIs and four breakdowns, so a dashboard needs 4 queries instead of 8; (3) the 24 warmed views
  are stored in `dashboard_snapshots` and reloaded after a restart.
- **Trade-offs:** order attributes are stored twice, and category filters need a second source
  (`order_lines`). Both are chosen in one function (`orderSource`), and both tables are swapped in one
  atomic rename. The web process needs write access to the snapshot table.
- **Verification:** an API test requires identical dashboards from both sources; the import reconciles
  the summary with the source; hosted before/after timings are in PERFORMANCE.md.

## Security considerations
- Secrets only in environment variables; `.env` git-ignored. DB connection uses TLS in production.
- All SQL parameterized; dynamic identifiers (sort/limit) only from allowlists.
- API returns aggregates only — no endpoint exposes raw line items.
- `helmet` security headers; CORS restricted to configured dev origins (production is same-origin).
- The raw dataset and assessment document are never committed.

## Future scalability
- 10–100× data: add a pre-aggregated daily summary table (date × outlet × category × type ×
  settlement) refreshed by the ETL, for category and item queries.
- More users / instances: move the per-process cache to a shared cache or HTTP caching with ETags.
- Frequent updates: incremental loads keyed on `bill_no` instead of full reimport.
