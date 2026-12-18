# Implementation plan and requirements traceability

Priority: P0 = mandatory in the assessment, P1 = high-value, P2 = optional.

| # | Requirement (assessment) | Planned implementation | Pri | Acceptance criteria | Verification | Status |
|---|---|---|---|---|---|---|
| R1 | Ingest/serve ~300K rows with reasoning | Python ETL → MySQL; Express serves SQL aggregates | P0 | All source rows imported or accounted for | `validate_data.py` reconciliation | Planned |
| R2 | Analyse/understand dataset | `profile_data.py`, docs/DATA_ANALYSIS.md | P0 | Row count, types, quality, order identity documented | Script output | Planned |
| R3 | Summary metrics: total records + KPIs | `/api/analytics/summary`, KPI cards | P0 | Records, revenue, orders, AOV, units, outlets shown | API vs Python totals | Planned |
| R4 | Aggregated statistics | Outlet, category, item, order-type, settlement, hourly aggregates | P0 | Each aggregate sums to KPI totals | API tests | Planned |
| R5 | ≥2 visualization types | Line (trend), bar (outlet/menu), donut (order type), column (hourly) | P0 | Charts render with live data | Browser check | Planned |
| R6 | Relevant filtering | Date range, outlet, category, order type, settlement | P0 | All KPIs/charts respond consistently | API tests + browser | Planned |
| R7 | Efficient queries / performance | Server-side aggregation, indexes, pooling, cache | P0 | Measured timings documented | `benchmark.py`, EXPLAIN | Planned |
| R8 | Smooth UX | Loading/error/empty states, request cancellation | P0 | No blank charts, no stale results | Browser check | Planned |
| R9 | Live deployment (mandatory) | Render web service + Aiven MySQL | P0 | Public HTTPS URL verified with real data | Live smoke test | Planned |
| R10 | Public GitHub repo, clean structure, commit history | `california-burrito-business-analytics` | P0 | Incremental pushed commits, no data/secrets | `git log`, GitHub | Planned |
| R11 | README (setup, architecture, data, DB, trade-offs, assumptions, URL) | README.md + docs/ | P0 | All sections present, instructions tested | Review | Planned |
| B1 | Advanced filtering | Multi-select outlets/categories, date presets | P1 | Combined filters work | API tests | Planned |
| B2 | Data export | CSV export of filtered aggregates | P1 | CSV respects filters, escaped | Test | Planned |
| B3 | Responsive design | CSS grid + media queries | P1 | Usable at 375px | Browser resize | Planned |
| B4 | Insights | Deterministic data-driven insights from aggregates | P1 | Derived from live API data | Review | Planned |
| B5 | Caching | Bounded in-memory TTL cache keyed by filters | P1 | Cold vs warm timings measured | Benchmark | Planned |
| B6 | Infrastructure automation | `render.yaml` blueprint | P2 | Blueprint deploys service | Render | Planned |
| B7 | Authentication | Deferred unless required | P2 | — | — | Deferred |

## Phase checklist
- [ ] 0 Initialization (docs, git, GitHub)
- [ ] 1 Dataset analysis
- [ ] 2 Architecture
- [ ] 3 Database design
- [ ] 4 ETL + reconciliation
- [ ] 5 Backend API
- [ ] 6 Frontend dashboard
- [ ] 7 Integration
- [ ] 8 Performance
- [ ] 9 Optional enhancements
- [ ] 10 Testing
- [ ] 11 Deployment
- [ ] 12 Final documentation
