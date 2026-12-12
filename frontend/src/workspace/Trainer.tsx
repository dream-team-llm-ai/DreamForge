import { useEffect, useRef, useState } from 'react'
import { BACKLOG_TYPE_LABELS } from '../api/backlog'
import {
  TRAINER_MODE_LABELS,
  stagePrompt,
  starterPrompts,
  type Dialog,
  type DraftOperation,
} from '../api/trainer'
import type {
  BacklogDraftPatch,
  DraftArtifactType,
  DraftOut,
  DraftTargetKind,
  SprintDraftPatch,
  TeamReviewDraftPatch,
  TrainerMode,
  MaterialOut,
} from '../api/types'
import { PrimaryButton } from '../ui'
import { Icon, IconButton } from './Icon'
import './trainer.css'

const promptIcons = ['prompt-idea', 'prompt-route', 'prompt-search', 'prompt-method']
export type PromptId = typeof starterPrompts[number]['id']

const TARGET_KIND_LABELS: Record<DraftTargetKind, string> = {
  artifact: 'Артефакт',
  backlog: 'Бэклог',
  sprint: 'Спринт',
  team_review: 'Встреча',
}

const ARTIFACT_TYPE_LABELS: Record<DraftArtifactType, string> = {
  ikr: 'ИКР',
  research_plan: 'План исследования',
  research_analysis: 'Анализ исследований',
  smarter: 'SMARTER',
  canvas: 'Lean Canvas',
  story_map: 'User Story Map',
  backlog: 'Бэклог',
  sprint: 'Спринт',
  team_review: 'Встреча команды',
}

type TrainerProps = {
  dialog?: Dialog
  draft: string
  materials: MaterialOut[]
  materialIds: string[]
  draftErrors: Record<string, string>
  draftOperations: ReadonlyMap<string, DraftOperation>
  busy: boolean
  statusNotice?: string
  mode: TrainerMode
  onDraft: (value: string) => void
  onMaterialIds: (ids: string[]) => void
  onSend: (text: string, topic?: PromptId) => void
  onApplyDraft: (dialogId: string, draft: DraftOut, rationale?: string) => Promise<void>
  onDismissDraft: (dialogId: string, draft: DraftOut) => Promise<void>
}

const PATCH_FIELD_LABELS: Record<string, string> = {
  level_1_self_service: 'Уровень 1 (система сама решает задачу)',
  level_2_no_system: 'Уровень 2 (результат без системы)',
  level_3_no_need: 'Уровень 3 (функция не нужна)',
  funnel_levels: 'Уровни воронки ИКР',
  goals: 'Цели исследования',
  research_questions: 'Исследовательские вопросы',
  hypotheses: 'Гипотезы',
  target_audience: 'Целевая аудитория',
  methods: 'Методы исследования',
  action_plan: 'План действий',
  expected_results: 'Ожидаемые результаты',
  summary: 'Итог',
  findings: 'Ключевые выводы',
  hypothesis_verdicts: 'Вердикты по гипотезам',
  next_actions: 'Следующие шаги',
  specific: 'S — Конкретность',
  measurable: 'M — Измеримость',
  achievable: 'A — Достижимость',
  relevant: 'R — Значимость',
  time_bound: 'T — Сроки',
  evaluate: 'E — Оценка',
  reevaluate: 'R — Пересмотр',
  problem: 'Проблемы',
  solution: 'Решения',
  key_metrics: 'Ключевые метрики',
  uvp: 'Уникальная ценность',
  unfair_advantage: 'Скрытое преимущество',
  channels: 'Каналы',
  customer_segments: 'Сегменты клиентов',
  cost_structure: 'Структура затрат',
  revenue_streams: 'Источники доходов',
  roles: 'Роли и задачи карты',
}

function renderPatchSummary(draft: DraftOut) {
  const patch = draft.patch as Record<string, unknown>

  if (draft.target_kind === 'backlog' && Array.isArray(patch.items)) {
    const validItems = (patch.items as unknown[]).filter(
      (item): item is BacklogDraftPatch['items'][number] =>
        Boolean(item) && typeof item === 'object' && typeof (item as { title?: unknown }).title === 'string',
    )
    return (
      <div className="trainer-proposal-preview">
        <div>Элементов к добавлению/обновлению: {validItems.length}</div>
        <ul>
          {validItems.slice(0, 5).map((item, idx) => (
            <li key={idx}>
              <strong>{item.title}</strong> (
              {BACKLOG_TYPE_LABELS[item.item_type ?? 'story']},{' '}
              {item.executor === 'agent' ? 'ИИ-агент' : 'Человек'})
            </li>
          ))}
        </ul>
      </div>
    )
  }

  if (draft.target_kind === 'sprint' && typeof patch.sprint_title === 'string') {
    const sprintPatch = patch as unknown as SprintDraftPatch
    const members = Array.isArray(sprintPatch.team_availability?.members) ? sprintPatch.team_availability.members : []
    const rawHours = members.reduce((sum, entry) => sum + (typeof entry.hours === 'number' ? entry.hours : 0), 0)
    const reserve = typeof sprintPatch.team_availability?.reserve_hours === 'number' ? sprintPatch.team_availability.reserve_hours : 0
    const availableHours = Math.max(0, Number((rawHours - reserve).toFixed(2)))
    const displayCapacity = sprintPatch.capacity_limit ?? availableHours
    const planSteps = Array.isArray(sprintPatch.implementation_plan) ? sprintPatch.implementation_plan.length : 0
    return (
      <div className="trainer-proposal-preview">
        <div>
          <strong>{sprintPatch.sprint_title}</strong> — {sprintPatch.goal || 'без цели'}
        </div>
        <div>
          Ёмкость: {displayCapacity} {sprintPatch.capacity_unit === 'sp' ? 'SP' : 'ч'} · Шагов плана: {planSteps}
        </div>
      </div>
    )
  }

  if (draft.target_kind === 'team_review' && typeof patch.kind === 'string') {
    const reviewPatch = patch as unknown as TeamReviewDraftPatch
    return (
      <div className="trainer-proposal-preview">
        <div>
          Формат: <strong>{reviewPatch.kind.toUpperCase()}</strong>
          {reviewPatch.review_date ? ` · ${reviewPatch.review_date}` : ''}
        </div>
        {reviewPatch.summary && <div>{reviewPatch.summary}</div>}
      </div>
    )
  }

  const lines = Object.entries(patch)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => {
      const label = PATCH_FIELD_LABELS[key] ?? key
      if (typeof value === 'string') return `${label}: ${value}`
      if (Array.isArray(value)) return `${label}: ${value.length} эл.`
      return `${label}: обновлено`
    })

  if (!lines.length) return null
  return (
    <div className="trainer-proposal-preview">
      <ul>
        {lines.slice(0, 5).map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    </div>
  )
}

function buildCopyPayload(draft: DraftOut): string {
  const header = `${draft.target_label ?? ARTIFACT_TYPE_LABELS[draft.artifact_type]}\n${draft.summary}`
  const patchLines = Object.entries(draft.patch)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join('\n')
  return `${header}\n\n${patchLines}`
}

const PROPOSAL_STATUS_LABELS: ReadonlyMap<string, string> = new Map([
  ['applied', 'Применено'],
  ['applying', 'Применяется…'],
  ['dismissed', 'Отклонено'],
  ['dismissing', 'Отклоняется…'],
])

function ProposalCard({
  dialogId,
  draft,
  operation,
  appliedRationale,
  error,
  onApply,
  onDismiss,
}: {
  dialogId: string
  draft: DraftOut
  operation?: DraftOperation
  appliedRationale?: string | null
  error?: string
  onApply: (dialogId: string, draft: DraftOut, rationale?: string) => Promise<void>
  onDismiss: (dialogId: string, draft: DraftOut) => Promise<void>
}) {
  const [rationaleOpen, setRationaleOpen] = useState(false)
  const [rationale, setRationale] = useState('')
  const [copyStatus, setCopyStatus] = useState('')

  const status = operation ?? draft.status
  const statusLabel = PROPOSAL_STATUS_LABELS.get(status)

  async function copy() {
    try {
      await navigator.clipboard.writeText(buildCopyPayload(draft))
      setCopyStatus('Скопировано')
    } catch {
      setCopyStatus('Не удалось скопировать')
    }
  }

  const targetLabel = TARGET_KIND_LABELS[draft.target_kind]
  const resolvedLabel = draft.target_label ?? ARTIFACT_TYPE_LABELS[draft.artifact_type]
  const showDetailLabel = resolvedLabel && resolvedLabel !== targetLabel

  return (
    <div className="trainer-proposal">
      <div className="trainer-proposal-header">
        <div className="trainer-proposal-tags">
          <span className="trainer-proposal-target">{targetLabel}</span>
          {showDetailLabel && <span className="trainer-proposal-label">{resolvedLabel}</span>}
        </div>
        {statusLabel && (
          <span className={`trainer-proposal-state trainer-proposal-state--${status}`}>
            {statusLabel}
          </span>
        )}
      </div>

      <p className="trainer-proposal-summary">{draft.summary}</p>
      {renderPatchSummary(draft)}

      {status === 'applied' && appliedRationale && (
        <p className="trainer-rationale-note">Комментарий: {appliedRationale}</p>
      )}

      {status === 'pending' && rationaleOpen && (
        <label className="trainer-rationale-field">
          Причина / комментарий к решению (необязательно)
          <input
            maxLength={2000}
            placeholder="Например: учли ограничения по срокам до 14.12"
            value={rationale}
            onChange={event => setRationale(event.target.value)}
          />
        </label>
      )}

      <div className="trainer-proposal-actions">
        {(status === 'pending' || status === 'applying' || status === 'dismissing') && (
          <>
            <PrimaryButton
              type="button"
              disabled={status !== 'pending'}
              onClick={() => { void onApply(dialogId, draft, rationale.trim() || undefined) }}
            >
              <Icon name="proposal-apply" />
              {status === 'applying' ? 'Применяется…' : 'Применить'}
            </PrimaryButton>
            <button
              type="button"
              className="trainer-dismiss"
              disabled={status !== 'pending'}
              onClick={() => { void onDismiss(dialogId, draft) }}
            >
              {status === 'dismissing' ? 'Отклоняется…' : 'Отклонить'}
            </button>
            <button
              type="button"
              className="trainer-copy"
              disabled={status !== 'pending'}
              onClick={() => setRationaleOpen(open => !open)}
            >
              {rationaleOpen ? 'Скрыть комментарий' : '+ Причина'}
            </button>
          </>
        )}

        <button type="button" className="trainer-copy" onClick={copy}>
          <Icon name="proposal-copy" />
          Копировать
        </button>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      {copyStatus && (
        <p className="trainer-copy-status" role="status">
          {copyStatus}
        </p>
      )}
    </div>
  )
}

export function Trainer({
  dialog,
  draft,
  materials,
  materialIds,
  draftErrors,
  draftOperations,
  busy,
  statusNotice,
  mode,
  onDraft,
  onMaterialIds,
  onSend,
  onApplyDraft,
  onDismissDraft,
}: TrainerProps) {
  const stage = stagePrompt(mode)
  const valid = draft.trim().length > 0 && draft.trim().length <= 4000
  const availableMaterials = materials.filter(item => !materialIds.includes(item.code))
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [dialog, busy])

  return (
    <div className={mode !== 'general' ? 'trainer trainer--context' : 'trainer'}>
      {dialog?.messages.length ? (
        <div className="trainer-messages" role="log" aria-label="Диалог с ИИ-тренером">
          {dialog.messages.map((message, index) => (
            <div className={`trainer-message trainer-message--${message.role}`} key={`${dialog.id}-${message.id}-${index}`}>
              {message.role === 'trainer' && (
                <span className="trainer-avatar" aria-hidden="true">
                  <Icon name="trainer" />
                </span>
              )}
              <div className="trainer-message-body">
                {message.role === 'user' && message.author_name && (
                  <span className="trainer-author">{message.author_name}</span>
                )}
                {message.role === 'trainer' && message.mode && message.mode !== 'general' && (
                  <span className="trainer-mode-pill">{TRAINER_MODE_LABELS[message.mode]}</span>
                )}

                {message.role === 'trainer' && Boolean(message.agent_steps?.length) && (
                  <details className="trainer-steps">
                    <summary>Шаги агента ({message.agent_steps?.length})</summary>
                    <ul className="trainer-steps-list">
                      {message.agent_steps?.map(step => (
                        <li key={`${step.seq}-${step.type}`} className="trainer-step-item">
                          <span>{step.label_ru ?? step.tool_name ?? step.type}</span>
                          {step.tool_name && <code className="trainer-step-tool">{step.tool_name}</code>}
                          {step.source_codes?.map(code => (
                            <span key={code} className="trainer-source-pill">
                              {code}
                            </span>
                          ))}
                          {step.status && <span className="trainer-step-status">{step.status}</span>}
                          {typeof step.duration_ms === 'number' && (
                            <span className="trainer-step-duration">{step.duration_ms} мс</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                <p className="trainer-message-text">{message.text}</p>
                {message.material_ids?.length ? <small>{message.material_ids.join(', ')}</small> : message.attachment && <small>{message.attachment}</small>}
                {message.role === 'user' && message.run_status === 'failed' && (
                  <small className="field-error" role="status">
                    ИИ-тренер не смог завершить ответ на это сообщение. Попробуйте отправить снова.
                  </small>
                )}

                {message.role === 'trainer' &&
                  (Boolean(message.cited_source_ids?.length) ||
                    Boolean(message.evidence_quotes?.length)) && (
                    <div className="trainer-citations">
                      {Boolean(message.cited_source_ids?.length) && (
                        <div className="trainer-citation-pills">
                          <span>Источники:</span>
                          {message.cited_source_ids?.map(code => (
                            <span key={code} className="trainer-source-pill">
                              {code}
                            </span>
                          ))}
                        </div>
                      )}
                      {Boolean(message.evidence_quotes?.length) && (
                        <ul className="trainer-quotes-list">
                          {message.evidence_quotes?.map((quote, idx) => (
                            <li key={idx} className="trainer-quote-item">
                              <strong>[{quote.source_id}]</strong> «{quote.quote}»
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                {message.role === 'trainer' && message.draft && (
                  <ProposalCard
                    dialogId={dialog.id}
                    draft={message.draft}
                    operation={draftOperations.get(message.draft.id)}
                    error={draftErrors[message.draft.id]}
                    appliedRationale={message.applied_rationale}
                    onApply={onApplyDraft}
                    onDismiss={onDismissDraft}
                  />
                )}

                {message.role === 'trainer' && Boolean(message.questions?.length) && (
                  <div className="trainer-questions">
                    <strong>Вопросы тренера</strong>
                    <ol>
                      {message.questions?.map((question, qIndex) => (
                        <li key={qIndex}>{question}</li>
                      ))}
                    </ol>
                  </div>
                )}

                {message.role === 'trainer' && Boolean(message.quick_replies?.length) && (
                  <div className="trainer-context-prompts">
                    {message.quick_replies?.map(replyText => (
                      <button
                        type="button"
                        key={replyText}
                        disabled={busy}
                        onClick={() => onSend(replyText)}
                      >
                        {replyText}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && (
            <p className="trainer-thinking" role="status" aria-live="polite">
              {statusNotice || 'ИИ-тренер готовит ответ…'}
            </p>
          )}
          <div ref={end} />
        </div>
      ) : stage ? (
        <div className="trainer-messages">
          <div className="trainer-message trainer-message--trainer">
            <span className="trainer-avatar" aria-hidden="true">
              <Icon name="trainer" />
            </span>
            <div className="trainer-message-body">
              <span className="trainer-mode-pill">{TRAINER_MODE_LABELS[mode]}</span>
              <p className="trainer-message-text">{stage.greeting}</p>
              <div className="trainer-context-prompts">
                {stage.prompts.map(prompt => (
                  <button type="button" key={prompt} disabled={busy} onClick={() => onSend(prompt)}>
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="trainer-center">
          <div className="trainer-start">
            <h1>Начнём работу над проектом</h1>
            <p>Я помогу пройти путь от идеи до планирования разработки.</p>
            <p className="trainer-question">С чего хотите начать?</p>
            <div className="trainer-prompts">
              {starterPrompts.map((prompt, index) => (
                <button
                  type="button"
                  key={prompt.id}
                  onClick={() => onSend(prompt.title, prompt.id)}
                  disabled={busy}
                >
                  <span className="trainer-prompt-icon">
                    <Icon name={promptIcons[index]} />
                  </span>
                  <span>
                    <strong>{prompt.title}</strong>
                    <small>{prompt.description}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <form
        className="trainer-form"
        onSubmit={event => {
          event.preventDefault()
          if (!busy && valid) onSend(draft)
        }}
      >
        {materialIds.length > 0 && (
          <div className="trainer-attachments">
            {materialIds.map(code => (
              <div className="trainer-attachment" key={code}>
                <span>{code} · {materials.find(item => item.code === code)?.title ?? 'Источник не найден'}</span>
                <IconButton icon="close" label={'Открепить ' + code}
                  onClick={() => onMaterialIds(materialIds.filter(id => id !== code))} />
              </div>
            ))}
          </div>
        )}
        {materialIds.length === 20 && <small className="trainer-character-count">Можно прикрепить до 20 материалов.</small>}
        <div className="trainer-composer">
          {availableMaterials.length > 0 && materialIds.length < 20 && (
            <select className="trainer-material-select" aria-label="Прикрепить материал проекта" value=""
              onChange={event => {
                if (event.target.value) onMaterialIds([...materialIds, event.target.value])
              }}>
              <option value="">Материалы</option>
              {availableMaterials.map(item => <option key={item.id} value={item.code}>{item.code} · {item.title}</option>)}
            </select>
          )}
          <textarea
            className="trainer-input"
            aria-label="Сообщение"
            aria-describedby={draft.length >= 3600 ? 'trainer-character-count' : undefined}
            rows={2}
            maxLength={4000}
            placeholder="Задайте вопрос или попросите помочь…"
            value={draft}
            onChange={event => onDraft(event.target.value)}
          />
          <IconButton icon="send" label="Отправить сообщение" type="submit" disabled={busy || !valid} />
        </div>
        {draft.length >= 3600 && <small id="trainer-character-count" className="trainer-character-count">{draft.length} / 4000</small>}
      </form>
    </div>
  )
}
