-- Schema for the analytics database (MySQL 8.0+).
-- The ETL (scripts/import_data.py) creates `order_lines` from this file under a staging name,
-- loads it, applies indexes.sql, validates, then swaps it in atomically.

-- One row per source line item (denormalised fact table, see TECHNICAL_DECISIONS TD-03).
CREATE TABLE IF NOT EXISTS order_lines (
    id              INT UNSIGNED      NOT NULL AUTO_INCREMENT,
    -- 1-based Excel row number: traceability back to the source and a guard against double loads
    source_row      INT UNSIGNED      NOT NULL,
    -- Validated order key: every BillNo maps to exactly one outlet/time/type/settlement
    bill_no         INT UNSIGNED      NOT NULL,
    outlet_name     VARCHAR(64)       NOT NULL,
    brand           VARCHAR(64)       NOT NULL,
    order_datetime  DATETIME          NOT NULL,   -- outlet local time; no timezone in source
    item_group      VARCHAR(32)       NOT NULL,   -- "Group" in source (GROUP is a reserved word)
    item_name       VARCHAR(64)       NOT NULL,
    unit_price      DECIMAL(10,2)     NOT NULL,   -- exact money arithmetic, no float rounding
    quantity        SMALLINT UNSIGNED NOT NULL,
    -- Recorded gross line revenue, kept consistent by the database itself (TD-05)
    line_revenue    DECIMAL(12,2) AS (unit_price * quantity) STORED,
    order_type      VARCHAR(16)       NOT NULL,
    settlement      VARCHAR(32)       NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_order_lines_source_row (source_row)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One row per order, derived from order_lines by the ETL and swapped in together with it.
-- Order-level questions (KPIs, trend, outlets, order types, settlements, hours) then read 110K
-- narrow rows and use COUNT(*) instead of COUNT(DISTINCT bill_no) over 300K. It cannot answer
-- category-filtered questions; those use order_lines. See TECHNICAL_DECISIONS TD-10.
CREATE TABLE IF NOT EXISTS order_summary (
    order_datetime  DATETIME          NOT NULL,
    bill_no         INT UNSIGNED      NOT NULL,
    outlet_name     VARCHAR(64)       NOT NULL,
    order_type      VARCHAR(16)       NOT NULL,
    settlement      VARCHAR(32)       NOT NULL,
    line_count      SMALLINT UNSIGNED NOT NULL,
    units           INT UNSIGNED      NOT NULL,
    revenue         DECIMAL(12,2)     NOT NULL,
    PRIMARY KEY (order_datetime, bill_no)         -- clustered by time: date ranges read only their rows
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Pre-computed JSON for a small fixed set of broad dashboard views, so a restarted server
-- does not have to recompute them. Written by the API; rows of older imports are removed.
CREATE TABLE IF NOT EXISTS dashboard_snapshots (
    cache_key       VARCHAR(255)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    data_version    INT UNSIGNED  NOT NULL,
    payload         JSON          NOT NULL,
    PRIMARY KEY (cache_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Audit trail of imports. The API reads the latest successful run for dataset context and
-- uses its id as a cache version, so a reimport invalidates cached responses.
CREATE TABLE IF NOT EXISTS import_runs (
    id              INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    source_file     VARCHAR(255)  NOT NULL,
    started_at      DATETIME      NOT NULL,
    finished_at     DATETIME      NULL,
    status          VARCHAR(16)   NOT NULL,        -- running | succeeded | failed
    source_rows     INT UNSIGNED  NULL,
    imported_rows   INT UNSIGNED  NULL,
    rejected_rows   INT UNSIGNED  NULL,
    total_quantity  BIGINT UNSIGNED NULL,
    total_revenue   DECIMAL(16,2) NULL,
    min_datetime    DATETIME      NULL,
    max_datetime    DATETIME      NULL,
    duration_seconds DECIMAL(8,2) NULL,
    notes           VARCHAR(1000) NULL,
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
