import type { ReactNode } from 'react'
import { smarterCriteria, type SmarterDraft } from '../api/artifacts'
import { Icon } from './Icon'
import './smarter.css'

/** Определяет состояние заполнения критерия SMARTER по тексту. */
export function criterionState(text?: string | null): 'empty' | 'incomplete' | 'filled' {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return 'empty'
  if (trimmed.length < 12) return 'incomplete'
  return 'filled'
}

const stateLabels: Record<'empty' | 'incomplete' | 'filled', string> = {
  empty: 'Пусто',
  incomplete: 'Нужно уточнить',
  filled: 'Заполнен',
}

export function Smarter({ value, onChange, error, onFieldFocus, decisionTrail }: {
  value: SmarterDraft
  onFieldFocus?: (field: string) => void
  onChange: (value: SmarterDraft) => void
  error: string
  decisionTrail?: ReactNode
}) {
  const states = smarterCriteria.map(({ id }) => criterionState(value.criteria[id]))
  const completed = states.filter(state => state !== 'empty').length
  const allFilled = states.every(state => state === 'filled')
  const evalStatus = completed === 0 ? 'empty' : allFilled ? 'ready' : 'draft'
  const evalLabel =
    evalStatus === 'empty'
      ? 'Оценка: не начата'
      : evalStatus === 'ready'
        ? 'Оценка: готово к проверке тренером'
        : 'Оценка: черновик — проверьте с тренером'

  return (
    <div className="artifact smarter">
      <header className="smarter-header">
        <h1>SMARTER-цель проекта</h1>
        <div className="smarter-status-bar" aria-live="polite">
          <span className="smarter-fill-count">{completed} из {smarterCriteria.length} заполнено</span>
          <span className="smarter-eval-badge" data-eval={evalStatus}>{evalLabel}</span>
        </div>
      </header>
      <p className="smarter-assessment" role="status">{completed === 0
        ? 'Критерии пока не заполнены. После заполнения обсудите их с тренером.'
        : 'Заполнение показывает наличие текста. Оцените качество критериев вместе с тренером.'}</p>
      <div className="smarter-progress" role="progressbar" aria-label="Заполненные критерии"
        aria-valuemin={0} aria-valuemax={smarterCriteria.length} aria-valuenow={completed}>
        {smarterCriteria.map(({ id }, index) => {
          const state = states[index]
          return <span key={id} data-state={state} data-completed={state !== 'empty'} />
        })}
      </div>
      {decisionTrail}
      <div className="smarter-criteria">
        {smarterCriteria.map(({ id, letter, name, label, prompt }, index) => {
          const expanded = value.expanded === id
          const state = states[index]
          const hasText = state !== 'empty'
          return (
            <section key={id} data-state={state}
              className={expanded ? 'smarter-criterion smarter-criterion--open' : 'smarter-criterion'}>
              <button type="button" className="smarter-criterion-toggle" id={`smarter-toggle-${id}`}
                aria-expanded={expanded} aria-controls={`smarter-field-${id}`}
                onFocus={() => onFieldFocus?.(id)}
                onClick={() => onChange({ ...value, expanded: expanded ? null : id })}>
                <span className="smarter-letter" aria-hidden="true">{letter}</span>
                <span className="smarter-criterion-copy">
                  <span>{label} <small lang="en">{name}</small></span>
                  {!expanded && <small title={hasText ? value.criteria[id] : undefined}>{hasText ? value.criteria[id] : prompt}</small>}
                </span>
                <span className={`smarter-state-pill smarter-state-pill--${state}`}>
                  {state === 'filled' && <Icon name="smarter-done" />}
                  {stateLabels[state]}
                </span>
                <span className="smarter-chevron"><Icon name="smarter-chevron" /></span>
              </button>
              <div id={`smarter-field-${id}`} hidden={!expanded}>
                {expanded && (
                  <>
                    <textarea className="artifact-textarea" aria-labelledby={`smarter-toggle-${id}`}
                      onFocus={() => onFieldFocus?.(id)}
                      maxLength={4000} placeholder={prompt} value={value.criteria[id]}
                      onChange={event => onChange({
                        ...value, criteria: { ...value.criteria, [id]: event.target.value },
                      })} />
                    {state === 'incomplete' && (
                      <p className="smarter-incomplete-hint">
                        Добавьте конкретику: измеримый показатель или срок.
                      </p>
                    )}
                  </>
                )}
              </div>
            </section>
          )
        })}
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  )
}
