// Export of the currently displayed (already filtered) aggregates — never raw line items.

function escapeCell(value) {
  if (value === null || value === undefined) return ''
  let text = String(value)
  // Neutralise spreadsheet formula injection for text cells.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const toRows = (header, rows) => [header, ...rows].map((r) => r.map(escapeCell).join(','))

export function buildDashboardCsv(data, filters, options) {
  const s = data.summary
  const filterText = (key) => (filters[key]?.length ? filters[key].join(' | ') : 'All')
  const lines = [
    toRows(['Report', 'California Burrito — Business Analytics Dashboard (aggregated export)'], [
      ['Generated', new Date().toISOString()],
      ['Date from', filters.start || options.minDate],
      ['Date to (inclusive)', filters.end || options.maxDate],
      ['Outlets', filterText('outlet')],
      ['Categories', filterText('category')],
      ['Order types', filterText('orderType')],
      ['Settlements', filterText('settlement')],
      ['Currency', 'INR (assumed)'],
    ]),
    toRows(['Metric', 'Value'], [
      ['Total records (line items)', s.totalRecords],
      ['Total recorded revenue', s.totalRevenue],
      ['Total orders (distinct BillNo)', s.totalOrders],
      ['Average order value (matching lines)', s.avgOrderValue],
      ['Units sold', s.unitsSold],
      ['Active outlets', s.activeOutlets],
    ]),
    toRows([`Period (${data.trend.granularity})`, 'Revenue', 'Orders', 'Units'],
      data.trend.points.map((p) => [p.period, p.revenue, p.orders, p.units])),
    toRows(['Outlet', 'Revenue', 'Orders', 'Units', 'Average order value'],
      data.outlets.map((o) => [o.outlet, o.revenue, o.orders, o.units, o.avgOrderValue])),
    toRows(['Category', 'Revenue', 'Units', 'Orders containing category'],
      data.categories.map((c) => [c.category, c.revenue, c.units, c.orders])),
    toRows(['Top item (by revenue)', 'Category', 'Revenue', 'Units'],
      data.topItemsByRevenue.map((i) => [i.item, i.category, i.revenue, i.units])),
    toRows(['Order type', 'Orders', 'Revenue'], data.orderTypes.map((o) => [o.orderType, o.orders, o.revenue])),
    toRows(['Settlement', 'Orders', 'Revenue'], data.settlements.map((o) => [o.settlement, o.orders, o.revenue])),
    toRows(['Hour of day', 'Orders', 'Revenue'], data.hourly.map((h) => [h.hour, h.orders, h.revenue])),
  ]
  return lines.map((section) => section.join('\r\n')).join('\r\n\r\n')
}

export function downloadCsv(content, filename) {
  // BOM so Excel opens UTF-8 (₹, em dash) correctly.
  const blob = new Blob(['﻿', content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
