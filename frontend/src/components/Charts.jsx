import { useState } from 'react'
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import ChartCard, { ChartTooltip, SegmentedToggle } from './ChartCard.jsx'
import { COLORS, FALLBACK_COLOR, ORDER_TYPE_COLORS, axisProps } from './chartTheme.js'
import {
  formatCompactNumber, formatCurrency, formatCurrencyCompact, formatHour, formatNumber, formatPercent, formatPeriod,
} from '../utils/formatters.js'

const METRICS = {
  revenue: { label: 'Revenue', color: COLORS.revenue, tick: formatCurrencyCompact, full: formatCurrency },
  orders: { label: 'Orders', color: COLORS.revenue, tick: formatCompactNumber, full: formatNumber },
  units: { label: 'Units', color: COLORS.units, tick: formatCompactNumber, full: formatNumber },
  avgOrderValue: { label: 'Avg order value', color: COLORS.revenue, tick: (v) => `₹${Math.round(v)}`, full: (v) => `₹${v.toFixed(2)}` },
}
const GRANULARITY_LABEL = { day: 'Daily', week: 'Weekly (weeks start Monday)', month: 'Monthly' }

/* ---------- Revenue trend: line ---------- */
/** Last day covered by a trend bucket starting at `period`. */
function bucketEnd(period, granularity) {
  const d = new Date(`${period}T00:00:00Z`)
  if (granularity === 'week') d.setUTCDate(d.getUTCDate() + 6)
  if (granularity === 'month') { d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0) }
  return d.toISOString().slice(0, 10)
}

export function RevenueTrendChart({ trend, loading, range }) {
  const [metric, setMetric] = useState('revenue')
  const m = METRICS[metric]
  // A week/month cut by the selected range has fewer days and would look like a slump, so
  // such edge periods are marked as partial instead of being drawn like full periods.
  const points = (trend?.points || []).map((p) => ({
    ...p,
    partial: trend.granularity !== 'day' && range && (p.period < range.start || bucketEnd(p.period, trend.granularity) > range.end),
  }))
  return (
    <ChartCard
      title={`${m.label} over time`}
      subtitle={trend ? `${GRANULARITY_LABEL[trend.granularity]}${points.some((p) => p.partial) ? ' · hollow orange markers = partial periods' : ''}` : ' '}
      loading={loading}
      empty={!points.length}
      height={300}
      className="span-2"
      actions={<SegmentedToggle label="Trend metric" value={metric} onChange={setMetric}
        options={[{ value: 'revenue', label: 'Revenue' }, { value: 'orders', label: 'Orders' }]} />}
      table={{
        columns: [
          { key: 'period', label: 'Period', format: (v) => formatPeriod(v, trend?.granularity === 'month' ? 'month' : 'day') + (trend?.granularity === 'month' ? '' : ` ${v.slice(0, 4)}`) },
          { key: 'revenue', label: 'Revenue', numeric: true, format: formatCurrency },
          { key: 'orders', label: 'Orders', numeric: true, format: formatNumber },
          { key: 'units', label: 'Units', numeric: true, format: formatNumber },
        ],
        rows: points,
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: 4 }}>
          <CartesianGrid stroke={COLORS.grid} vertical={false} />
          <XAxis dataKey="period" {...axisProps} minTickGap={28} tickFormatter={(v) => formatPeriod(v, trend.granularity)} />
          <YAxis {...axisProps} width={64} tickFormatter={m.tick} />
          <Tooltip
            cursor={{ stroke: COLORS.axis, strokeDasharray: '3 3' }}
            content={<ChartTooltip
              labelFormatter={(v) => (trend.granularity === 'week' ? `Week of ${formatPeriod(v, 'day')} ${v.slice(0, 4)}` : formatPeriod(v, trend.granularity) + (trend.granularity === 'day' ? ` ${v.slice(0, 4)}` : ''))}
              rows={(d) => [
                { name: 'Revenue', value: formatCurrency(d.revenue), color: metric === 'revenue' ? m.color : undefined },
                { name: 'Orders', value: formatNumber(d.orders), color: metric === 'orders' ? m.color : undefined },
                { name: 'Avg order value', value: formatCurrency(d.orders ? d.revenue / d.orders : 0) },
                ...(d.partial ? [{ name: 'Partial period', value: 'not all days in range' }] : []),
              ]}
            />}
          />
          <Line type="monotone" dataKey={metric} stroke={m.color} strokeWidth={2}
            dot={(props) => (props.payload.partial
              ? <circle key={props.index} cx={props.cx} cy={props.cy} r={4.5} fill="#fff" stroke={COLORS.units} strokeWidth={2} />
              : <g key={props.index} />)}
            activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

/* ---------- Generic ranked horizontal bar ---------- */
function RankedBars({ data, categoryKey, metric, height, labelWidth = 110 }) {
  const m = METRICS[metric]
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 68, bottom: 0, left: 0 }} barCategoryGap={4}>
        <CartesianGrid stroke={COLORS.grid} horizontal={false} />
        <XAxis type="number" {...axisProps} tickFormatter={m.tick} />
        <YAxis type="category" dataKey={categoryKey} {...axisProps} width={labelWidth} interval={0} />
        <Tooltip
          cursor={{ fill: 'rgba(31,122,79,0.06)' }}
          content={<ChartTooltip rows={(d) => [
            { name: 'Revenue', value: formatCurrency(d.revenue) },
            ...(d.orders !== undefined ? [{ name: 'Orders', value: formatNumber(d.orders) }] : []),
            ...(d.units !== undefined ? [{ name: 'Units', value: formatNumber(d.units) }] : []),
            ...(d.avgOrderValue !== undefined ? [{ name: 'Avg order value', value: METRICS.avgOrderValue.full(d.avgOrderValue) }] : []),
          ]} />}
        />
        <Bar dataKey={metric} fill={m.color} radius={[0, 4, 4, 0]} maxBarSize={26} isAnimationActive={false}
          label={{ position: 'right', fill: '#3d4741', fontSize: 12, formatter: m.tick }} />
      </BarChart>
    </ResponsiveContainer>
  )
}

/* ---------- Outlet performance ---------- */
export function OutletChart({ outlets, loading, totalRevenue }) {
  const [metric, setMetric] = useState('revenue')
  const data = [...(outlets || [])].sort((a, b) => b[metric] - a[metric])
  return (
    <ChartCard
      title="Outlet performance"
      subtitle={`All ${data.length} outlets, ranked by ${METRICS[metric].label.toLowerCase()}`}
      loading={loading}
      empty={!data.length}
      height={Math.max(160, data.length * 40)}
      actions={<SegmentedToggle label="Outlet metric" value={metric} onChange={setMetric} options={[
        { value: 'revenue', label: 'Revenue' }, { value: 'orders', label: 'Orders' }, { value: 'avgOrderValue', label: 'AOV' },
      ]} />}
      table={{
        columns: [
          { key: 'outlet', label: 'Outlet' },
          { key: 'revenue', label: 'Revenue', numeric: true, format: formatCurrency },
          { key: 'share', label: 'Share', numeric: true, format: (_, r) => formatPercent(r.revenue, totalRevenue) },
          { key: 'orders', label: 'Orders', numeric: true, format: formatNumber },
          { key: 'avgOrderValue', label: 'AOV', numeric: true, format: (v) => `₹${v.toFixed(2)}` },
        ],
        rows: data,
      }}
    >
      <RankedBars data={data} categoryKey="outlet" metric={metric} height="100%" />
    </ChartCard>
  )
}

/* ---------- Menu performance: categories or top items, revenue or units ---------- */
export function MenuChart({ categories, topItemsByRevenue, topItemsByUnits, loading }) {
  const [view, setView] = useState('categories')
  const [metric, setMetric] = useState('revenue')
  const data = view === 'categories'
    ? [...(categories || [])].sort((a, b) => b[metric] - a[metric])
    : (metric === 'revenue' ? topItemsByRevenue : topItemsByUnits) || []
  const key = view === 'categories' ? 'category' : 'item'
  return (
    <ChartCard
      title="Menu performance"
      subtitle={view === 'categories'
        ? `All categories by ${metric === 'revenue' ? 'recorded revenue' : 'units sold'}`
        : `Top 10 items by ${metric === 'revenue' ? 'recorded revenue' : 'units sold'}`}
      loading={loading}
      empty={!data.length}
      height={Math.max(160, data.length * 34)}
      actions={<>
        <SegmentedToggle label="Menu level" value={view} onChange={setView}
          options={[{ value: 'categories', label: 'Categories' }, { value: 'items', label: 'Top items' }]} />
        <SegmentedToggle label="Menu metric" value={metric} onChange={setMetric}
          options={[{ value: 'revenue', label: 'Revenue' }, { value: 'units', label: 'Units' }]} />
      </>}
      table={{
        columns: [
          { key, label: view === 'categories' ? 'Category' : 'Item' },
          ...(view === 'items' ? [{ key: 'category', label: 'Category' }] : []),
          { key: 'revenue', label: 'Revenue', numeric: true, format: formatCurrency },
          { key: 'units', label: 'Units', numeric: true, format: formatNumber },
        ],
        rows: data,
      }}
    >
      <RankedBars data={data} categoryKey={key} metric={metric} height="100%" labelWidth={view === 'items' ? 170 : 90} />
    </ChartCard>
  )
}

/* ---------- Order type: donut (3 categories, clear part-to-whole) ---------- */
export function OrderTypeChart({ orderTypes, loading, totalOrders }) {
  const data = orderTypes || []
  return (
    <ChartCard
      title="Order type mix"
      subtitle="Share of distinct orders"
      loading={loading}
      empty={!data.length}
      height={240}
      table={{
        columns: [
          { key: 'orderType', label: 'Order type' },
          { key: 'orders', label: 'Orders', numeric: true, format: formatNumber },
          { key: 'share', label: 'Share', numeric: true, format: (_, r) => formatPercent(r.orders, totalOrders) },
          { key: 'revenue', label: 'Revenue', numeric: true, format: formatCurrency },
        ],
        rows: data,
      }}
    >
      <div className="donut">
        <div className="donut__chart">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={data} dataKey="orders" nameKey="orderType" innerRadius="58%" outerRadius="90%"
                paddingAngle={1} stroke="#fff" strokeWidth={2} isAnimationActive={false}>
                {data.map((d) => <Cell key={d.orderType} fill={ORDER_TYPE_COLORS[d.orderType] || FALLBACK_COLOR} />)}
              </Pie>
              <Tooltip content={<ChartTooltip labelFormatter={(_, d) => d.orderType} rows={(d) => [
                { name: 'Orders', value: `${formatNumber(d.orders)} (${formatPercent(d.orders, totalOrders)})`, color: ORDER_TYPE_COLORS[d.orderType] },
                { name: 'Revenue', value: formatCurrency(d.revenue) },
              ]} />} />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <ul className="legend">
          {data.map((d) => (
            <li key={d.orderType}>
              <span className="swatch" style={{ background: ORDER_TYPE_COLORS[d.orderType] || FALLBACK_COLOR }} />
              <span className="legend__name">{d.orderType}</span>
              <span className="legend__value">{formatPercent(d.orders, totalOrders)}</span>
              <span className="legend__sub">{formatNumber(d.orders)} orders</span>
            </li>
          ))}
        </ul>
      </div>
    </ChartCard>
  )
}

/* ---------- Settlement / channel: ranked bars (4 close-ish values: bars beat a pie) ---------- */
export function SettlementChart({ settlements, loading, totalOrders }) {
  const data = settlements || []
  return (
    <ChartCard
      title="Settlement / channel"
      subtitle="Distinct orders by payment or ordering channel"
      loading={loading}
      empty={!data.length}
      height={Math.max(150, data.length * 40)}
      table={{
        columns: [
          { key: 'settlement', label: 'Settlement' },
          { key: 'orders', label: 'Orders', numeric: true, format: formatNumber },
          { key: 'share', label: 'Share', numeric: true, format: (_, r) => formatPercent(r.orders, totalOrders) },
          { key: 'revenue', label: 'Revenue', numeric: true, format: formatCurrency },
        ],
        rows: data,
      }}
    >
      <RankedBars data={data} categoryKey="settlement" metric="orders" height="100%" labelWidth={124} />
    </ChartCard>
  )
}

/* ---------- Hourly orders: columns ---------- */
export function HourlyChart({ hourly, loading }) {
  const data = hourly || []
  return (
    <ChartCard
      className="span-2"
      title="Orders by hour of day"
      subtitle="Distinct orders per hour, all selected days combined"
      loading={loading}
      empty={!data.length}
      height={240}
      table={{
        columns: [
          { key: 'hour', label: 'Hour', format: formatHour },
          { key: 'orders', label: 'Orders', numeric: true, format: formatNumber },
          { key: 'revenue', label: 'Revenue', numeric: true, format: formatCurrency },
        ],
        rows: data,
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={2}>
          <CartesianGrid stroke={COLORS.grid} vertical={false} />
          <XAxis dataKey="hour" {...axisProps} tickFormatter={(h) => `${h}h`} interval={0} />
          <YAxis {...axisProps} width={48} tickFormatter={formatCompactNumber} />
          <Tooltip cursor={{ fill: 'rgba(31,122,79,0.06)' }} content={<ChartTooltip
            labelFormatter={(h) => `${formatHour(h)}–${formatHour((h + 1) % 24)}`}
            rows={(d) => [{ name: 'Orders', value: formatNumber(d.orders), color: COLORS.revenue }, { name: 'Revenue', value: formatCurrency(d.revenue) }]}
          />} />
          <Bar dataKey="orders" fill={COLORS.revenue} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}
