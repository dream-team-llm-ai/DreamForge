import { useEffect, useRef, useState, type ReactNode } from 'react'
import { smarterCriteria, type CriterionId, type SmarterDraft } from '../api/artifacts'
import { errorMessage } from '../api/client'
import { OVERVIEW_MODULE_TITLES, type ProjectOverviewModuleKey } from '../api/projects'
import { Icon } from './Icon'
import './smarter.css'

export interface SmarterReviewBanner {
  triggerTitle: string | null
  reason: string
}

/** Возвращает данные спокойного баннера пересмотра SMARTER. */
export function getSmarterReviewBanner(
  needsReview: boolean,
  reviewTrigger?: string | null,
): SmarterReviewBanner | null {
  if (!needsReview) return null

  const triggerKey =
    typeof reviewTrigger === 'string' &&
    reviewTrigger !== 'smarter' &&
    Object.hasOwn(OVERVIEW_MODULE_TITLES, reviewTrigger)
      ? (reviewTrigger as ProjectOverviewModuleKey)
      : null
  const triggerTitle = triggerKey ? OVERVIEW_MODULE_TITLES[triggerKey] : null
  const reason = triggerTitle
    ? `Раздел «${triggerTitle}» обновился позже SMARTER — сверьте формулировки критериев цели.`
    : 'Обновился предыдущий этап — проверьте актуальность критериев SMARTER и подтвердите решение.'

  return {
    triggerTitle,
    reason,
  }
}

/** Определяет состояние заполнения критерия SMARTER по тексту. */
export function criterionState(text?: string | null): 'empty' | 'incomplete' | 'filled' {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return 'empty'
  if (trimmed.length < 12) return 'incomplete'
  return 'filled'
}

const smarterCriterionIds = new Set<string>(smarterCriteria.map(criterion => criterion.id))

/** Определяет раскрытый критерий SMARTER с учётом переключения поля из ИИ-тренера. */
export function resolveSmarterExpanded(
  valueExpanded: CriterionId | null,
  activeField?: string | null,
): CriterionId | null {
  if (activeField && smarterCriterionIds.has(activeField)) {
    return activeField as CriterionId
  }
  return valueExpanded
}

/** Вычисляет подавленное activeField после ручного клика по критерию SMARTER. */
export function resolveCollapsedActiveField(
  id: CriterionId,
  expanded: boolean,
  activeField?: string | null,
): string | null {
  if (expanded) return activeField === id ? id : null
  return activeField && activeField !== id ? activeField : null
}

const stateLabels: Record<'empty' | 'incomplete' | 'filled', string> = {
  empty: 'Пусто',
  incomplete: 'Нужно уточнить',
  filled: 'Заполнен',
}

export function Smarter({
  value,
  onChange,
  error,
  activeField,
  onFieldFocus,
  decisionTrail,
  needsReview = false,
  reviewTrigger = null,
  onConfirmReviewed,
}: {
  value: SmarterDraft
  activeField?: string | null
  onFieldFocus?: (field: string) => void
  onChange: (value: SmarterDraft) => void
  error: string
  decisionTrail?: ReactNode
  needsReview?: boolean
  reviewTrigger?: string | null
  onConfirmReviewed?: () => Promise<void> | void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [confirming, setConfirming] = useState(false)
  const [confirmError, setConfirmError] = useState('')
  const [prevActiveField, setPrevActiveField] = useState(activeField)
  const [collapsedActiveField, setCollapsedActiveField] = useState<string | null>(null)
  if (prevActiveField !== activeField) {
    setPrevActiveField(activeField)
    setCollapsedActiveField(null)
  }
  const effectiveActiveField =
    activeField && collapsedActiveField === activeField ? null : activeField
  const activeExpanded = resolveSmarterExpanded(value.expanded, effectiveActiveField)
  const reviewBanner = getSmarterReviewBanner(needsReview, reviewTrigger)

  useEffect(() => {
    if (!needsReview) setConfirmError('')
  }, [needsReview])

  useEffect(() => {
    if (!activeField || !smarterCriterionIds.has(activeField)) return
    const rafId = requestAnimationFrame(() => {
      const target = containerRef.current?.querySelector<HTMLElement>(
        `[data-search-field="smarter:${activeField}"]`,
      )
      if (!target || typeof target.scrollIntoView !== 'function') return
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      target.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' })
    })
    return () => cancelAnimationFrame(rafId)
  }, [activeField])

  async function handleConfirmReviewed() {
    if (!onConfirmReviewed || confirming) return
    setConfirming(true)
    setConfirmError('')
    try {
      await onConfirmReviewed()
    } catch (err) {
      setConfirmError(errorMessage(err, 'Не удалось сохранить подтверждение актуальности SMARTER.'))
    } finally {
      setConfirming(false)
    }
  }
  const states = smarterCriteria.map(({ id }) => criterionState(value.criteria[id]))
  const completed = states.filter(state => state !== 'empty').length
  const incompleteCount = states.filter(state => state === 'incomplete').length
  const filledCriteria = smarterCriteria.filter((_criterion, index) => states[index] !== 'empty')
  const qualityTone = completed === 0 ? 'empty' : 'team-check'
  const qualityLabel =
    completed === 0
      ? 'Качество не оценено — заполните критерии (заполненность ≠ оценка)'
      : 'Качество цели проверяет команда (заполненность ≠ оценка)'

  return (
    <div ref={containerRef} className="artifact smarter">
      <header className="smarter-header">
        <h1>SMARTER-цель проекта</h1>
        <div className="smarter-status-bar" aria-live="polite">
          <span className="smarter-fill-count">Заполнено {completed} из {smarterCriteria.length} полей</span>
          <span className="smarter-eval-badge" data-eval={qualityTone}>{qualityLabel}</span>
        </div>
      </header>
      <p className="smarter-assessment" role="status">{completed === 0
        ? 'Поля пока пусты. Заполните критерии и обсудите их качество с командой и тренером.'
        : incompleteCount > 0
          ? `Шкала отражает только наличие текста (${incompleteCount} требуют конкретики). Качество цели команда проверяет с тренером.`
          : 'Шкала отражает только наличие текста. Итоговое качество цели команда проверяет вместе с тренером.'}</p>
      <div className="smarter-progress" role="progressbar" aria-label="Заполненность полей SMARTER"
        aria-valuemin={0} aria-valuemax={smarterCriteria.length} aria-valuenow={completed}>
        {smarterCriteria.map(({ id }, index) => {
          const state = states[index]
          return <span key={id} data-state={state} data-completed={state !== 'empty'} />
        })}
      </div>
      {reviewBanner && (
        <aside className="smarter-review-banner" aria-label="Требуется пересмотр SMARTER">
          <div className="smarter-review-copy">
            <strong>Нужно пересмотреть критерии</strong>
            <p>{reviewBanner.reason}</p>
          </div>
          {onConfirmReviewed && (
            <button
              type="button"
              className="smarter-review-confirm-btn"
              disabled={confirming}
              aria-busy={confirming}
              onClick={() => void handleConfirmReviewed()}
            >
              {confirming ? 'Сохраняем…' : 'Проверено — сохранить актуальность'}
            </button>
          )}
          {confirmError && (
            <p className="field-error smarter-review-error" role="alert">
              {confirmError}
            </p>
          )}
        </aside>
      )}
      {decisionTrail}
      <details className="smarter-summary">
        <summary>
          <span>Сводный просмотр заполненных критериев ({completed} из {smarterCriteria.length})</span>
          <svg className="smarter-summary-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        {completed === 0 ? (
          <p className="smarter-summary-empty">
            Пока не заполнено ни одного критерия — раскройте пункты ниже.
          </p>
        ) : (
          <dl className="smarter-summary-list">
            {filledCriteria.map(({ id, letter, name, label }) => (
              <div className="smarter-summary-item" key={id}>
                <dt>
                  <span className="smarter-summary-letter" aria-hidden="true">{letter}</span>
                  <span>{label} <small lang="en">{name}</small></span>
                </dt>
                <dd>{(value.criteria[id] ?? '').trim()}</dd>
              </div>
            ))}
          </dl>
        )}
      </details>
      <div className="smarter-criteria">
        {smarterCriteria.map(({ id, letter, name, label, prompt }, index) => {
          const expanded = activeExpanded === id
          const state = states[index]
          const hasText = state !== 'empty'
          return (
            <section key={id} data-state={state}
              data-search-field={`smarter:${id}`}
              tabIndex={-1}
              className={expanded ? 'smarter-criterion smarter-criterion--open' : 'smarter-criterion'}>
              <button type="button" className="smarter-criterion-toggle" id={`smarter-toggle-${id}`}
                aria-expanded={expanded} aria-controls={`smarter-field-${id}`}
                onClick={() => {
                  setCollapsedActiveField(resolveCollapsedActiveField(id, expanded, activeField))
                  if (!expanded) onFieldFocus?.(id)
                  onChange({ ...value, expanded: expanded ? null : id })
                }}>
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
