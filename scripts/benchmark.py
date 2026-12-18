"""Reproducible SQL and API benchmarks.

Usage:
    python scripts/benchmark.py sql  [--runs 5]
    python scripts/benchmark.py api  --base http://localhost:4000 [--runs 5]
    python scripts/benchmark.py plan            # EXPLAIN ANALYZE of each query

`sql`  : runs each representative query once (first run) then N times; reports first, median, min.
`api`  : times each endpoint; the first request per URL is uncached on the server (MISS), later
         ones are cache hits unless the server runs with CACHE_TTL_SECONDS=0.
Output is Markdown, ready for docs/PERFORMANCE.md.
"""
import argparse
import io
import json
import statistics
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import connect  # noqa: E402

FULL = "1=1"
OUTLET_MONTH = "outlet_name IN ('Koramangala') AND order_datetime >= '2026-03-01' AND order_datetime < '2026-04-01'"
CATEGORY_QUARTER = "item_group IN ('Burgers') AND order_datetime >= '2026-01-01' AND order_datetime < '2026-04-01'"
WEEK = "order_datetime >= '2026-03-01' AND order_datetime < '2026-03-08'"
OUTLET_YEAR = "outlet_name IN ('Koramangala')"
ORDER_TYPE_YEAR = "order_type IN ('Delivery')"

QUERIES = [
    ("summary - all data", f"SELECT COUNT(*), SUM(line_revenue), COUNT(DISTINCT bill_no), SUM(quantity), COUNT(DISTINCT outlet_name) FROM order_lines WHERE {FULL}"),
    ("revenue by outlet - all data", f"SELECT outlet_name, SUM(line_revenue), COUNT(DISTINCT bill_no), SUM(quantity) FROM order_lines WHERE {FULL} GROUP BY outlet_name"),
    ("revenue by category - all data", f"SELECT item_group, SUM(line_revenue), SUM(quantity), COUNT(DISTINCT bill_no) FROM order_lines WHERE {FULL} GROUP BY item_group"),
    ("items - all data", f"SELECT item_name, item_group, SUM(line_revenue), SUM(quantity), COUNT(DISTINCT bill_no) FROM order_lines WHERE {FULL} GROUP BY item_name, item_group"),
    ("weekly trend - all data", f"SELECT DATE_SUB(DATE(order_datetime), INTERVAL WEEKDAY(order_datetime) DAY) p, SUM(line_revenue), COUNT(DISTINCT bill_no) FROM order_lines WHERE {FULL} GROUP BY p"),
    ("order types - all data", f"SELECT order_type, COUNT(DISTINCT bill_no), SUM(line_revenue) FROM order_lines WHERE {FULL} GROUP BY order_type"),
    ("hourly - all data", f"SELECT HOUR(order_datetime) h, COUNT(DISTINCT bill_no), SUM(line_revenue) FROM order_lines WHERE {FULL} GROUP BY h"),
    ("summary - one outlet, full year", f"SELECT COUNT(*), SUM(line_revenue), COUNT(DISTINCT bill_no) FROM order_lines WHERE {OUTLET_YEAR}"),
    ("summary - Delivery, full year", f"SELECT COUNT(*), SUM(line_revenue), COUNT(DISTINCT bill_no) FROM order_lines WHERE {ORDER_TYPE_YEAR}"),
    ("summary - one week", f"SELECT COUNT(*), SUM(line_revenue), COUNT(DISTINCT bill_no) FROM order_lines WHERE {WEEK}"),
    ("summary - outlet + month", f"SELECT COUNT(*), SUM(line_revenue), COUNT(DISTINCT bill_no) FROM order_lines WHERE {OUTLET_MONTH}"),
    ("daily trend, category + quarter", f"SELECT DATE(order_datetime) d, SUM(line_revenue), COUNT(DISTINCT bill_no) FROM order_lines WHERE {CATEGORY_QUARTER} GROUP BY d"),
]

ENDPOINTS = [
    "/api/health",
    "/api/filters/options",
    "/api/analytics/summary",
    "/api/analytics/dashboard",
    "/api/analytics/dashboard?outlet=Koramangala",
    "/api/analytics/dashboard?orderType=Delivery",
    "/api/analytics/dashboard?start=2026-03-01&end=2026-03-31&outlet=Koramangala",
    "/api/analytics/dashboard?start=2026-01-01&end=2026-03-31&category=Burgers",
    "/api/analytics/dashboard?start=2026-03-01&end=2026-03-07",
]


def access_summary(cur, sql):
    cur.execute(f"EXPLAIN FORMAT=JSON {sql}")
    plan = json.loads(cur.fetchone()[0])
    found = []

    def walk(node):
        if isinstance(node, dict):
            if "table_name" in node and "access_type" in node:
                key = node.get("key", "-")
                extra = " covering" if node.get("using_index") else ""
                found.append(f"{node['access_type']}({key}{extra}) rows~{node.get('rows_examined_per_scan', '?')}")
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(plan)
    return "; ".join(found)


def bench_sql(runs):
    conn = connect()
    cur = conn.cursor()
    cur.execute("SELECT VERSION(), @@innodb_buffer_pool_size / 1048576")
    version, pool_mb = cur.fetchone()
    print(f"MySQL {version}, buffer pool {pool_mb:.0f} MB, {runs} measured runs after 1 first run\n")
    print("| Query | First (ms) | Median (ms) | Min (ms) | Access path (EXPLAIN) |")
    print("|---|---:|---:|---:|---|")
    for name, sql in QUERIES:
        times = []
        for _ in range(runs + 1):
            started = time.perf_counter()
            cur.execute(sql)
            cur.fetchall()
            times.append((time.perf_counter() - started) * 1000)
        print(f"| {name} | {times[0]:.0f} | {statistics.median(times[1:]):.0f} | {min(times[1:]):.0f} | {access_summary(cur, sql)} |")
    conn.close()


def show_plans():
    conn = connect()
    cur = conn.cursor()
    for name, sql in QUERIES:
        cur.execute(f"EXPLAIN ANALYZE {sql}")
        print(f"### {name}\n```\n{cur.fetchone()[0]}\n```\n")
    conn.close()


def fetch(url):
    started = time.perf_counter()
    with urllib.request.urlopen(url, timeout=60) as response:
        body = response.read()
        cache = response.headers.get("X-Cache", "-")
    return (time.perf_counter() - started) * 1000, len(body), cache


def bench_api(base, runs):
    print(f"Base URL: {base}, {runs} repeat requests after the first\n")
    print("| Endpoint | First (ms) | First cache | Repeat median (ms) | Payload (bytes) |")
    print("|---|---:|---|---:|---:|")
    for path in ENDPOINTS:
        first_ms, size, cache = fetch(base + path)
        repeats = [fetch(base + path)[0] for _ in range(runs)]
        print(f"| `{path}` | {first_ms:.0f} | {cache} | {statistics.median(repeats):.1f} | {size:,} |")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mode", choices=["sql", "api", "plan"])
    ap.add_argument("--runs", type=int, default=5)
    ap.add_argument("--base", default="http://localhost:4000")
    args = ap.parse_args()
    if args.mode == "sql":
        bench_sql(args.runs)
    elif args.mode == "plan":
        show_plans()
    else:
        bench_api(args.base.rstrip("/"), args.runs)


if __name__ == "__main__":
    main()
