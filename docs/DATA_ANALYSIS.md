# Dataset analysis

Produced with `python scripts/profile_data.py data/data.xlsx` (pandas 3.0.2, openpyxl 3.1.5).
Only aggregate findings are recorded here; no raw records are published.

## Structure
- One workbook, one sheet (`Sheet1`), **300,000 data rows**, 10 columns, 13.2 MB on disk.
- Full-workbook load with pandas/openpyxl: **32.6 s**; in-memory object frame ≈ **157 MB**
  (fits comfortably in 7.6 GB RAM, so a single pandas read is appropriate for the offline ETL —
  and far too slow to repeat per web request).

## Data dictionary

| Source column | Cell type in Excel | Distinct | Nulls | Meaning | Target column |
|---|---|---:|---:|---|---|
| BillNo | number (integer) | 110,478 | 0 | Order identifier, range 700001–810478 | `bill_no` INT UNSIGNED |
| Outlet_Name | text | 6 | 0 | Outlet (Bengaluru localities) | `outlet_name` |
| Brand | text | 1 | 0 | Brand — a single value, `Burger Town` | `brand` |
| Order_Datetime | **Excel datetime cell** | 110,036 | 0 | Order timestamp | `order_datetime` DATETIME |
| Group | text | 7 | 0 | Menu category | `item_group` |
| Item | text | 45 | 0 | Menu item | `item_name` |
| Price | number (integer) | 26 | 0 | Unit price, 0–599 | `unit_price` DECIMAL(10,2) |
| Quantity | number (integer) | 4 | 0 | Units, 1–4 | `quantity` SMALLINT UNSIGNED |
| Order_Type | text | 3 | 0 | Dine-In / Delivery / Takeaway | `order_type` |
| Settlement | text | 4 | 0 | Cash/Card/Coupon, ZomatoPay, SwiggyPay, Dineout | `settlement` |

The assessment describes `Order_Datetime` as `DD-MM-YYYY HH:MM:SS` text; in the actual file every
value is a native Excel datetime cell. The ETL accepts both (datetime cell, or text parsed with the
explicit `%d-%m-%Y %H:%M:%S` format — never locale-guessing), and rejects anything else.

## Profiling findings
- **Coverage:** 2025-06-17 11:02 → 2026-06-16 23:48 (one year). ~25K rows per full month;
  June 2025 and June 2026 are partial months.
- **Trading hours:** 11:00–23:59; peaks at 13:00 (lunch) and 20:00 (dinner).
- **Outlets (rows):** Koramangala 72,073 · Indiranagar 65,677 · HSR Layout 53,798 ·
  Whitefield 42,039 · JP Nagar 35,968 · MG Road 30,445.
- **Categories (rows):** Burgers 100,864 · Sides 54,306 · Drinks 48,130 · Combos 41,796 ·
  Extras 21,206 · Wraps 18,376 · Desserts 15,322.
- **Order type (rows):** Dine-In 135,372 · Delivery 104,398 · Takeaway 60,230.
- **Settlement (rows):** Cash/Card/Coupon 189,959 · ZomatoPay 47,192 · SwiggyPay 47,022 · Dineout 15,827.
- **Quantity:** 1 (204,099), 2 (66,161), 3 (20,933), 4 (8,807). No zero, negative or fractional values.
- **Price:** 0–599, no negative or fractional values. Each of the 45 items has exactly one price and
  belongs to exactly one category (a fixed menu).
- **Zero prices:** 8,611 rows, all `Dip - BBQ` and `Dip - Mayo` (Extras) — complimentary dips.
- **Text quality:** no leading/trailing whitespace, no empty strings, no case variants in any text column.
- **Duplicates:** 0 exact duplicate rows; 0 rows repeating the same (BillNo, Item, Price).
- **Totals (source):** Σ quantity = **434,448**; Σ price×quantity = **69,480,952.00**.

## Order identification
Each row is a *line item*; an order spans 1–6 rows (mean 2.72). Counting rows as orders would
overstate orders by 2.7× and understate average order value by the same factor, so every order
metric must use a distinct order key.

Evidence that `BillNo` alone is a valid, globally unique order key:
- Grouping by `BillNo`, the number of bills with more than one distinct value of
  outlet / brand / timestamp / order type / settlement is **0 for every field**.
- No bill spans more than one date.
- distinct `BillNo` = distinct (BillNo, outlet) = distinct (BillNo, outlet, timestamp) =
  distinct (BillNo, outlet, brand, timestamp, type, settlement) = **110,478**.

**Decision:** `order key = bill_no`. No composite key is needed. The ETL re-checks this invariant on
every import and refuses to load if a BillNo ever maps to conflicting order-level attributes.

`BillNo` is stored as an integer: every value is a whole number with no leading zeros or
non-numeric characters, and a 4-byte integer key keeps the order-key index small.

## Cleaning decisions
| Issue | Found | Treatment |
|---|---|---|
| Zero-price dips | 8,611 rows | **Kept.** Real (free) line items: count toward units and records, contribute ₹0 revenue. |
| Negative price/quantity | 0 | Policy: reject rows with negative/zero quantity or negative price (logged with reason) — none present. |
| Exact duplicate rows | 0 | Policy: never auto-delete; identical lines can be legitimate. |
| Missing values | 0 | Policy: reject rows missing any required column (logged). |
| Datetime | all valid cells | Explicit parsing; unparseable → rejected with reason. |
| Whitespace/case | none | Trim only (no case changes, so labels stay as the business wrote them). |

Rejected rows: **0 expected** for this file; the ETL still counts and reports reasons generically.

## Business questions supported
Recorded sales revenue, order count, average order value, units sold, revenue by outlet,
category and item performance (revenue vs units), revenue trend over time, order-type mix,
settlement/channel mix, busiest hours and day-of-week.

**Not supported** (no data): customers, regions beyond outlet locality, costs/profit, discounts,
taxes, refunds. Revenue here is **recorded gross sales (Σ price × quantity)**.

## Assumptions and limitations
- Currency is INR — assumption based on Bengaluru outlet names and Indian delivery platforms
  (Swiggy/Zomato); the file contains no currency column.
- The `Brand` column has a single value (`Burger Town`), so a brand filter would add no
  information; the brand is shown as dataset context instead.
- `Settlement` mixes payment method and channel (e.g. Dineout, SwiggyPay); it is reported as-is.
- The data looks systematically generated (fixed menu prices, no quality defects), which is
  consistent with an assessment dataset; the pipeline still validates as if it were not.
