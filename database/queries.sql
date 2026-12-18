-- Reference versions of the queries the API runs (backend/services/analyticsService.js).
-- The API builds the same WHERE clause with placeholders; literal values here are examples.
-- Date filters use a half-open range [start 00:00, end+1 day 00:00) on the raw column so
-- the index on order_datetime stays usable (no DATE(order_datetime) in WHERE).

SET @start = '2025-06-17 00:00:00', @end_exclusive = '2026-06-17 00:00:00';

-- KPI summary. Orders are distinct bill numbers, never COUNT(*) (one order = 1-6 lines).
SELECT COUNT(*)                                  AS total_records,
       COALESCE(SUM(line_revenue), 0)            AS total_revenue,
       COUNT(DISTINCT bill_no)                   AS total_orders,
       COALESCE(SUM(quantity), 0)                AS units_sold,
       COUNT(DISTINCT outlet_name)               AS active_outlets,
       COALESCE(SUM(line_revenue), 0) / NULLIF(COUNT(DISTINCT bill_no), 0) AS avg_order_value
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive;

-- Revenue trend (daily; the API switches to weekly/monthly for long ranges).
SELECT DATE(order_datetime) AS period, SUM(line_revenue) AS revenue,
       COUNT(DISTINCT bill_no) AS orders
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive
GROUP BY period ORDER BY period;

-- Monthly trend.
SELECT DATE_FORMAT(order_datetime, '%Y-%m-01') AS period, SUM(line_revenue) AS revenue,
       COUNT(DISTINCT bill_no) AS orders
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive
GROUP BY period ORDER BY period;

-- Outlet performance.
SELECT outlet_name, SUM(line_revenue) AS revenue, COUNT(DISTINCT bill_no) AS orders,
       SUM(quantity) AS units
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive
GROUP BY outlet_name ORDER BY revenue DESC;

-- Category performance (revenue and units are reported separately, never mixed).
SELECT item_group, SUM(line_revenue) AS revenue, SUM(quantity) AS units,
       COUNT(DISTINCT bill_no) AS orders_containing
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive
GROUP BY item_group ORDER BY revenue DESC;

-- Top items, bounded.
SELECT item_name, item_group, SUM(line_revenue) AS revenue, SUM(quantity) AS units
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive
GROUP BY item_name, item_group ORDER BY revenue DESC LIMIT 10;

-- Order-type mix: an order has exactly one type, so distinct orders are the right unit.
SELECT order_type, COUNT(DISTINCT bill_no) AS orders, SUM(line_revenue) AS revenue
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive
GROUP BY order_type ORDER BY orders DESC;

-- Settlement / channel mix.
SELECT settlement, COUNT(DISTINCT bill_no) AS orders, SUM(line_revenue) AS revenue
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive
GROUP BY settlement ORDER BY orders DESC;

-- Busiest hours.
SELECT HOUR(order_datetime) AS hour_of_day, COUNT(DISTINCT bill_no) AS orders,
       SUM(line_revenue) AS revenue
FROM order_lines
WHERE order_datetime >= @start AND order_datetime < @end_exclusive
GROUP BY hour_of_day ORDER BY hour_of_day;

-- Selective example served by idx_ol_outlet_datetime.
SELECT SUM(line_revenue) AS revenue, COUNT(DISTINCT bill_no) AS orders
FROM order_lines
WHERE outlet_name IN ('Koramangala')
  AND order_datetime >= '2026-03-01' AND order_datetime < '2026-03-08';
