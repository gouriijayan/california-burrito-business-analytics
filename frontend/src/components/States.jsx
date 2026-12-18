export function LoadingState({ label = 'Loading…', height = 260 }) {
  return (
    <div className="state state--loading" style={{ minHeight: height }} role="status" aria-live="polite">
      <div className="skeleton" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </div>
  )
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="state state--error" role="alert">
      <p className="state__title">Something went wrong</p>
      <p className="state__text">{message}</p>
      {onRetry && (
        <button type="button" className="btn btn--primary" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  )
}

export function EmptyState({ message = 'No data matches the current filters.', onReset, height = 200 }) {
  return (
    <div className="state state--empty" style={{ minHeight: height }}>
      <p className="state__text">{message}</p>
      {onReset && (
        <button type="button" className="btn" onClick={onReset}>
          Reset filters
        </button>
      )}
    </div>
  )
}
