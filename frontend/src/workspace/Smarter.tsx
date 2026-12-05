import { smarterCriteria, type SmarterDraft } from '../api/mockSmarter'
import { Icon } from './Icon'
import './smarter.css'

export function Smarter({ value, onChange, error }: {
  value: SmarterDraft
  onChange: (value: SmarterDraft) => void
  error: boolean
}) {
  const completed = smarterCriteria.filter(({ id }) => value.criteria[id].trim()).length

  return (
    <div className="artifact smarter">
      <header className="smarter-header">
        <h1>SMARTER-цель проекта</h1>
        <span aria-live="polite">{completed} из {smarterCriteria.length}</span>
      </header>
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
                onClick={() => onChange({ ...value, expanded: expanded ? null : id })}>
                <span className="smarter-letter" aria-hidden="true">{letter}</span>
                <span className="smarter-criterion-copy">
                  <span>{name} — {label}</span>
                  {!expanded && <small title={filled ? value.criteria[id] : undefined}>{filled ? value.criteria[id] : prompt}</small>}
                </span>
                {filled && <span className="smarter-done" role="img" aria-label="Заполнено"><Icon name="smarter-done" /></span>}
                <span className="smarter-chevron"><Icon name="smarter-chevron" /></span>
              </button>
              <div id={`smarter-field-${id}`} hidden={!expanded}>
                {expanded && <textarea className="artifact-textarea" aria-labelledby={`smarter-toggle-${id}`}
                  placeholder={prompt} value={value.criteria[id]}
                  onChange={event => onChange({
                    ...value, criteria: { ...value.criteria, [id]: event.target.value },
                  })} />}
              </div>
            </section>
          )
        })}
      </div>
      {error && <p className="field-error" role="alert">Не удалось сохранить SMARTER в этом браузере.</p>}
    </div>
  )
}
