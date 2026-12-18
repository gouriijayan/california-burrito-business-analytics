"""Compare filtered API summaries with metrics recomputed from the Excel file.

Usage:
    python scripts/verify_api.py [--base http://localhost:4000] [--excel data/data.xlsx]

Works against local or deployed instances. Exits non-zero on any mismatch.
"""
import argparse
import json
import sys
import urllib.parse
import urllib.request

import pandas as pd

COLUMNS = {"outlet": "Outlet_Name", "category": "Group", "orderType": "Order_Type", "settlement": "Settlement"}
CASES = [
    {},
    {"start": "2026-06-10", "end": "2026-06-16"},
    {"start": "2026-03-19"},
    {"start": "2026-03-01", "end": "2026-03-01"},
    {"outlet": "Koramangala", "start": "2026-05-18"},
    {"category": "Burgers"},
    {"category": "Extras", "orderType": "Delivery"},
    {"outlet": "MG Road,JP Nagar", "category": "Drinks,Sides", "end": "2025-12-31"},
    {"settlement": "SwiggyPay", "start": "2025-10-01", "end": "2025-10-31"},
    {"settlement": "Dineout", "orderType": "Delivery"},
]


def expected(df, case):
    rows = df
    if "start" in case:
        rows = rows[rows["Order_Datetime"] >= pd.Timestamp(case["start"])]
    if "end" in case:
        rows = rows[rows["Order_Datetime"] < pd.Timestamp(case["end"]) + pd.Timedelta(days=1)]
    for param, column in COLUMNS.items():
        if param in case:
            rows = rows[rows[column].isin(case[param].split(","))]
    return {
        "totalRecords": len(rows),
        "totalOrders": int(rows["BillNo"].nunique()),
        "unitsSold": int(rows["Quantity"].sum()),
        "totalRevenue": round(float((rows["Price"] * rows["Quantity"]).sum()), 2),
        "activeOutlets": int(rows["Outlet_Name"].nunique()),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://localhost:4000")
    ap.add_argument("--excel", default="data/data.xlsx")
    args = ap.parse_args()
    df = pd.read_excel(args.excel, sheet_name=0, engine="openpyxl")
    failures = 0
    for case in CASES:
        url = f"{args.base.rstrip('/')}/api/analytics/dashboard?{urllib.parse.urlencode(case)}"
        with urllib.request.urlopen(url, timeout=120) as response:
            summary = json.load(response)["data"]["summary"]
        want = expected(df, case)
        bad = {k: (v, summary[k]) for k, v in want.items() if summary[k] != v}
        failures += bool(bad)
        print(f"{'FAIL' if bad else 'PASS'}  records={want['totalRecords']:>6}  {case or 'no filters'} {bad or ''}")
    print(f"{len(CASES) - failures}/{len(CASES)} filter cases match the source file")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
