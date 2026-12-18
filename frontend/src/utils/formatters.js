// Currency is INR — a documented assumption (Bengaluru outlets, Swiggy/Zomato settlements).
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const inr2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num = new Intl.NumberFormat('en-IN')

export const formatCurrency = (value) => inr.format(value || 0)
export const formatCurrencyPrecise = (value) => inr2.format(value || 0)
export const formatNumber = (value) => num.format(value || 0)
export const formatPercent = (part, total) => (total ? `${((part / total) * 100).toFixed(1)}%` : '0%')

/** Indian short scale: ₹6.95 Cr, ₹12.4 L, ₹45.2K. */
export function formatCurrencyCompact(value) {
  const v = Number(value) || 0
  const abs = Math.abs(v)
  if (abs >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`
  if (abs >= 1e5) return `₹${(v / 1e5).toFixed(1)} L`
  if (abs >= 1e3) return `₹${(v / 1e3).toFixed(1)}K`
  return `₹${v.toFixed(0)}`
}

export function formatCompactNumber(value) {
  const v = Number(value) || 0
  if (Math.abs(v) >= 1e5) return `${(v / 1e5).toFixed(1)} L`
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(v)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-03-01" -> "1 Mar 2026" (parsed manually: the data has no timezone). */
export function formatDate(iso, { withYear = true } = {}) {
  if (!iso) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return withYear ? `${d} ${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]}`
}

export function formatPeriod(iso, granularity) {
  if (!iso) return ''
  const [y, m] = iso.split('-').map(Number)
  if (granularity === 'month') return `${MONTHS[m - 1]} ${String(y).slice(2)}`
  return formatDate(iso, { withYear: false })
}

export const formatHour = (h) => `${String(h).padStart(2, '0')}:00`
