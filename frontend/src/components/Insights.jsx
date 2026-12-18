import { useMemo } from 'react'
import { buildInsights } from '../utils/insights.js'

export default function Insights({ data }) {
  // Derived from the aggregates already on screen; recomputed only when they change.
  const insights = useMemo(() => buildInsights(data), [data])
  if (!insights.length) return null
  return (
    <section className="card insights" aria-label="Data-driven insights">
      <h2 className="chart-card__title">Data-driven insights</h2>
      <p className="chart-card__subtitle">Calculated from the filtered aggregates (rule-based, not AI-generated)</p>
      <ul className="insights__list">
        {insights.map((i) => (
          <li key={i.label}>
            <span className="insights__label">{i.label}</span>
            <span>{i.text}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
