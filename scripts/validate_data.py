"""Independently reconcile the source workbook with MySQL.

Usage:
    python scripts/validate_data.py [--excel data/data.xlsx]

Recomputes metrics from the raw Excel file with pandas (not reusing the ETL's cleaned frame)
and compares them with SQL aggregates over `order_lines`. Exits non-zero on any mismatch.
Prints aggregates only.
"""
import argparse
import os
import sys
from decimal import Decimal
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import ROOT, connect, load_env  # noqa: E402

GROUPINGS = {
    "outlet": ("Outlet_Name", "outlet_name"),
    "category": ("Group", "item_group"),
    "order_type": ("Order_Type", "order_type"),
    "settlement": ("Settlement", "settlement"),
}


def money(x):
    return Decimal(str(x)).quantize(Decimal("0.01"))


def source_metrics(path):
    df = pd.read_excel(path, sheet_name=0, engine="openpyxl")
    df["revenue"] = df["Price"] * df["Quantity"]
    ts = pd.to_datetime(df["Order_Datetime"], format="%d-%m-%Y %H:%M:%S", errors="coerce") \
        if df["Order_Datetime"].dtype == object else df["Order_Datetime"]
    m = {
        "records": len(df),
        "orders": df["BillNo"].nunique(),
        "units": int(df["Quantity"].sum()),
        "revenue": money(df["revenue"].sum()),
        "min_datetime": str(ts.min()),
        "max_datetime": str(ts.max()),
    }
    for name, (src_col, _) in GROUPINGS.items():
        g = df.groupby(src_col).agg(revenue=("revenue", "sum"), orders=("BillNo", "nunique"))
        m[f"{name}_revenue"] = {k: money(v) for k, v in g["revenue"].items()}
        m[f"{name}_orders"] = {k: int(v) for k, v in g["orders"].items()}
    monthly = df.groupby(ts.dt.strftime("%Y-%m"))["revenue"].sum()
    m["monthly_revenue"] = {k: money(v) for k, v in monthly.items()}
    return m


def db_metrics():
    conn = connect()
    cur = conn.cursor()
    cur.execute("SELECT COUNT(*), COUNT(DISTINCT bill_no), SUM(quantity), SUM(line_revenue), "
                "MIN(order_datetime), MAX(order_datetime) FROM order_lines")
    records, orders, units, revenue, min_dt, max_dt = cur.fetchone()
    m = {"records": records, "orders": orders, "units": int(units), "revenue": money(revenue),
         "min_datetime": str(min_dt), "max_datetime": str(max_dt)}
    for name, (_, col) in GROUPINGS.items():
        # col comes from the fixed GROUPINGS allowlist above, never from user input
        cur.execute(f"SELECT {col}, SUM(line_revenue), COUNT(DISTINCT bill_no) FROM order_lines GROUP BY {col}")
        rows = cur.fetchall()
        m[f"{name}_revenue"] = {k: money(r) for k, r, _ in rows}
        m[f"{name}_orders"] = {k: int(o) for k, _, o in rows}
    cur.execute("SELECT DATE_FORMAT(order_datetime, '%Y-%m'), SUM(line_revenue) FROM order_lines GROUP BY 1")
    m["monthly_revenue"] = {k: money(v) for k, v in cur.fetchall()}
    cur.execute("SELECT id, source_rows, imported_rows, rejected_rows, duration_seconds FROM import_runs "
                "WHERE status='succeeded' ORDER BY id DESC LIMIT 1")
    m["_last_import"] = cur.fetchone()
    conn.close()
    return m


def main():
    load_env()
    ap = argparse.ArgumentParser()
    ap.add_argument("--excel", default=os.environ.get("EXCEL_PATH", "data/data.xlsx"))
    args = ap.parse_args()
    excel = Path(args.excel) if Path(args.excel).is_absolute() else ROOT / args.excel

    src = source_metrics(excel)
    db = db_metrics()
    run_id, source_rows, imported, rejected, seconds = db.pop("_last_import")
    print(f"Last import run {run_id}: source={source_rows} imported={imported} rejected={rejected} ({seconds}s)")
    accounted = imported + rejected == src["records"]
    print(f"{'row accounting (imported + rejected = source)':<48} {'PASS' if accounted else 'FAIL'}")

    failures = 0 if accounted else 1
    for key, expected in src.items():
        actual = db[key]
        ok = expected == actual
        failures += not ok
        shown = f"{expected}" if not isinstance(expected, dict) else f"{len(expected)} groups"
        print(f"{key:<48} {'PASS' if ok else 'FAIL'}  source={shown}")
        if not ok and isinstance(expected, dict):
            for k in sorted(set(expected) | set(actual)):
                if expected.get(k) != actual.get(k):
                    print(f"    {k}: source={expected.get(k)} mysql={actual.get(k)}")
        elif not ok:
            print(f"    mysql={actual}")
    print(f"\n{'ALL CHECKS PASSED' if not failures else f'{failures} CHECK(S) FAILED'}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
