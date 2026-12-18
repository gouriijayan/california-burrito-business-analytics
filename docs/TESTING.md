# Testing

Results recorded 2026-12-18 against the real dataset in local MySQL 8.0.45. Line coverage was not measured.

## How to run
```bash
npm test --prefix backend                 # unit + API tests (API tests need an imported database)
python scripts/validate_data.py           # Excel vs MySQL
python scripts/verify_api.py --base URL   # Excel vs API, 10 filter combinations
```

## Data correctness
| Scenario | Expected | Actual | Status |
|---|---|---|---|
| Row accounting | imported + rejected = 300,000 | 300,000 + 0 | Pass |
| Totals, date range, revenue and orders per outlet/category/type/settlement, monthly revenue | Excel = MySQL | 16/16 checks equal | Pass |
| Filtered API summaries (single day, open-ended range, multi-value, combined, empty) | Excel = API | 10/10 cases equal | Pass |
| Breakdowns sum to KPI totals | equal | equal | Pass |
| Order summary vs line items as the source | identical dashboards | identical (3 filter sets) | Pass |
| Hosted Aiven database | same 16 totals and 10 filter cases as Excel | 16/16 and 10/10 | Pass |
| Orders counted once across their line items | 110,478, not 300,000 | 110,478 | Pass |
| Re-import without `--replace` | refuses, data untouched | refused | Pass |
| Re-import with `--replace` | staging reconciled, atomic swap | run 2 succeeded, 300,000 rows | Pass |

Rejection rules (negative price, non-positive quantity, unparseable dates, missing values) exist in the
ETL, but the source has no such rows, so they have **not** been exercised by a test.

## Backend: 22 automated tests, all passing
Filter parsing, inclusive end dates, leap days, parameterized `IN` lists, unknown/injection values (400),
unexpected parameters (400), cache eviction/TTL/shared computation, reconciled totals, empty ranges,
404/405 responses.

Database down: checked manually (wrong port) — health and analytics return 503 with no internals. Not automated.

## Frontend: checked in a browser
| Scenario | Actual | Status |
|---|---|---|
| Initial render, KPIs equal to API | ₹6.95 Cr, 1,10,478 orders, 3,00,000 records | Pass |
| Outlet + date preset | KPIs, charts, chips and URL update; trend switches to daily | Pass |
| Reset | all-data values and clean URL | Pass |
| Empty result (Dineout + Delivery) | message with reset button, export disabled | Pass |
| Failed request, then Retry | error message, then data returns | Pass |
| Three quick preset clicks | one request, last selection shown | Pass |
| CSV export | filters and totals match the screen | Pass |
| 375 px width | no horizontal overflow | Pass |
| Console errors | none | Pass |

These were manual or scripted one-off checks; there is no frontend test suite in the repository.

Clean clone: `npm ci` and the production build from the Deployment section succeed. The README's Python steps
also work in a new virtual environment: requirements install, `import_data.py` refuses to overwrite the
already filled local database, and `validate_data.py` passes.

## Issues found and fixed
- `GROUP BY outlet_name` used a slow non-covering index scan → covering indexes.
- Partial first/last weeks looked like a sales collapse → marked as partial periods.
- Filter debounce delayed the first load by 250 ms → skipped on first load.
- Response body contained its own timing, which defeated ETag revalidation → moved to a header only.

## Live site
Checked on 2026-12-18 at https://california-burrito-analytics-rmax.onrender.com.

| Check | Result |
|---|---|
| `verify_api.py`: 10 filter cases against the Excel file | 10/10 match |
| KPIs, 6 charts, outlet + 30-day filter, reset, in a browser | Pass, no console errors |
| 375 px width | No horizontal overflow |
| Invalid date, unknown outlet, unknown path, POST | 400, 400, 404, 405 with JSON messages |
| SQL-injection probe | 403 from the host's Cloudflare layer; it did not reach the app |
| HTTP | Redirects to HTTPS |
| Repeat request with `ETag` | 304 |
| CSV export with outlet and date filters | Filters and totals match the screen |
| First response after sitting idle | 12.5 s in one measurement |
