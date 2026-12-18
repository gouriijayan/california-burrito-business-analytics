-- Secondary indexes, derived from the dashboard's query patterns (see database/queries.sql).
-- Applied by the ETL *after* the bulk load: building an index once over sorted data is cheaper
-- than maintaining it on every inserted batch.
--
-- Every dashboard query has the shape
--   WHERE order_datetime >= ? AND order_datetime < ? [AND outlet_name IN (...)]
--         [AND item_group IN (...)] [AND order_type IN (...)] [AND settlement IN (...)]
--   GROUP BY <dimension>
-- Cardinalities (DATA_ANALYSIS.md): order_datetime ~110K distinct, outlet 6, item_group 7,
-- order_type 3, settlement 4. Low-cardinality columns alone are poor index leaders (an equality
-- on one outlet still matches ~10-24% of rows), so they lead only when combined with the date.

-- 1. Date-range filter (every request has one). Selective for short ranges (a week ≈ 2% of
--    rows); for the full year MySQL will correctly prefer a table scan.
CREATE INDEX idx_ol_datetime ON order_lines (order_datetime);

-- 2. Outlet + date range. Equality column first, range column second (leftmost-prefix rule):
--    MySQL seeks to (outlet, start) and reads only that outlet's rows in the range. The reverse
--    order (datetime, outlet) could not use the outlet part after a range predicate.
--    The trailing (bill_no, quantity, line_revenue) make the index COVERING for the dashboard's
--    measures, so neither filtered lookups nor `GROUP BY outlet_name` touch the base rows.
--    Measured (docs/PERFORMANCE.md): without them MySQL walked this index for GROUP BY outlet and
--    did ~300K clustered-index lookups (853 ms vs a 137 ms table scan); with them the same
--    query is an index-only scan.
CREATE INDEX idx_ol_outlet_datetime ON order_lines (outlet_name, order_datetime, bill_no, quantity, line_revenue);

-- 3. Category + date range, same reasoning and covering columns as #2.
CREATE INDEX idx_ol_group_datetime ON order_lines (item_group, order_datetime, bill_no, quantity, line_revenue);

-- 4. Order key. Supports order-level lookups and lets COUNT(DISTINCT bill_no) checks in the
--    ETL validation use an index-only scan.
CREATE INDEX idx_ol_bill_no ON order_lines (bill_no);

-- Not indexed on purpose: order_type (3 values) and settlement (4 values) alone match
-- 20-60% of rows each; a full scan is cheaper than that many random index lookups.
