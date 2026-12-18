import { useCallback, useEffect, useRef, useState } from 'react'
import Header from '../components/Header.jsx'
import FilterBar, { ActiveFilters } from '../components/FilterBar.jsx'
import KPISummary from '../components/KPISummary.jsx'
import Insights from '../components/Insights.jsx'
import { HourlyChart, MenuChart, OrderTypeChart, OutletChart, RevenueTrendChart, SettlementChart } from '../components/Charts.jsx'
import { EmptyState, ErrorState, LoadingState } from '../components/States.jsx'
import { fetchDashboard, fetchFilterOptions, toQueryParams } from '../services/api.js'
import { buildDashboardCsv, downloadCsv } from '../utils/csv.js'

const LIST_KEYS = ['outlet', 'category', 'orderType', 'settlement']
const DEBOUNCE_MS = 250

const defaultFilters = (options) => ({
  start: options.minDate, end: options.maxDate, outlet: [], category: [], orderType: [], settlement: [],
})

/** Restore filters from the URL so a filtered view can be shared or reloaded. */
function filtersFromUrl(options) {
  const params = new URLSearchParams(window.location.search)
  const filters = defaultFilters(options)
  const inRange = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && d >= options.minDate && d <= options.maxDate
  if (inRange(params.get('start'))) filters.start = params.get('start')
  if (inRange(params.get('end')) && params.get('end') >= filters.start) filters.end = params.get('end')
  const allowed = { outlet: options.outlets, category: options.categories, orderType: options.orderTypes, settlement: options.settlements }
  for (const key of LIST_KEYS) {
    const raw = params.get(key)
    if (raw) filters[key] = raw.split(',').filter((v) => allowed[key].includes(v))
  }
  return filters
}

function syncUrl(filters, options) {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(toQueryParams(filters, options))) {
    if (Array.isArray(v) ? v.length : v) params.set(k, Array.isArray(v) ? v.join(',') : v)
  }
  const qs = params.toString()
  window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname)
}

export default function Dashboard() {
  const [options, setOptions] = useState(null)
  const [optionsError, setOptionsError] = useState(null)
  const [filters, setFilters] = useState(null)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [reloadToken, setReloadToken] = useState(0)
  const loadedOnce = useRef(false)

  const loadOptions = useCallback(() => {
    const controller = new AbortController()
    setOptionsError(null)
    fetchFilterOptions(controller.signal)
      .then((opts) => {
        setOptions(opts)
        setFilters(filtersFromUrl(opts))
      })
      .catch((err) => { if (err.name !== 'AbortError') setOptionsError(err.message) })
    return () => controller.abort()
  }, [])

  useEffect(loadOptions, [loadOptions])

  // Fetch the dashboard whenever filters change. Debounced so typing a date or ticking several
  // boxes sends one request; the previous request is aborted so a slow, outdated response can
  // never overwrite a newer one.
  useEffect(() => {
    if (!filters || !options) return undefined
    const controller = new AbortController()
    syncUrl(filters, options)
    setLoading(true)
    setError(null)
    const timer = setTimeout(() => {
      fetchDashboard(filters, options, controller.signal)
        .then((body) => { loadedOnce.current = true; setData(body.data); setLoading(false) })
        .catch((err) => {
          if (err.name === 'AbortError') return
          setError(err.message)
          setLoading(false)
        })
    }, loadedOnce.current ? DEBOUNCE_MS : 0) // no debounce for the very first load
    return () => { clearTimeout(timer); controller.abort() }
  }, [filters, options, reloadToken])

  const resetFilters = () => setFilters(defaultFilters(options))

  const exportCsv = () => {
    if (!data) return
    const stamp = `${filters.start}_to_${filters.end}`
    downloadCsv(buildDashboardCsv(data, filters, options), `analytics_${stamp}.csv`)
  }

  if (optionsError) {
    return (
      <>
        <Header />
        <main className="container"><ErrorState message={optionsError} onRetry={loadOptions} /></main>
      </>
    )
  }
  if (!options || !filters) {
    return (
      <>
        <Header />
        <main className="container"><LoadingState label="Loading dashboard…" height={400} /></main>
      </>
    )
  }

  const initialLoad = loading && !data
  const isEmpty = data && data.summary.totalRecords === 0
  const s = data?.summary

  return (
    <>
      <Header options={options} onExport={exportCsv} exportDisabled={!data || loading || isEmpty} />
      <main className="container">
        <FilterBar options={options} filters={filters} onChange={setFilters} onReset={resetFilters} />
        <div className="status-row">
          <ActiveFilters options={options} filters={filters} onChange={setFilters} />
          <span className={`updating ${loading && data ? 'is-visible' : ''}`} role="status" aria-live="polite">
            {loading && data ? 'Updating…' : ''}
          </span>
        </div>

        {error ? (
          <ErrorState message={error} onRetry={() => setReloadToken((t) => t + 1)} />
        ) : isEmpty ? (
          <div className="card"><EmptyState message="No orders match these filters. Try widening the date range or clearing a filter." onReset={resetFilters} /></div>
        ) : (
          <div className={`dashboard ${loading && data ? 'is-stale' : ''}`}>
            <KPISummary summary={s} loading={initialLoad} />
            <div className="chart-grid">
              <RevenueTrendChart trend={data?.trend} loading={initialLoad} range={{ start: filters.start, end: filters.end }} />
              <OutletChart outlets={data?.outlets} totalRevenue={s?.totalRevenue} loading={initialLoad} />
              <MenuChart categories={data?.categories} topItemsByRevenue={data?.topItemsByRevenue}
                topItemsByUnits={data?.topItemsByUnits} loading={initialLoad} />
              <OrderTypeChart orderTypes={data?.orderTypes} totalOrders={s?.totalOrders} loading={initialLoad} />
              <SettlementChart settlements={data?.settlements} totalOrders={s?.totalOrders} loading={initialLoad} />
              <HourlyChart hourly={data?.hourly} loading={initialLoad} />
              {data && <Insights data={data} />}
            </div>
          </div>
        )}
        <footer className="app-footer">
          Revenue = recorded gross sales (unit price × quantity) in INR (assumed); excludes taxes, discounts and refunds,
          which are not in the dataset. Orders = distinct bill numbers. Independent assessment project — not an official
          California Burrito product.
        </footer>
      </main>
    </>
  )
}
