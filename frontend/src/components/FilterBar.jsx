import { useEffect, useRef } from 'react'
import { formatDate } from '../utils/formatters.js'

const LIST_FILTERS = [
  { key: 'outlet', label: 'Outlet', optionsKey: 'outlets' },
  { key: 'category', label: 'Category', optionsKey: 'categories' },
  { key: 'orderType', label: 'Order type', optionsKey: 'orderTypes' },
  { key: 'settlement', label: 'Settlement', optionsKey: 'settlements' },
]

function shiftDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Presets are relative to the dataset's last date, not today: the data is historical. */
function presets(options) {
  const { minDate, maxDate } = options
  const clamp = (iso) => (iso < minDate ? minDate : iso)
  return [
    { label: 'All data', start: minDate, end: maxDate },
    { label: 'Last 90 days', start: clamp(shiftDays(maxDate, -89)), end: maxDate },
    { label: 'Last 30 days', start: clamp(shiftDays(maxDate, -29)), end: maxDate },
    { label: 'Last 7 days', start: clamp(shiftDays(maxDate, -6)), end: maxDate },
  ]
}

/** Checkbox dropdown built on <details>: keyboard accessible without extra libraries. */
function MultiSelect({ label, values, selected, onChange }) {
  const ref = useRef(null)
  useEffect(() => {
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) ref.current.open = false }
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [])
  const toggle = (v) => onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v])
  const summary = selected.length === 0 ? 'All' : selected.length === 1 ? selected[0] : `${selected.length} selected`
  return (
    <div className="field">
      <span className="field__label" id={`lbl-${label}`}>{label}</span>
      <details className="multiselect" ref={ref}>
        <summary className="multiselect__summary" aria-labelledby={`lbl-${label}`}>
          <span className={selected.length ? 'is-set' : ''}>{summary}</span>
        </summary>
        <div className="multiselect__menu" role="group" aria-label={`${label} options`}>
          {values.map((v) => (
            <label key={v} className="multiselect__option">
              <input type="checkbox" checked={selected.includes(v)} onChange={() => toggle(v)} />
              {v}
            </label>
          ))}
          {selected.length > 0 && (
            <button type="button" className="btn btn--ghost btn--small" onClick={() => onChange([])}>Clear</button>
          )}
        </div>
      </details>
    </div>
  )
}

export default function FilterBar({ options, filters, onChange, onReset }) {
  const set = (patch) => onChange({ ...filters, ...patch })
  const activePreset = presets(options).find((p) => p.start === filters.start && p.end === filters.end)
  return (
    <section className="card filter-bar" aria-label="Filters">
      <div className="filter-bar__row">
        <div className="field">
          <label className="field__label" htmlFor="f-start">From</label>
          <input id="f-start" type="date" className="input" value={filters.start} min={options.minDate}
            max={filters.end || options.maxDate} required
            onChange={(e) => e.target.value && set({ start: e.target.value })} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="f-end">To</label>
          <input id="f-end" type="date" className="input" value={filters.end} min={filters.start || options.minDate}
            max={options.maxDate} required
            onChange={(e) => e.target.value && set({ end: e.target.value })} />
        </div>
        {LIST_FILTERS.map((f) => (
          <MultiSelect key={f.key} label={f.label} values={options[f.optionsKey]} selected={filters[f.key]}
            onChange={(v) => set({ [f.key]: v })} />
        ))}
        <div className="field field--action">
          <button type="button" className="btn" onClick={onReset}>Reset</button>
        </div>
      </div>
      <div className="filter-bar__presets" role="group" aria-label="Date presets">
        {presets(options).map((p) => (
          <button key={p.label} type="button" className={`chip ${activePreset?.label === p.label ? 'is-active' : ''}`}
            aria-pressed={activePreset?.label === p.label} onClick={() => set({ start: p.start, end: p.end })}>
            {p.label}
          </button>
        ))}
        <span className="filter-bar__range">
          Data available {formatDate(options.minDate)} – {formatDate(options.maxDate)}
        </span>
      </div>
    </section>
  )
}

/** Removable chips for every non-default filter, so the active state is always visible. */
export function ActiveFilters({ options, filters, onChange }) {
  const chips = []
  if (filters.start !== options.minDate || filters.end !== options.maxDate) {
    chips.push({ id: 'dates', text: `${formatDate(filters.start)} – ${formatDate(filters.end)}`,
      remove: () => onChange({ ...filters, start: options.minDate, end: options.maxDate }) })
  }
  for (const f of LIST_FILTERS) {
    for (const v of filters[f.key]) {
      chips.push({ id: `${f.key}-${v}`, text: `${f.label}: ${v}`,
        remove: () => onChange({ ...filters, [f.key]: filters[f.key].filter((x) => x !== v) }) })
    }
  }
  if (!chips.length) return <p className="active-filters active-filters--none">Showing all data</p>
  return (
    <ul className="active-filters" aria-label="Active filters">
      {chips.map((c) => (
        <li key={c.id} className="chip chip--removable">
          {c.text}
          <button type="button" aria-label={`Remove filter ${c.text}`} onClick={c.remove}>×</button>
        </li>
      ))}
    </ul>
  )
}
