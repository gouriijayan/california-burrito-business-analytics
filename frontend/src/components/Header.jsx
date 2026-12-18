import { formatDate, formatNumber } from '../utils/formatters.js'

export default function Header({ options, onExport, exportDisabled }) {
  return (
    <header className="app-header">
      <div className="app-header__inner">
        <div>
          <h1 className="app-header__title">California Burrito — Business Analytics Dashboard</h1>
          <p className="app-header__meta">
            {options ? (
              <>
                Brand in dataset: <strong>{options.brands.join(', ')}</strong> · {options.outlets.length} outlets ·{' '}
                {formatDate(options.minDate)} – {formatDate(options.maxDate)}
                {options.lastImport && <> · {formatNumber(options.lastImport.importedRows)} line items imported</>}
              </>
            ) : (
              'Restaurant order line-item analytics'
            )}
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={onExport} disabled={exportDisabled}>
          Export CSV
        </button>
      </div>
    </header>
  )
}
