import { formatCurrency, formatCurrencyCompact, formatNumber } from '../utils/formatters.js'

function KPICard({ label, value, title, detail, loading }) {
  return (
    <div className="card kpi" aria-busy={loading}>
      <div className="kpi__label">{label}</div>
      {loading ? (
        <div className="skeleton skeleton--text" aria-hidden="true" />
      ) : (
        <div className="kpi__value" title={title}>{value}</div>
      )}
      <div className="kpi__detail">{detail}</div>
    </div>
  )
}

export default function KPISummary({ summary, loading }) {
  const s = summary || {}
  const cards = [
    { label: 'Recorded revenue', value: formatCurrencyCompact(s.totalRevenue), title: formatCurrency(s.totalRevenue), detail: 'Σ price × quantity' },
    { label: 'Orders', value: formatNumber(s.totalOrders), detail: 'Distinct bill numbers' },
    { label: 'Avg order value', value: formatCurrency(s.avgOrderValue), detail: 'Matching revenue ÷ orders' },
    { label: 'Units sold', value: formatNumber(s.unitsSold), detail: 'Σ quantity' },
    { label: 'Line-item records', value: formatNumber(s.totalRecords), detail: s.avgLinesPerOrder ? `${s.avgLinesPerOrder} lines per order` : 'Rows in the dataset' },
    { label: 'Active outlets', value: formatNumber(s.activeOutlets), detail: 'With matching sales' },
  ]
  return (
    <section className="kpi-grid" aria-label="Key metrics">
      {cards.map((c) => <KPICard key={c.label} {...c} loading={loading && !summary} />)}
    </section>
  )
}
