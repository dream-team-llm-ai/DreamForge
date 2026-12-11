import { useEffect, useRef, useState } from 'react'
import {
  TRAINER_MODE_LABELS,
  stagePrompt,
  starterPrompts,
  type Dialog,
} from '../api/mockTrainer'
import type {
  BacklogDraftPatch,
  DraftArtifactType,
  DraftOut,
  DraftTargetKind,
  SprintDraftPatch,
  TeamReviewDraftPatch,
  TrainerMode,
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
  attachment: string
  busy: boolean
  mode: TrainerMode
  onDraft: (value: string) => void
  onAttachment: (name: string) => void
  onSend: (text: string, topic?: PromptId) => void
  onApplyDraft: (dialogId: string, draft: DraftOut, rationale?: string) => void
  onDismissDraft: (dialogId: string, draftId: string) => void
}

function renderPatchSummary(draft: DraftOut) {
  const patch = draft.patch as Record<string, unknown>

  if (draft.target_kind === 'backlog' && Array.isArray(patch.items)) {
    const backlogPatch = patch as unknown as BacklogDraftPatch
    return (
      <div className="trainer-proposal-preview">
        <div>Элементов к добавлению/обновлению: {backlogPatch.items.length}</div>
        <ul>
          {backlogPatch.items.slice(0, 5).map((item, idx) => (
            <li key={idx}>
              <strong>{item.title}</strong> ({item.item_type ?? 'task'},{' '}
              {item.executor === 'agent' ? 'ИИ-агент' : 'Человек'})
            </li>
          ))}
        </ul>
      </div>
    )
  }

  if (draft.target_kind === 'sprint' && typeof patch.sprint_title === 'string') {
    const sprintPatch = patch as unknown as SprintDraftPatch
    return (
      <div className="trainer-proposal-preview">
        <div>
          <strong>{sprintPatch.sprint_title}</strong> — {sprintPatch.goal || 'без цели'}
        </div>
        <div>
          Ёмкость: {sprintPatch.capacity_limit ?? sprintPatch.team_availability.reserve_hours}{' '}
          {sprintPatch.capacity_unit === 'sp' ? 'SP' : 'ч'} · Шагов плана:{' '}
          {sprintPatch.implementation_plan.length}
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
      if (typeof value === 'string') return `${key}: ${value}`
      if (Array.isArray(value)) return `${key}: ${value.length} эл.`
      return `${key}: обновлено`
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

function ProposalCard({
  dialogId,
  draft,
  appliedRationale,
  onApply,
  onDismiss,
}: {
  dialogId: string
  draft: DraftOut
  appliedRationale?: string | null
  onApply: (dialogId: string, draft: DraftOut, rationale?: string) => void
  onDismiss: (dialogId: string, draftId: string) => void
}) {
  const [rationaleOpen, setRationaleOpen] = useState(false)
  const [rationale, setRationale] = useState('')
  const [copyStatus, setCopyStatus] = useState('')

  const status = draft.status === 'applied' || draft.status === 'dismissed' ? draft.status : 'pending'

  async function copy() {
    try {
      await navigator.clipboard.writeText(buildCopyPayload(draft))
      setCopyStatus('Скопировано')
    } catch {
      setCopyStatus('Не удалось скопировать')
    }
  }

  return (
    <div className="trainer-proposal">
      <div className="trainer-proposal-header">
        <div className="trainer-proposal-tags">
          <span className="trainer-proposal-target">{TARGET_KIND_LABELS[draft.target_kind]}</span>
          <span className="trainer-proposal-label">
            {draft.target_label ?? ARTIFACT_TYPE_LABELS[draft.artifact_type]}
          </span>
        </div>
        {status !== 'pending' && (
          <span className={`trainer-proposal-state trainer-proposal-state--${status}`}>
            {status === 'applied' ? 'Применено' : 'Отклонено'}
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
        <PrimaryButton
          type="button"
          disabled={status !== 'pending'}
          onClick={() => onApply(dialogId, draft, rationale.trim() || undefined)}
        >
          <Icon name="proposal-apply" />
          {status === 'applied' ? 'Применено' : 'Применить'}
        </PrimaryButton>

        {status === 'pending' && (
          <>
            <button
              type="button"
              className="trainer-dismiss"
              onClick={() => onDismiss(dialogId, draft.id)}
            >
              Отклонить
            </button>
            <button
              type="button"
              className="trainer-copy"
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
  attachment,
  busy,
  mode,
  onDraft,
  onAttachment,
  onSend,
  onApplyDraft,
  onDismissDraft,
}: TrainerProps) {
  const stage = stagePrompt(mode)
  const file = useRef<HTMLInputElement>(null)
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
                {message.attachment && <small>{message.attachment}</small>}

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
          {busy && <p className="trainer-thinking" role="status" aria-live="polite">ИИ-тренер готовит ответ…</p>}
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
          onSend(draft)
        }}
      >
        {attachment && (
          <div className="trainer-attachment">
            <span>{attachment}</span>
            <IconButton icon="close" label="Удалить вложение" onClick={() => onAttachment('')} />
          </div>
        )}
        <div className="trainer-composer">
          <input
            type="file"
            ref={file}
            hidden
            onChange={event => {
              onAttachment(event.target.files?.[0]?.name ?? '')
              event.target.value = ''
            }}
          />
          <IconButton icon="attach" label="Прикрепить файл" onClick={() => file.current?.click()} />
          <input
            className="trainer-input"
            aria-label="Сообщение"
            placeholder="Задай вопрос или попроси помочь…"
            value={draft}
            onChange={event => onDraft(event.target.value)}
          />
          <IconButton
            icon="send"
            label="Отправить сообщение"
            type="submit"
            disabled={busy || (!draft.trim() && !attachment)}
          />
        </div>
      </form>
    </div>
  )
}
