"""Profile the source Excel workbook before designing the schema.

Usage:
    python scripts/profile_data.py [path/to/data.xlsx] [--json out.json]

Prints aggregate profiling findings only (counts, ranges, distributions);
it never prints raw records, so its output is safe to paste into docs.
"""
import argparse
import json
import sys
import time
from datetime import datetime

import pandas as pd

EXPECTED_COLUMNS = [
    "BillNo", "Outlet_Name", "Order_Datetime", "Group", "Order_Type",
    "Item", "Price", "Quantity", "Settlement", "Brand",
]
TEXT_COLUMNS = ["Outlet_Name", "Group", "Order_Type", "Item", "Settlement", "Brand"]


def load(path):
    started = time.perf_counter()
    # dtype=object keeps every cell exactly as openpyxl produced it, so we can
    # inspect mixed types (datetime cells vs text, float vs str) per column.
    df = pd.read_excel(path, sheet_name=None, dtype=object, engine="openpyxl")
    elapsed = time.perf_counter() - started
    return df, elapsed


def type_counts(series):
    return series.map(lambda v: type(v).__name__).value_counts().to_dict()


def parse_datetime(value):
    """Mirror of the ETL parser: Excel datetime cell or 'DD-MM-YYYY HH:MM:SS' text."""
    if isinstance(value, (datetime, pd.Timestamp)):
        return pd.Timestamp(value)
    if isinstance(value, str):
        for fmt in ("%d-%m-%Y %H:%M:%S", "%d-%m-%Y %H:%M"):
            try:
                return pd.Timestamp(datetime.strptime(value.strip(), fmt))
            except ValueError:
                pass
    return pd.NaT


def profile(path):
    sheets, load_seconds = load(path)
    report = {"file": str(path), "load_seconds": round(load_seconds, 2),
              "sheets": {name: len(frame) for name, frame in sheets.items()}}
    df = next(iter(sheets.values()))
    report["columns"] = list(df.columns)
    report["missing_expected_columns"] = [c for c in EXPECTED_COLUMNS if c not in df.columns]
    report["row_count"] = int(len(df))
    report["memory_mb_object_frame"] = round(df.memory_usage(deep=True).sum() / 1e6, 1)

    cols = {}
    for c in df.columns:
        s = df[c]
        info = {"python_types": type_counts(s), "nulls": int(s.isna().sum()),
                "distinct": int(s.nunique(dropna=True))}
        if c in TEXT_COLUMNS:
            as_str = s.dropna().astype(str)
            info["leading_trailing_whitespace"] = int((as_str != as_str.str.strip()).sum())
            info["empty_strings"] = int((as_str.str.strip() == "").sum())
            stripped = as_str.str.strip()
            info["case_variants"] = int(stripped.nunique() - stripped.str.lower().nunique())
            info["max_length"] = int(as_str.str.len().max()) if len(as_str) else 0
        cols[c] = info
    report["column_profile"] = cols

    # Low-cardinality value lists (safe: category labels, not records)
    for c in ["Outlet_Name", "Brand", "Group", "Order_Type", "Settlement"]:
        report[f"values_{c}"] = df[c].value_counts(dropna=False).to_dict()
    report["distinct_items"] = int(df["Item"].nunique())

    # Numerics
    price = pd.to_numeric(df["Price"], errors="coerce")
    qty = pd.to_numeric(df["Quantity"], errors="coerce")
    report["price_unparseable"] = int(price.isna().sum() - df["Price"].isna().sum())
    report["qty_unparseable"] = int(qty.isna().sum() - df["Quantity"].isna().sum())
    report["price_stats"] = price.describe().round(2).to_dict()
    report["qty_stats"] = qty.describe().round(2).to_dict()
    report["qty_value_counts"] = {str(k): int(v) for k, v in qty.value_counts().sort_index().items()}
    report["price_zero"] = int((price == 0).sum())
    report["price_negative"] = int((price < 0).sum())
    report["qty_zero"] = int((qty == 0).sum())
    report["qty_negative"] = int((qty < 0).sum())
    report["qty_non_integer"] = int(((qty % 1) != 0).sum())
    report["price_non_2dp"] = int(((price * 100).round(6) % 1 != 0).sum())
    report["total_line_revenue"] = round(float((price * qty).sum()), 2)
    report["total_quantity"] = float(qty.sum())

    # BillNo
    bill = df["BillNo"]
    bill_num = pd.to_numeric(bill, errors="coerce")
    report["billno_non_numeric"] = int(bill_num.isna().sum() - bill.isna().sum())
    report["billno_non_integer"] = int(((bill_num % 1) != 0).sum())
    report["billno_min"] = float(bill_num.min())
    report["billno_max"] = float(bill_num.max())
    report["distinct_billno"] = int(bill.nunique())

    # Datetime
    ts = df["Order_Datetime"].map(parse_datetime)
    report["datetime_unparseable"] = int(ts.isna().sum() - df["Order_Datetime"].isna().sum())
    report["datetime_min"] = str(ts.min())
    report["datetime_max"] = str(ts.max())
    report["datetime_with_seconds_zero_pct"] = round(float((ts.dt.second == 0).mean() * 100), 2)
    report["rows_per_month"] = {str(k): int(v) for k, v in ts.dt.to_period("M").value_counts().sort_index().items()}
    report["rows_per_hour"] = {int(k): int(v) for k, v in ts.dt.hour.value_counts().sort_index().items()}

    # Duplicates
    report["exact_duplicate_rows"] = int(df.duplicated(keep="first").sum())

    # Order identity: is BillNo globally unique per order-level attributes?
    work = pd.DataFrame({"bill": bill_num, "outlet": df["Outlet_Name"], "brand": df["Brand"],
                         "ts": ts, "otype": df["Order_Type"], "settle": df["Settlement"]})
    g = work.groupby("bill")
    consistency = {}
    for field in ["outlet", "brand", "ts", "otype", "settle"]:
        n = g[field].nunique(dropna=False)
        consistency[field] = int((n > 1).sum())
    report["bills_with_multiple_values_per_field"] = consistency
    report["bills_with_multiple_dates"] = int((g["ts"].apply(lambda s: s.dt.date.nunique()) > 1).sum())
    combos = work[["bill", "outlet", "brand", "ts", "otype", "settle"]].drop_duplicates()
    report["distinct_bill_outlet_brand_ts_type_settle"] = int(len(combos))
    report["distinct_bill_outlet"] = int(work[["bill", "outlet"]].drop_duplicates().shape[0])
    report["distinct_bill_outlet_ts"] = int(work[["bill", "outlet", "ts"]].drop_duplicates().shape[0])
    lines_per_bill = g.size()
    report["lines_per_bill"] = lines_per_bill.describe().round(2).to_dict()
    report["lines_per_bill_hist"] = {str(k): int(v) for k, v in lines_per_bill.value_counts().sort_index().head(15).items()}

    # Same item repeated within a bill (duplicate-looking lines)
    dup_in_bill = df.duplicated(subset=["BillNo", "Item", "Price"], keep=False)
    report["rows_sharing_bill_item_price"] = int(dup_in_bill.sum())

    # Is a given item always the same price / group?
    report["items_with_multiple_prices"] = int((df.groupby("Item")["Price"].nunique() > 1).sum())
    report["items_in_multiple_groups"] = int((df.groupby("Item")["Group"].nunique() > 1).sum())
    report["outlets_in_multiple_brands"] = int((df.groupby("Outlet_Name")["Brand"].nunique() > 1).sum())
    report["outlet_brand_pairs"] = {f"{o} | {b}": int(n) for (o, b), n in df.groupby(["Outlet_Name", "Brand"]).size().items()}
    report["group_values_by_brand"] = {b: sorted(map(str, s.dropna().unique())) for b, s in df.groupby("Brand")["Group"]}
    return report


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("path", nargs="?", default="data/data.xlsx")
    ap.add_argument("--json", help="write the full report to this JSON file")
    args = ap.parse_args()
    report = profile(args.path)
    text = json.dumps(report, indent=2, default=str)
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            fh.write(text)
    print(text)


if __name__ == "__main__":
    sys.exit(main())
