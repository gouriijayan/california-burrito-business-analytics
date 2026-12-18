"""Excel -> MySQL ETL.

Usage:
    python scripts/import_data.py [--excel data/data.xlsx] [--batch-size 5000] [--replace]

Flow: extract (pandas/openpyxl) -> transform + validate -> batch-load a staging table ->
apply indexes -> reconcile staging against the cleaned source -> atomic RENAME swap.

Safe reimport: the live `order_lines` table is never modified in place. If it already holds
data the script refuses to swap unless --replace is given; on any failure the staging table
is dropped and the live table is untouched.
"""
import argparse
import os
import re
import sys
import time
from collections import Counter
from datetime import datetime
from decimal import Decimal
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import ROOT, TEXT_LIMITS, connect, load_env, parse_datetime, read_source  # noqa: E402

LIVE, STAGING, OLD = "order_lines", "order_lines_staging", "order_lines_old"
SUMMARY, SUMMARY_STAGING, SUMMARY_OLD = "order_summary", "order_summary_staging", "order_summary_old"
INSERT_COLUMNS = ["source_row", "bill_no", "outlet_name", "brand", "order_datetime", "item_group",
                  "item_name", "unit_price", "quantity", "order_type", "settlement"]
ORDER_LEVEL = ["outlet_name", "brand", "order_datetime", "order_type", "settlement"]


def log(message):
    print(f"[{datetime.now():%H:%M:%S}] {message}", flush=True)


def to_whole_number(value):
    """Return int for integral numeric values (int, 700001.0, ' 2 '), else None."""
    try:
        number = Decimal(str(value).strip())
    except Exception:
        return None
    return int(number) if number == number.to_integral_value() else None


def to_money(value):
    try:
        number = Decimal(str(value).strip())
    except Exception:
        return None
    return number if number == number.quantize(Decimal("0.01")) else None


def transform(raw):
    """Clean and validate. Returns (clean DataFrame, rejected DataFrame[source_row, reason])."""
    df = raw.copy()
    reasons = pd.Series("", index=df.index, dtype=object)

    def reject(mask, reason):
        nonlocal reasons
        reasons = reasons.where(~(mask & (reasons == "")), reason)

    for column, limit in TEXT_LIMITS.items():
        text = df[column].map(lambda v: v.strip() if isinstance(v, str) else (None if pd.isna(v) else str(v).strip()))
        reject(text.isna() | (text == ""), f"missing {column}")
        reject(text.str.len() > limit, f"{column} longer than {limit}")
        df[column] = text

    df["order_datetime"] = df["order_datetime"].map(parse_datetime)
    reject(df["order_datetime"].isna(), "unparseable order_datetime")

    df["bill_no"] = df["bill_no"].map(lambda v: None if pd.isna(v) else to_whole_number(v))
    reject(df["bill_no"].isna() | (df["bill_no"].fillna(0) <= 0), "invalid bill_no")

    df["quantity"] = df["quantity"].map(lambda v: None if pd.isna(v) else to_whole_number(v))
    reject(df["quantity"].isna(), "invalid quantity")
    # Policy (DATA_ANALYSIS.md): non-positive quantities would be returns/adjustments, which this
    # dashboard does not model; none exist in the source, but reject and report them if they appear.
    reject(df["quantity"].fillna(1) <= 0, "non-positive quantity")

    df["unit_price"] = df["unit_price"].map(lambda v: None if pd.isna(v) else to_money(v))
    reject(df["unit_price"].isna(), "invalid unit_price")
    reject(df["unit_price"].map(lambda p: p is not None and p < 0), "negative unit_price")

    rejected = pd.DataFrame({"source_row": df.loc[reasons != "", "source_row"],
                             "reason": reasons[reasons != ""]})
    clean = df.loc[reasons == ""].copy()
    clean["bill_no"] = clean["bill_no"].astype("int64")
    clean["quantity"] = clean["quantity"].astype("int64")
    return clean, rejected


def check_order_identity(clean):
    """BillNo must identify exactly one order: one outlet/brand/time/type/settlement per bill."""
    per_bill = clean.groupby("bill_no")[ORDER_LEVEL].nunique()
    conflicts = per_bill[(per_bill > 1).any(axis=1)]
    if len(conflicts):
        raise ValueError(f"{len(conflicts)} BillNo values map to conflicting order attributes; "
                         "a composite order key is required (see DATA_ANALYSIS.md)")


def run_sql_file(cursor, path, table):
    """Execute a .sql file; if `table` is the staging table, retarget both data tables to staging."""
    sql = Path(path).read_text(encoding="utf-8")
    sql = re.sub(r"--[^\n]*", "", sql)
    if table == STAGING:
        sql = re.sub(r"\border_lines\b", STAGING, sql)
        sql = re.sub(r"\border_summary\b", SUMMARY_STAGING, sql)
    for statement in filter(None, (s.strip() for s in sql.split(";"))):
        cursor.execute(statement)


def table_rows(cursor, table):
    cursor.execute("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = %s", (table,))
    if cursor.fetchone()[0] == 0:
        return None
    cursor.execute(f"SELECT COUNT(*) FROM `{table}`")
    return cursor.fetchone()[0]


def batch_load(conn, cursor, clean, batch_size):
    sql = (f"INSERT INTO `{STAGING}` ({', '.join(INSERT_COLUMNS)}) "
           f"VALUES ({', '.join(['%s'] * len(INSERT_COLUMNS))})")
    rows = [
        (int(r.source_row), int(r.bill_no), r.outlet_name, r.brand, r.order_datetime.to_pydatetime(),
         r.item_group, r.item_name, r.unit_price, int(r.quantity), r.order_type, r.settlement)
        for r in clean.itertuples(index=False)
    ]
    started = time.perf_counter()
    for offset in range(0, len(rows), batch_size):
        # executemany rewrites a batch into one multi-row INSERT: one round trip and one
        # commit per batch instead of per row.
        cursor.executemany(sql, rows[offset:offset + batch_size])
        conn.commit()
        done = min(offset + batch_size, len(rows))
        if done == len(rows) or (offset // batch_size) % 10 == 0:
            log(f"  loaded {done:,}/{len(rows):,} rows")
    return time.perf_counter() - started


def build_order_summary(cursor):
    """One row per order. MIN() is exact: check_order_identity proved one value per bill."""
    cursor.execute(
        f"INSERT INTO `{SUMMARY_STAGING}` "
        "(order_datetime, bill_no, outlet_name, order_type, settlement, line_count, units, revenue) "
        "SELECT MIN(order_datetime), bill_no, MIN(outlet_name), MIN(order_type), MIN(settlement), "
        f"COUNT(*), SUM(quantity), SUM(line_revenue) FROM `{STAGING}` GROUP BY bill_no")


def reconcile_staging(cursor, clean):
    cursor.execute(f"SELECT COUNT(*), COUNT(DISTINCT bill_no), SUM(quantity), SUM(line_revenue), "
                   f"MIN(order_datetime), MAX(order_datetime) FROM `{STAGING}`")
    rows, orders, qty, revenue, min_dt, max_dt = cursor.fetchone()
    expected_revenue = sum((p * q for p, q in zip(clean["unit_price"], clean["quantity"])), Decimal("0"))
    checks = {
        "rows": (rows, len(clean)),
        "orders": (orders, clean["bill_no"].nunique()),
        "quantity": (int(qty), int(clean["quantity"].sum())),
        "revenue": (Decimal(revenue), expected_revenue),
        "min_datetime": (min_dt, clean["order_datetime"].min().to_pydatetime()),
        "max_datetime": (max_dt, clean["order_datetime"].max().to_pydatetime()),
    }
    cursor.execute(f"SELECT COUNT(*), SUM(line_count), SUM(units), SUM(revenue) FROM `{SUMMARY_STAGING}`")
    s_orders, s_lines, s_units, s_revenue = cursor.fetchone()
    checks["summary_table"] = ((s_orders, int(s_lines), int(s_units), Decimal(s_revenue)),
                               (clean["bill_no"].nunique(), len(clean), int(clean["quantity"].sum()), expected_revenue))
    failures = {k: v for k, v in checks.items() if v[0] != v[1]}
    for key, (db_value, src_value) in checks.items():
        log(f"  {key:<13} source={src_value}  mysql={db_value}  {'OK' if key not in failures else 'MISMATCH'}")
    if failures:
        raise ValueError(f"Staging reconciliation failed: {failures}")
    return checks


def main():
    load_env()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--excel", default=os.environ.get("EXCEL_PATH", "data/data.xlsx"))
    ap.add_argument("--batch-size", type=int, default=int(os.environ.get("BATCH_SIZE", "5000")))
    ap.add_argument("--replace", action="store_true", help="replace an existing non-empty order_lines table")
    args = ap.parse_args()
    excel = Path(args.excel) if Path(args.excel).is_absolute() else ROOT / args.excel

    conn = connect()
    cursor = conn.cursor()
    run_sql_file(cursor, ROOT / "database" / "schema.sql", LIVE)  # ensures import_runs exists
    existing = table_rows(cursor, LIVE)
    if existing and not args.replace:
        log(f"order_lines already holds {existing:,} rows. Re-run with --replace to swap in a fresh import.")
        return 2

    started_at = datetime.now()
    cursor.execute("INSERT INTO import_runs (source_file, started_at, status) VALUES (%s, %s, 'running')",
                   (excel.name, started_at))
    run_id = cursor.lastrowid
    conn.commit()
    t0 = time.perf_counter()
    try:
        log(f"Extract: reading {excel.name}")
        raw = read_source(excel)
        t_extract = time.perf_counter() - t0
        log(f"  {len(raw):,} source rows in {t_extract:.1f}s")

        log("Transform + validate")
        clean, rejected = transform(raw)
        check_order_identity(clean)
        reason_counts = Counter(rejected["reason"])
        log(f"  clean={len(clean):,} rejected={len(rejected):,} {dict(reason_counts) or ''}")
        if len(clean) + len(rejected) != len(raw):
            raise AssertionError("row accounting mismatch")
        if len(rejected):
            reports = ROOT / "reports"
            reports.mkdir(exist_ok=True)
            rejected.to_csv(reports / f"rejected_rows_run{run_id}.csv", index=False)
            log(f"  rejected row numbers and reasons written to reports/rejected_rows_run{run_id}.csv")

        log(f"Load: staging table, batch size {args.batch_size:,}")
        cursor.execute(f"DROP TABLE IF EXISTS `{STAGING}`, `{SUMMARY_STAGING}`")
        run_sql_file(cursor, ROOT / "database" / "schema.sql", STAGING)
        load_seconds = batch_load(conn, cursor, clean, args.batch_size)
        log(f"  inserted in {load_seconds:.1f}s ({len(clean) / load_seconds:,.0f} rows/s)")

        t_idx = time.perf_counter()
        run_sql_file(cursor, ROOT / "database" / "indexes.sql", STAGING)
        log(f"  indexes built in {time.perf_counter() - t_idx:.1f}s")

        t_sum = time.perf_counter()
        build_order_summary(cursor)
        conn.commit()
        log(f"  order summary built in {time.perf_counter() - t_sum:.1f}s")

        log("Reconcile staging vs cleaned source")
        checks = reconcile_staging(cursor, clean)

        log("Swap staging into place")
        cursor.execute(f"DROP TABLE IF EXISTS `{OLD}`, `{SUMMARY_OLD}`")
        # RENAME TABLE of several tables is atomic: both live tables (created above if missing)
        # switch together, so readers never see line items and summary from different imports.
        cursor.execute(f"RENAME TABLE `{LIVE}` TO `{OLD}`, `{STAGING}` TO `{LIVE}`, "
                       f"`{SUMMARY}` TO `{SUMMARY_OLD}`, `{SUMMARY_STAGING}` TO `{SUMMARY}`")
        cursor.execute(f"DROP TABLE `{OLD}`, `{SUMMARY_OLD}`")

        duration = time.perf_counter() - t0
        cursor.execute(
            "UPDATE import_runs SET finished_at=%s, status='succeeded', source_rows=%s, imported_rows=%s, "
            "rejected_rows=%s, total_quantity=%s, total_revenue=%s, min_datetime=%s, max_datetime=%s, "
            "duration_seconds=%s, notes=%s WHERE id=%s",
            (datetime.now(), len(raw), len(clean), len(rejected), checks["quantity"][0], checks["revenue"][0],
             checks["min_datetime"][0], checks["max_datetime"][0], round(duration, 2),
             str(dict(reason_counts))[:1000] or None, run_id))
        conn.commit()
        log(f"Done: import run {run_id}, {len(clean):,} rows in {duration:.1f}s total")
        return 0
    except Exception as exc:
        conn.rollback()
        cursor.execute(f"DROP TABLE IF EXISTS `{STAGING}`, `{SUMMARY_STAGING}`")
        cursor.execute("UPDATE import_runs SET finished_at=%s, status='failed', notes=%s WHERE id=%s",
                       (datetime.now(), str(exc)[:1000], run_id))
        conn.commit()
        log(f"FAILED: {exc}. Live table left unchanged.")
        raise
    finally:
        cursor.close()
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
