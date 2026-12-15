import { useRef, useState, type ReactNode } from 'react'
import type { FunnelLevel, Ikr as IkrValue } from '../api/artifacts'
import { IconButton } from './Icon'
import { formatArtifactSaveStatus, type SaveStatus } from './useSaveQueue'
import './artifact.css'

export { formatArtifactSaveStatus }

export interface IkrImplementationBias {
  reason: string
  question: string
}

const IKR_NO_SYSTEM_PHRASE =
  /(?:^|[^а-яёa-z0-9-])(?:(?:если\s+)?(?:самой\s+)?систем[а-яё]*\s+(?:нет|не\s+существует)|(?:нет|без)\s+систем[а-яё]*)(?=$|[^а-яёa-z0-9-])/gi

const IKR_ARTIFACT_PATTERN =
  /(?:^|[^а-яёa-z0-9-])(?:мобильн[а-яё]*\s+приложени[а-яё]*|приложени[а-яё]*|веб-?сервис[а-яё]*|сервис[а-яё]*|телеграм-?бот[а-яё]*|чат-?бот[а-яё]*|бот(?:а|у|ом|е|ы|ов|ам|ами|ах)?|сайт(?:а|у|ом|е|ы|ов|ам|ами|ах)?|платформ[а-яё]*|систем[а-яё]*)(?=$|[^а-яёa-z0-9-])/i

const IKR_USER_EFFECT_PATTERN =
  /пользовател|клиент|студент|участник|команд|человек|получа|экономи|сокраща|избав|исчеза|автоматически|сам[ао]?\s+(?:напоминает|выполняет|решает)|быстрее|без\s+ручн|без\s+ошибок|меньше\s+времени|ценност/i

const IKR_CONVENIENCE_WITH_USER_PATTERN =
  /(?:пользовател|клиент|студент|участник|команд|человек)[а-яё]*[^.!?\n]{0,30}удобн|удобн[а-яё]*[^.!?\n]{0,30}(?:пользовател|клиент|студент|участник|команд|человек)/i

/** Проверяет формулировки уровней ИКР на уклон в реализацию вместо пользовательского эффекта. */
export function checkIkrImplementationBias(value: IkrValue): IkrImplementationBias | null {
  for (const rawLevel of value.levels) {
    const trimmed = rawLevel.trim()
    if (!trimmed) continue
    const normalized = trimmed.replace(IKR_NO_SYSTEM_PHRASE, ' ').trim()
    if (!normalized) continue
    const hasArtifact = IKR_ARTIFACT_PATTERN.test(normalized)
    if (!hasArtifact) continue
    const hasUserEffect =
      IKR_USER_EFFECT_PATTERN.test(normalized) || IKR_CONVENIENCE_WITH_USER_PATTERN.test(normalized)
    if (!hasUserEffect) {
      return {
        reason: 'Формулировка описывает инструмент или реализацию, а не желаемый эффект.',
        question: 'Что изменится у пользователя, когда эта задача будет решена?',
      }
    }
  }
  return null
}

const fields = [
  ['Система сама выполняет функцию', 'Опишите, какую функцию система выполняет самостоятельно'],
  ['Системы нет, а функция выполняется', 'Что должно происходить, если самой системы не существует'],
  ['Функция вообще не нужна', 'При каких условиях потребность исчезает совсем'],
] as const

const funnelTransfer = 'application/x-dreamforge-funnel'
const ikrLevelFields = ['level_1_self_service', 'level_2_no_system', 'level_3_no_need'] as const

export function Ikr({ value, onChange, error, saveStatus, onFieldFocus, decisionTrail }: {
  value: IkrValue
  onFieldFocus?: (field: string) => void
  onChange: (value: IkrValue) => void
  error: string
  saveStatus?: SaveStatus
  decisionTrail?: ReactNode
}) {
  const [dragged, setDragged] = useState<string | null>(null)
  const pendingFunnelId = useRef<string | null>(null)
  const statusInfo = formatArtifactSaveStatus(saveStatus, error)
  const biasHint = checkIkrImplementationBias(value)

  function updateFunnel(funnel: FunnelLevel[]) {
    onChange({ ...value, funnel: funnel.map((row, index) => ({ ...row, order: index + 1 })) })
  }

  function moveLevel(id: string, index: number) {
    const level = value.funnel.find(row => row.id === id)
    if (!level || index < 0 || index >= value.funnel.length) return
    const next = value.funnel.filter(row => row.id !== id)
    next.splice(index, 0, level)
    updateFunnel(next)
  }

  return (
    <div className="artifact ikr">
      <div className="artifact-header-row">
        <h1>Идеальный конечный результат</h1>
        <span className={`artifact-save-status artifact-save-status--${statusInfo.tone}`} role="status" aria-live="polite">
          {statusInfo.label}
        </span>
      </div>
      <p className="ikr-flow-summary">
        Последовательность: <strong>Шаг 1. Три уровня</strong> → <strong>Шаг 2. Воронка ИКР</strong>
      </p>
      {error && <p className="field-error" role="alert">{error}</p>}
      {decisionTrail}
      <section className="ikr-levels ikr-step-card" aria-labelledby="ikr-levels">
        <div className="ikr-step-header">
          <span className="ikr-step-badge">Шаг 1</span>
          <h2 id="ikr-levels">Три уровня ИКР</h2>
          <span className={`artifact-save-status artifact-save-status--${statusInfo.tone} ikr-step-status`}>
            {statusInfo.label}
          </span>
        </div>
        <div className="ikr-fields">
          {fields.map(([title, placeholder], index) => (
            <label key={title} data-search-field={`ikr:${ikrLevelFields[index]}`} tabIndex={-1}>
              <span className="ikr-field-label"><span aria-hidden="true">{index + 1}</span>{title}</span>
              {index === 0 && <small className="ikr-example">Пример заполнения: система сама напоминает команде о ближайшей встрече.</small>}
              <textarea className="artifact-textarea" placeholder={placeholder} value={value.levels[index]} maxLength={4000}
                onFocus={() => onFieldFocus?.(ikrLevelFields[index])}
                onChange={event => {
                  const levels: IkrValue['levels'] = [...value.levels]
                  levels[index] = event.target.value
                  onChange({ ...value, levels })
                }} />
            </label>
          ))}
        </div>
        {biasHint && (
          <aside className="ikr-soft-hint" role="note">
            <strong>{biasHint.reason}</strong>
            <span>{biasHint.question}</span>
          </aside>
        )}
      </section>
      <div className="ikr-step-connector">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 3v10m0 0-3.5-3.5M8 13l3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>Далее: разложите идею по шагам воронки</span>
      </div>
      <section className="ikr-funnel ikr-step-card" aria-labelledby="ikr-funnel" data-search-field="ikr:funnel_levels" tabIndex={-1}>
        <header>
          <div className="ikr-step-header">
            <span className="ikr-step-badge">Шаг 2</span>
            <h2 id="ikr-funnel">Воронка ИКР</h2>
            <span className={`artifact-save-status artifact-save-status--${statusInfo.tone} ikr-step-status`}>
              {statusInfo.label}
            </span>
          </div>
          <button type="button" className="text-button" disabled={value.funnel.length >= 20} onClick={() => {
            const level = { id: crypto.randomUUID(), text: '' }
            pendingFunnelId.current = level.id
            updateFunnel([...value.funnel, level])
          }}>Добавить уровень</button>
        </header>
        {!value.funnel.length && <p>Например: выполнить вручную → получить подсказку → автоматизировать.</p>}
        <ol>
          {value.funnel.map((level, index) => (
            <li key={level.id} className={dragged === level.id ? 'ikr-funnel-dragged' : undefined}
              style={{ width: `max(52%, calc(100% - ${Math.min(index, 6) * 40 + 39}px))` }}
              onDragOver={event => {
                if (!event.dataTransfer.types.includes(funnelTransfer)) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
              }}
              onDrop={event => {
                const id = event.dataTransfer.getData(funnelTransfer)
                if (!id) return
                event.preventDefault()
                if (id !== level.id) moveLevel(id, index)
                setDragged(null)
              }}>
              <span aria-hidden="true" draggable onDragStart={event => {
                event.dataTransfer.setData(funnelTransfer, level.id)
                event.dataTransfer.effectAllowed = 'move'
                setDragged(level.id)
              }} onDragEnd={() => setDragged(null)}>{index + 1}</span>
              <input aria-label={`Уровень воронки ${index + 1}`} placeholder="Опишите уровень" maxLength={2000} value={level.text}
                ref={element => {
                  if (element && pendingFunnelId.current === level.id) {
                    pendingFunnelId.current = null
                    element.focus()
                  }
                }}
                onFocus={() => onFieldFocus?.('funnel_levels')}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                onChange={event => onChange({ ...value, funnel: value.funnel.map(row => row.id === level.id
                  ? { ...row, text: event.target.value } : row) })}
                onKeyDown={event => {
                  if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
                  event.preventDefault()
                  moveLevel(level.id, index + (event.key === 'ArrowUp' ? -1 : 1))
                }} />
              <IconButton icon="ikr-delete" label={`Удалить уровень ${index + 1}`}
                onClick={() => updateFunnel(value.funnel.filter(row => row.id !== level.id))} />
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
