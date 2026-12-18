# California Burrito — Business Analytics Dashboard

A web dashboard that turns a 300,000-row Excel export of restaurant order line items into fast,
filterable analytics for operations and business teams. Built for the California Burrito Software
Developer Intern technical assessment; it is not an official California Burrito product.

**Live application:** https://california-burrito-analytics-rmax.onrender.com

It runs on a free hosting plan that sleeps when idle, so the first visit after a quiet period can take up to a minute.

## Features
- **KPIs:** recorded revenue, orders, average order value, units sold, line-item records, active outlets.
- **Charts:** revenue/orders trend (line), outlet and menu performance (bars), order-type mix (donut),
  settlement channels (bars), orders by hour (columns). Every chart has a table view.
- **Filters:** date range with presets, and multi-select outlet, category, order type and settlement.
  Filters apply to every KPI and chart and are kept in the URL, so a view can be shared.
- **Extras:** CSV export of the filtered aggregates, rule-based insights, responsive layout, in-memory
  caching, Render blueprint.
- **Not implemented:** authentication and AI-generated insights. The insights shown are calculated by fixed rules.

## Architecture

```mermaid
flowchart LR
    X[data.xlsx] -->|offline import| E[Python ETL]
    E -->|staging table, atomic swap| M[(MySQL 8)]
    A[Express API<br/>validation, SQL, cache] --> M
    R[React dashboard] -->|JSON aggregates| A
```

Excel is read once, offline. MySQL does all filtering and aggregation. Express validates filters, runs
parameterized SQL and returns under 10 KB of aggregates per dashboard request. In production Express also
serves the React build, so there is one URL and no cross-origin setup.

| Technology | Why |
|---|---|
| MySQL 8 | Filtering, indexing and grouping are what a relational database is built for. Reading the workbook takes about 31 s, so it cannot happen per request. |
| Python, pandas, OpenPyXL | Reliable Excel reading and column-wise validation in a batch job |
| Node.js, Express, mysql2 | Small I/O-bound API with pooled connections; one language across the web tier |
| React, Vite, Recharts | Component-based UI with maintained chart primitives; plain CSS and `fetch` were enough |

The alternatives considered (direct Excel reads, in-memory data, SQLite, normalised tables,
pre-aggregation, other hosts) are compared in [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md).

## Key trade-offs
| Decision | What it gives | What it costs |
|---|---|---|
| Import into MySQL instead of reading Excel directly | Indexed filtering and grouping; small responses | A hosted database, and a re-import whenever the data changes |
| One wide line-item table instead of normalised tables | No joins; one filter rule for every query | Repeated text, and orders need a distinct count |
| An extra one-row-per-order table | Uncached full-year view on the hosted database: 11–16 s → 2.7 s | Order details stored twice; category filters still read line items |
| In-process cache instead of Redis | No extra service; common views load in about 0.2 s | Not shared between servers; new filter combinations are slower the first time |
| One dashboard endpoint instead of one per chart | One request per filter change; all charts show the same data | All charts share one loading state |
| Free hosting (Render and Aiven) | No cost | The site sleeps when idle, and the database is small |

## Data processing
- **Line items are not orders.** Each row is one item; an order has 1–6 rows. `BillNo` was verified to map
  to exactly one outlet, timestamp, order type and settlement, so orders are `COUNT(DISTINCT bill_no)`.
- **Profile:** 300,000 rows, 110,478 orders, 6 outlets, 7 categories, 45 items, 17 Jun 2025 – 16 Jun 2026.
  No nulls, duplicates or negative values. 8,611 zero-price rows are complimentary dips and are kept.
- **ETL:** read → validate (rejections are counted with a reason) → insert in batches of 5,000 into a
  staging table → build indexes → reconcile → swap atomically. It took 73 s locally with 0 rows rejected.
- **Re-imports** need `--replace`; a failed import leaves the live table untouched.

Full findings: [docs/DATA_ANALYSIS.md](docs/DATA_ANALYSIS.md).

## Database design
`order_lines` holds one denormalised row per line item, because the workload is read-only and filters combine
order and item attributes. `order_summary`, derived by the import, holds one row per order and answers
everything that does not involve a category filter; measurements on the hosted database justified it (TD-10). Money is `DECIMAL`, and `line_revenue` is a generated column so it cannot
drift from price × quantity. Indexes cover date, outlet + date, category + date, and bill number; the two
composites also contain the measures so MySQL can answer from the index alone.
See [database/](database/) and TD-08.

## Metric definitions
| Metric | Calculation |
|---|---|
| Line-item records | `COUNT(*)` |
| Recorded revenue | `SUM(unit_price * quantity)`: gross sales, not profit or net revenue |
| Orders | `COUNT(DISTINCT bill_no)` |
| Units sold | `SUM(quantity)` |
| Average order value | recorded revenue ÷ orders |
| Active outlets | `COUNT(DISTINCT outlet_name)` |

With a **category** filter, revenue and units count only the matching lines, and orders are those containing
at least one match. Average order value is then spend on that category per order, not the full bill.
Category order counts overlap, because one order can contain several categories.

## API
All endpoints are `GET` and return `{ data, meta }`, or `{ error: { status, message } }` on failure.

| Endpoint | Extra parameters |
|---|---|
| `/api/live`, `/api/health` (checks the database), `/api/filters/options` | none |
| `/api/analytics/dashboard` (everything the UI needs) | `granularity` |
| `/api/analytics/revenue-trend` | `granularity`: `auto`, `day`, `week`, `month` |
| `/api/analytics/items` | `sort`: `revenue`, `units`; `limit`: 1–50 |
| `/api/analytics/` + `summary`, `outlets`, `categories`, `order-types`, `settlements`, `hourly` | none |

Analytics filters: `start`, `end` (`YYYY-MM-DD`, both inclusive), and `outlet`, `category`, `orderType`,
`settlement` (comma-separated). Example:
`/api/analytics/summary?start=2026-03-01&end=2026-03-31&outlet=Koramangala,Whitefield`.
Unknown values or parameters return 400; database outages return 503.

## Performance (300,000 rows)
| Measurement | Result |
|---|---|
| Pre-warmed dashboards: default, each single filter, date presets (local server time) | ~3 ms |
| Live site, cached dashboard (measured from a laptop, includes network) | ~0.2 s |
| Live site, uncached filter combinations tried | 0.3–3.0 s |
| Uncached full-year dashboard on the hosted database | 11–16 s → 2.7 s |
| Uncached outlet + month on the hosted database | 2.1–3.7 s → 0.24 s |
| Cache refill after a restart | 101 s → 2.5 s |
| Covering index: revenue by outlet (local median) | 1,182 → 465 ms |
| Covering index: one outlet, full year (local median) | 289 → 76 ms |

Method, query plans and a rejected optimisation: [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Run locally
Requires Node.js 20+, Python 3.11+ and MySQL 8. The dataset is not in this repository.

```bash
git clone https://github.com/gouriijayan/california-burrito-business-analytics.git
cd california-burrito-business-analytics
```

1. Create the database and user (as a MySQL admin):
   ```sql
   CREATE DATABASE cb_analytics CHARACTER SET utf8mb4;
   CREATE USER 'cb_analytics'@'localhost' IDENTIFIED BY '<password>';
   GRANT ALL ON cb_analytics.* TO 'cb_analytics'@'localhost';
   ```
2. Copy `.env.example` to `.env`, set `DB_PASSWORD`, and place the workbook at `data/data.xlsx`.
3. Import and check the data (the import creates the tables and indexes):
   ```bash
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r scripts/requirements.txt
   python scripts/import_data.py
   python scripts/validate_data.py
   ```
4. Build the dashboard and start the app at http://localhost:4000:
   ```bash
   npm ci --prefix backend
   npm ci --prefix frontend
   npm run build --prefix frontend
   npm start --prefix backend
   ```

For frontend development, also run `npm run dev --prefix frontend` (port 5173, proxies `/api`).
Run the tests with `npm test --prefix backend`. Details: [docs/TESTING.md](docs/TESTING.md).

## Deployment
[render.yaml](render.yaml) defines one Render web service that builds the frontend and runs Express. MySQL is
hosted on Aiven over verified TLS. Database credentials and the CA certificate (`DB_SSL_CA_PEM`) are entered in
Render and never committed. The hosted database is loaded from a local machine:
`ENV_FILE=.env.production python scripts/import_data.py`.

## Repository structure
```text
backend/    Express API: config, routes, controllers, services, utils, tests
frontend/   React app: components, pages, services, utils
database/   Schema, indexes and reference queries
scripts/    Profiling, import, validation, API verification, benchmarks
docs/       Data analysis, decisions, performance, testing, plan, development log
```

## Assumptions and limitations
- Amounts are assumed to be INR; the file has no currency column.
- The dataset's only brand is "Burger Town", so it is shown as context rather than offered as a filter.
- Costs, discounts, taxes, refunds and customers are not in the data, so they are not reported.
- There is no authentication: anyone with the URL can see aggregated figures. Raw rows are never exposed.
- Uncommon broad filter combinations take about 2–4 s the first time on the hosted free plan.
- Render's free instances sleep when idle, so the first visit after a pause is slow.

**Next steps at larger scale:** pre-aggregated daily item tables, incremental imports,
a shared cache for multiple instances, authentication, and monitoring.

AI assistance was also used in developing this project.
