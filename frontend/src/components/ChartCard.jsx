import { useState } from 'react'
import { EmptyState, LoadingState } from './States.jsx'

/**
 * Card wrapper shared by every chart: title, subtitle, optional metric toggle, loading and
 * empty states, and a "Table" view of the same numbers (identity never depends on color alone).
 */
export default function ChartCard({ title, subtitle, loading, empty, actions, table, height = 280, className = '', children }) {
  const [showTable, setShowTable] = useState(false)
  return (
    <section className={`card chart-card ${className}`} aria-busy={loading}>
      <header className="chart-card__header">
        <div>
          <h2 className="chart-card__title">{title}</h2>
          {subtitle && <p className="chart-card__subtitle">{subtitle}</p>}
        </div>
        <div className="chart-card__actions">
          {actions}
          {table && (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              aria-pressed={showTable}
              onClick={() => setShowTable((v) => !v)}
            >
              {showTable ? 'Chart' : 'Table'}
            </button>
          )}
        </div>
      </header>
      {loading ? (
        <LoadingState height={height} />
      ) : empty ? (
        <EmptyState height={height} />
      ) : showTable && table ? (
        <div className="table-wrap" style={{ maxHeight: height + 40 }}>
          <table className="data-table">
            <thead>
              <tr>{table.columns.map((c) => <th key={c.key} className={c.numeric ? 'num' : ''}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {table.rows.map((row, i) => (
                <tr key={i}>
                  {table.columns.map((c) => (
                    <td key={c.key} className={c.numeric ? 'num' : ''}>{c.format ? c.format(row[c.key], row) : row[c.key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-card__body" style={{ height }}>{children}</div>
      )}
    </section>
  )
}

export function SegmentedToggle({ value, onChange, options, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`segmented__btn ${value === o.value ? 'is-active' : ''}`}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Recharts tooltip content: text in text inks, a color swatch carries identity. */
export function ChartTooltip({ active, payload, label, labelFormatter, rows }) {
  if (!active || !payload?.length) return null
  const datum = payload[0].payload
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__label">{labelFormatter ? labelFormatter(label, datum) : label}</div>
      {rows(datum).map((r) => (
        <div key={r.name} className="chart-tooltip__row">
          {r.color && <span className="swatch" style={{ background: r.color }} />}
          <span className="chart-tooltip__name">{r.name}</span>
          <span className="chart-tooltip__value">{r.value}</span>
        </div>
      ))}
    </div>
  )
}
