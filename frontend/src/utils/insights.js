import { formatCurrencyCompact, formatHour, formatNumber, formatPercent } from './formatters.js'

/**
 * Deterministic, data-driven statements computed from the aggregates on screen
 * (no external AI service). Each returns null when the data cannot support it.
 */
export function buildInsights(data) {
  if (!data || !data.summary.totalRecords) return []
  const { summary, outlets, categories, topItemsByUnits, orderTypes, hourly, settlements } = data
  const insights = []

  if (outlets.length > 1) {
    const [top] = outlets
    insights.push({
      label: 'Top outlet',
      text: `${top.outlet} generated ${formatCurrencyCompact(top.revenue)} — ${formatPercent(top.revenue, summary.totalRevenue)} of recorded revenue.`,
    })
    const byAov = [...outlets].sort((a, b) => b.avgOrderValue - a.avgOrderValue)[0]
    insights.push({
      label: 'Highest average order value',
      text: `${byAov.outlet} at ₹${byAov.avgOrderValue.toFixed(0)} per order, vs ₹${summary.avgOrderValue.toFixed(0)} overall.`,
    })
  }
  if (categories.length) {
    const [top] = categories
    insights.push({
      label: 'Leading category',
      text: `${top.category} contributed ${formatPercent(top.revenue, summary.totalRevenue)} of revenue (${formatNumber(top.units)} units).`,
    })
  }
  if (topItemsByUnits.length) {
    const [top] = topItemsByUnits
    insights.push({ label: 'Most-ordered item', text: `${top.item} — ${formatNumber(top.units)} units sold.` })
  }
  if (hourly.length) {
    const peak = hourly.reduce((a, b) => (b.orders > a.orders ? b : a))
    insights.push({
      label: 'Busiest hour',
      text: `${formatHour(peak.hour)}–${formatHour((peak.hour + 1) % 24)} with ${formatNumber(peak.orders)} orders (${formatPercent(peak.orders, summary.totalOrders)}).`,
    })
  }
  if (orderTypes.length) {
    const [top] = orderTypes
    insights.push({ label: 'Dominant order type', text: `${top.orderType}: ${formatPercent(top.orders, summary.totalOrders)} of orders.` })
  }
  const aggregators = settlements.filter((s) => /swiggy|zomato/i.test(s.settlement))
  if (aggregators.length && settlements.length > aggregators.length) {
    const orders = aggregators.reduce((acc, s) => acc + s.orders, 0)
    insights.push({ label: 'Aggregator share', text: `SwiggyPay + ZomatoPay settled ${formatPercent(orders, summary.totalOrders)} of orders.` })
  }
  return insights
}
