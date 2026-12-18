// Thin fetch wrapper. Relative URLs by default (same origin in production, Vite proxy in
// development); VITE_API_BASE_URL can point at a separately hosted API if ever needed.
const API_BASE = import.meta.env.VITE_API_BASE_URL || ''

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

async function getJson(path, params = {}, signal) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      if (value.length) search.set(key, value.join(','))
    } else {
      search.set(key, value)
    }
  }
  const qs = search.toString()
  let response
  try {
    response = await fetch(`${API_BASE}${path}${qs ? `?${qs}` : ''}`, { signal, headers: { Accept: 'application/json' } })
  } catch (err) {
    if (err.name === 'AbortError') throw err
    throw new ApiError('Could not reach the server. Check your connection and retry.', 0)
  }
  let body = null
  try {
    body = await response.json()
  } catch {
    // non-JSON body (e.g. proxy error page)
  }
  if (!response.ok) {
    throw new ApiError(body?.error?.message || `Request failed (${response.status})`, response.status)
  }
  return body
}

export const fetchFilterOptions = (signal) => getJson('/api/filters/options', {}, signal).then((b) => b.data)

/**
 * Filters are sent only when they narrow the data: a date equal to the dataset boundary is
 * omitted, so the default view always maps to the same server cache entry.
 */
export function toQueryParams(filters, options) {
  return {
    start: filters.start && filters.start !== options?.minDate ? filters.start : undefined,
    end: filters.end && filters.end !== options?.maxDate ? filters.end : undefined,
    outlet: filters.outlet,
    category: filters.category,
    orderType: filters.orderType,
    settlement: filters.settlement,
  }
}

export const fetchDashboard = (filters, options, signal) =>
  getJson('/api/analytics/dashboard', toQueryParams(filters, options), signal)
