import { smarterCriteria, type SmarterDraft } from '../api/artifacts'
import { Icon } from './Icon'
import './smarter.css'

export function Smarter({ value, onChange, error, onFieldFocus }: {
  value: SmarterDraft
  onFieldFocus?: (field: string) => void
  onChange: (value: SmarterDraft) => void
  error: string
}) {
  const completed = smarterCriteria.filter(({ id }) => value.criteria[id].trim()).length

  return (
    <div className="artifact smarter">
      <header className="smarter-header">
        <h1>SMARTER-цель проекта</h1>
        <span aria-live="polite">{completed} из {smarterCriteria.length}</span>
      </header>
      <p className="smarter-assessment" role="status">{completed === 0
        ? 'Критерии пока не заполнены. После заполнения обсудите их с тренером.'
        : 'Заполнение показывает наличие текста. Оцените качество критериев вместе с тренером.'}</p>
      <div className="smarter-progress" role="progressbar" aria-label="Заполненные критерии"
        aria-valuemin={0} aria-valuemax={smarterCriteria.length} aria-valuenow={completed}>
        {smarterCriteria.map(({ id }) => <span key={id} data-completed={Boolean(value.criteria[id].trim())} />)}
      </div>
      <div className="smarter-criteria">
        {smarterCriteria.map(({ id, letter, name, label, prompt }) => {
          const expanded = value.expanded === id
          const filled = Boolean(value.criteria[id].trim())
          return (
            <section key={id} className={expanded ? 'smarter-criterion smarter-criterion--open' : 'smarter-criterion'}>
              <button type="button" className="smarter-criterion-toggle" id={`smarter-toggle-${id}`}
                aria-expanded={expanded} aria-controls={`smarter-field-${id}`}
                onFocus={() => onFieldFocus?.(id)}
                onClick={() => onChange({ ...value, expanded: expanded ? null : id })}>
                <span className="smarter-letter" aria-hidden="true">{letter}</span>
                <span className="smarter-criterion-copy">
                  <span>{label} <small lang="en">{name}</small></span>
                  {!expanded && <small title={filled ? value.criteria[id] : undefined}>{filled ? value.criteria[id] : prompt}</small>}
                </span>
                {filled && <span className="smarter-done" role="img" aria-label="Заполнено"><Icon name="smarter-done" /></span>}
                <span className="smarter-chevron"><Icon name="smarter-chevron" /></span>
              </button>
              <div id={`smarter-field-${id}`} hidden={!expanded}>
                {expanded && <textarea className="artifact-textarea" aria-labelledby={`smarter-toggle-${id}`}
                  onFocus={() => onFieldFocus?.(id)}
                  maxLength={4000} placeholder={prompt} value={value.criteria[id]}
                  onChange={event => onChange({
                    ...value, criteria: { ...value.criteria, [id]: event.target.value },
                  })} />}
              </div>
            </section>
          )
        })}
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  )
}
