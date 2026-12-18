"""Shared helpers for the ETL scripts: environment config, DB connection, source parsing."""
import os
from datetime import datetime
from pathlib import Path

import mysql.connector
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent

# Source column -> database column. "Group" is renamed because GROUP is a reserved SQL word.
COLUMN_MAP = {
    "BillNo": "bill_no",
    "Outlet_Name": "outlet_name",
    "Brand": "brand",
    "Order_Datetime": "order_datetime",
    "Group": "item_group",
    "Item": "item_name",
    "Price": "unit_price",
    "Quantity": "quantity",
    "Order_Type": "order_type",
    "Settlement": "settlement",
}
TEXT_LIMITS = {"outlet_name": 64, "brand": 64, "item_group": 32, "item_name": 64,
               "order_type": 16, "settlement": 32}
DATETIME_TEXT_FORMATS = ("%d-%m-%Y %H:%M:%S", "%d-%m-%Y %H:%M")  # documented source format


def load_env(path=None):
    """Minimal .env reader (KEY=VALUE lines); real environment variables take precedence.
    ENV_FILE selects another file, e.g. ENV_FILE=.env.production for the hosted database."""
    path = Path(path or os.environ.get("ENV_FILE") or ROOT / ".env")
    if not path.is_absolute():
        path = ROOT / path
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip())


def connect(database=True):
    load_env()
    params = {
        "host": os.environ.get("DB_HOST", "127.0.0.1"),
        "port": int(os.environ.get("DB_PORT", "3306")),
        "user": os.environ["DB_USER"],
        "password": os.environ.get("DB_PASSWORD", ""),
        "autocommit": False,
    }
    if database:
        params["database"] = os.environ["DB_NAME"]
    if os.environ.get("DB_SSL", "false").lower() == "true":
        ca = os.environ.get("DB_SSL_CA")
        if ca:
            params["ssl_ca"] = str(ca if Path(ca).is_absolute() else ROOT / ca)
            params["ssl_verify_cert"] = True
        else:
            params["ssl_disabled"] = False
    return mysql.connector.connect(**params)


def parse_datetime(value):
    """Excel datetime cell -> Timestamp; 'DD-MM-YYYY HH:MM:SS' text -> Timestamp; else NaT."""
    if isinstance(value, (datetime, pd.Timestamp)):
        return pd.Timestamp(value)
    if isinstance(value, str):
        text = value.strip()
        for fmt in DATETIME_TEXT_FORMATS:
            try:
                return pd.Timestamp(datetime.strptime(text, fmt))
            except ValueError:
                continue
    return pd.NaT


def read_source(path):
    """Read the first worksheet with every cell kept as its raw Python value."""
    frame = pd.read_excel(path, sheet_name=0, dtype=object, engine="openpyxl")
    missing = [c for c in COLUMN_MAP if c not in frame.columns]
    if missing:
        raise ValueError(f"Source is missing required columns: {missing}")
    frame = frame[list(COLUMN_MAP)].rename(columns=COLUMN_MAP)
    # Excel row number of each record (header is row 1), kept for traceability.
    frame.insert(0, "source_row", range(2, len(frame) + 2))
    return frame
