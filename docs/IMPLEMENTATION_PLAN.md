# Implementation plan and requirements traceability

Priority: P0 = mandatory in the assessment, P1 = high-value, P2 = optional.

| # | Requirement | Pri | Implementation | Evidence | Status |
|---|---|---|---|---|---|
| R1 | Handle ~300K rows, with reasoning | P0 | `scripts/import_data.py`, TECHNICAL_DECISIONS | 300,000 imported, 0 rejected; 16/16 checks on local and hosted databases | Done |
| R2 | Understand the dataset | P0 | `scripts/profile_data.py`, DATA_ANALYSIS | Profile output documented | Done |
| R3 | Total records and KPIs | P0 | `analyticsService.js` (`summarise`), `KPISummary.jsx` | Live totals equal Excel | Done |
| R4 | Aggregated statistics | P0 | `analyticsService.js` | API tests: breakdowns sum to the KPIs | Done |
| R5 | At least 2 chart types | P0 | `Charts.jsx` | Line, bar, donut and column charts render on the live site | Done |
| R6 | Relevant filters | P0 | `utils/filters.js`, `FilterBar.jsx` | 10/10 live filter cases equal Excel | Done |
| R7 | Efficient queries and performance | P0 | `indexes.sql`, `order_summary`, `cache.js` | PERFORMANCE.md, local and live timings | Done |
| R8 | Smooth user experience | P0 | `Dashboard.jsx`, `States.jsx` | Loading, empty, error and retry states checked locally in a browser | Done |
| R9 | Live deployment | P0 | `render.yaml`, Render + Aiven | https://california-burrito-analytics-rmax.onrender.com verified (TESTING.md) | Done |
| R10 | Public repository, clean structure, commit history | P0 | GitHub | Incremental commits; no dataset or secrets committed | Done |
| R11 | README: setup, architecture, data, database, trade-offs, assumptions, URL | P0 | `README.md` | All sections present; Node build and Python setup tested from clean clones (import into an empty database was tested on the hosted one) | Done |
| B1 | Advanced filtering | P1 | `FilterBar.jsx` | Multi-select, presets and shareable URLs | Done |
| B2 | Data export | P1 | `utils/csv.js` | CSV contents checked locally and on the live site | Done |
| B3 | Responsive design | P1 | `App.css` | No overflow at 375 px on the live site | Done |
| B4 | AI-generated insights | P1 | `utils/insights.js` | Insights are computed by fixed rules from the API data, not by AI | Partial |
| B5 | Caching | P1 | `cache.js`, `dashboard_snapshots` | Cached live responses about 0.2 s | Done |
| B6 | Infrastructure automation | P2 | `render.yaml` | Blueprint deployed the live service; the database was created by hand | Partial |
| B7 | Authentication | P2 | — | Not implemented: the live dashboard is public | Not done |

## Phase checklist
- [x] 0 Initialization (docs, git, GitHub)
- [x] 1 Dataset analysis
- [x] 2 Architecture
- [x] 3 Database design
- [x] 4 ETL + reconciliation
- [x] 5 Backend API
- [x] 6 Frontend dashboard
- [x] 7 Integration
- [x] 8 Performance
- [x] 9 Optional enhancements
- [x] 10 Testing
- [x] 11 Deployment
- [x] 12 Final documentation
