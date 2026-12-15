import type { StageId } from '../workspace/panels'
import { ApiError, apiRequest } from './client'
import type {
  AgentStepOut,
  DialogDetailOut,
  DialogModule,
  DialogOut,
  DraftApplyResponse,
  DraftDismissResponse,
  DraftOut,
  EvidenceQuote,
  FirstMessageRequest,
  RunStatus,
  SendMessageRequest,
  SendMessageResponse,
  TrainerMode,
  TrainerStyle,
} from './types'

export type DraftOperation = 'applying' | 'dismissing'

export type Message = {
  id: string
  role: 'user' | 'trainer'
  author_name?: string | null
  mode?: TrainerMode
  text: string
  attachment?: string
  material_ids?: string[]
  questions?: string[]
  quick_replies?: string[]
  cited_source_ids?: string[]
  evidence_quotes?: EvidenceQuote[]
  agent_steps?: AgentStepOut[]
  draft?: DraftOut | null
  applied_rationale?: string | null
  run_status?: RunStatus | null
  client_message_id?: string
}

export type Dialog = {
  id: string
  title: string
  scope?: StageId
  module_type?: DialogModule | null
  messages: Message[]
  last_activity_at?: string
  created_at?: string
  updated_at?: string
}

export const TRAINER_MODE_LABELS: Record<TrainerMode, string> = {
  general: 'Общий чат',
  ikr: 'ИКР',
  research_plan: 'План исследования',
  research_analysis: 'Анализ исследований',
  smarter: 'SMARTER',
  canvas: 'Lean Canvas',
  story_map: 'User Story Map',
  backlog: 'Бэклог',
  sprint: 'Спринты',
  team_review: 'Встречи команды',
}

export const starterPrompts = [
  { id: 'idea', title: 'Сформулировать ИКР', description: 'Определить ценность продукта' },
  { id: 'route', title: 'Посмотреть маршрут', description: 'Познакомиться с этапами работы' },
  { id: 'search', title: 'Разобрать идею проекта', description: 'Уточнить проблему и аудиторию' },
  { id: 'method', title: 'Как устроена разработка', description: 'Познакомиться с методиками' },
] as const

export const modeGreetings: Partial<Record<TrainerMode, { greeting: string; prompts: string[] }>> = {
  ikr: {
    greeting:
      'Давайте сформулируем ИКР вашего проекта. Начнём с первого уровня: какую функцию система должна выполнять самостоятельно?',
    prompts: ['Помогите составить ИКР', 'Покажите пример ИКР'],
  },
  research_plan: {
    greeting:
      'Опишите, что хотите проверить в исследовании. Я помогу уточнить гипотезу, способ проверки и критерий.',
    prompts: ['Уточните гипотезу', 'Помогите выбрать участников'],
  },
  research_analysis: {
    greeting:
      'Готов помочь синтезировать проведённые материалы, проверить вердикты по гипотезам и наметить следующие шаги.',
    prompts: ['Соберите выводы по материалам', 'Проверьте вердикты гипотез'],
  },
  smarter: {
    greeting: 'Какой критерий SMARTER сформулируем? Откройте его в редакторе и задайте вопрос.',
    prompts: ['Уточните измеримость (M)', 'Предложите финальную формулировку'],
  },
  canvas: {
    greeting: 'Начнём с Lean Canvas. Опишите сегмент пользователей, его главную проблему и ценность.',
    prompts: ['Помогите начать Lean Canvas', 'Уточните ценностное предложение'],
  },
  story_map: {
    greeting:
      'Построим карту пользовательских историй. Выберите роль, цель и минимальный сценарий для первой версии.',
    prompts: ['Помогите составить карту', 'Предложите базовый пользовательский сценарий'],
  },
  backlog: {
    greeting:
      'Соберём бэклог с исполнителями (человек / ИИ-агент) и критериями приёмки. Какие задачи нужны для проверки главной гипотезы?',
    prompts: ['Предложите задачи для бэклога', 'Помогите расставить приоритеты'],
  },
  sprint: {
    greeting:
      'Давайте спланируем спринт с учётом доступности команды, резерва и лимита ёмкости. Какая главная цель спринта?',
    prompts: ['Помогите спланировать спринт', 'Сформируйте черновик спринта'],
  },
  team_review: {
    greeting:
      'Помогу подвести итоги Daily, Demo или Retro и зафиксировать конкретные улучшения с ответственными и сроками.',
    prompts: ['Подготовьте черновик ретроспективы', 'Сформулируйте итоги демо'],
  },
}

/** Возвращает приветствие и подсказки тренера для выбранного режима или этапа. */
export function stagePrompt(modeOrScope?: TrainerMode | StageId) {
  if (!modeOrScope) return undefined
  const mode =
    modeOrScope === 'research'
      ? 'research_plan'
      : modeOrScope === 'stories'
        ? 'story_map'
        : modeOrScope === 'sprints'
          ? 'sprint'
          : modeOrScope
  return modeGreetings[mode]
}

const MODULE_TO_STAGE: Partial<Record<DialogModule, StageId>> = {
  ikr: 'ikr',
  research_plan: 'research',
  research_analysis: 'research',
  smarter: 'smarter',
  canvas: 'canvas',
  story_map: 'stories',
  backlog: 'backlog',
  sprint: 'sprints',
  team_review: 'sprints',
}

/** Преобразует детальный ответ диалога сервера в плоскую модель сообщений для UI. */
export function dialogDetailToView(detail: DialogDetailOut): Dialog {
  const messages: Message[] = []
  for (const turn of detail.turns ?? []) {
    messages.push({
      id: turn.user_message.id,
      role: 'user',
      author_name: turn.user_message.author_name,
      mode: turn.user_message.mode,
      text: turn.user_message.content,
      material_ids: turn.user_message.material_ids ?? [],
      run_status: turn.run_status,
      client_message_id: turn.user_message.client_message_id,
    })
    if (turn.assistant_message) {
      messages.push({
        id: turn.assistant_message.id,
        role: 'trainer',
        mode: turn.user_message.mode,
        text: turn.assistant_message.reply,
        questions: turn.assistant_message.questions ?? [],
        quick_replies: turn.assistant_message.quick_replies ?? [],
        cited_source_ids: turn.assistant_message.cited_source_ids ?? [],
        evidence_quotes: turn.assistant_message.evidence_quotes ?? [],
        agent_steps: turn.assistant_message.agent_steps ?? [],
        draft: turn.assistant_message.draft,
        applied_rationale: turn.assistant_message.draft?.applied_rationale,
        run_status: turn.run_status,
      })
    }
  }
  return {
    id: detail.id,
    title: detail.title,
    scope: detail.module_type ? MODULE_TO_STAGE[detail.module_type] : undefined,
    module_type: detail.module_type,
    messages,
  }
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new DOMException('Операция отменена', 'AbortError'),
    )
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Операция отменена', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(0, ms))
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface PollDialogOptions {
  intervalMs?: number
  timeoutMs?: number
  signal?: AbortSignal
  requireExactMatch?: boolean
}

/** Опрашивает GET /dialogs/{id} до конечного статуса хода ИИ-тренера. */
export async function pollDialogUntilSettled(
  projectId: string,
  dialogId: string,
  clientMessageId: string,
  options?: PollDialogOptions,
): Promise<DialogDetailOut> {
  const intervalMs = options?.intervalMs ?? 2_000
  const timeoutMs = options?.timeoutMs ?? 90_000
  const deadline = Date.now() + timeoutMs
  const requireExactMatch = options?.requireExactMatch ?? false

  while (true) {
    const detail = await trainerApi.getDialog(projectId, dialogId, options?.signal)
    const turns = detail.turns ?? []
    const exactTurn = turns.find(turn => turn.user_message.client_message_id === clientMessageId)
    const matchingTurn = requireExactMatch ? exactTurn : exactTurn ?? turns.at(-1)

    if (matchingTurn?.run_status === 'succeeded' || matchingTurn?.run_status === 'failed') {
      return detail
    }
    if (Date.now() >= deadline) {
      throw new ApiError(0, 'LLM_TIMEOUT', 'Превышено время ожидания ответа ИИ-тренера.')
    }
    await abortableSleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())), options?.signal)
  }
}

function toSendMessagePayload(payload: SendMessageRequest | FirstMessageRequest): SendMessageRequest {
  return {
    client_message_id: payload.client_message_id,
    content: payload.content,
    mode: payload.mode,
    style: (payload.style ?? 'coach') as TrainerStyle,
    active_field: payload.active_field ?? null,
    target_id: payload.target_id ?? null,
    material_ids: payload.material_ids ?? null,
  }
}

export interface SendTurnWithRecoveryParams {
  projectId: string
  dialogId: string
  isFirst: boolean
  payload: SendMessageRequest | FirstMessageRequest
  signal?: AbortSignal
  onStatus?: (message: string) => void
  onAccepted?: () => void
  pollIntervalMs?: number
  pollTimeoutMs?: number
  retryDelayMsOverride?: number
}

/** Отправляет ход в ИИ-тренер с повтором при 429 и polling-восстановлением при 409. */
export async function sendTurnWithRecovery(
  params: SendTurnWithRecoveryParams,
): Promise<DialogDetailOut> {
  const {
    projectId,
    dialogId,
    isFirst,
    payload,
    signal,
    onStatus,
    onAccepted,
    pollIntervalMs,
    pollTimeoutMs,
    retryDelayMsOverride,
  } = params

  const maxRetries = 3
  let activeIsFirst = isFirst
  for (let attempt = 0; ; attempt += 1) {
    try {
      if (activeIsFirst) {
        await trainerApi.sendFirstMessage(projectId, payload as FirstMessageRequest, signal)
      } else {
        await trainerApi.sendMessage(projectId, dialogId, toSendMessagePayload(payload), signal)
      }
      break
    } catch (error) {
      if (!(error instanceof ApiError)) throw error

      const isRateLimit = error.status === 429 && (error.code === 'LLM_BUSY' || error.code === 'RATE_LIMITED')
      if (isRateLimit && attempt < maxRetries) {
        const waitSeconds = error.retryAfterSeconds ?? 3
        onStatus?.(`Модель занята, повторная отправка через ${waitSeconds} с…`)
        const delayMs = retryDelayMsOverride ?? waitSeconds * 1000
        await abortableSleep(delayMs, signal)
        continue
      }

      if (error.status === 409 && error.code === 'GENERATION_IN_PROGRESS') {
        onStatus?.('ИИ-тренер завершает ответ…')
        return pollDialogUntilSettled(projectId, dialogId, payload.client_message_id, {
          intervalMs: pollIntervalMs,
          timeoutMs: pollTimeoutMs,
          signal,
          requireExactMatch: true,
        })
      }

      if (activeIsFirst && error.status === 409 && error.code === 'DIALOG_ALREADY_EXISTS') {
        const existing = await trainerApi.getDialog(projectId, dialogId, signal)
        const turns = existing.turns ?? []
        const existingTurn = turns.find(
          turn => turn.user_message.client_message_id === payload.client_message_id,
        )
        if (existingTurn && existingTurn.run_status !== 'failed') {
          onAccepted?.()
          if (existingTurn.run_status !== 'running') return existing
          onStatus?.('ИИ-тренер завершает ответ…')
          return pollDialogUntilSettled(projectId, dialogId, payload.client_message_id, {
            intervalMs: pollIntervalMs,
            timeoutMs: pollTimeoutMs,
            signal,
            requireExactMatch: true,
          })
        }

        const lastTurn = turns.at(-1)
        if (lastTurn?.run_status === 'running') {
          onStatus?.('ИИ-тренер завершает предыдущий ответ…')
          await pollDialogUntilSettled(projectId, dialogId, lastTurn.user_message.client_message_id, {
            intervalMs: pollIntervalMs,
            timeoutMs: pollTimeoutMs,
            signal,
          })
        }
        if (attempt < maxRetries) {
          activeIsFirst = false
          continue
        }
      }

      throw error
    }
  }
  onAccepted?.()
  return trainerApi.getDialog(projectId, dialogId, signal)
}

/** HTTP-клиент диалогов с ИИ-тренером и применения/отклонения черновиков. */
export const trainerApi = {
  /** Загружает список диалогов проекта. */
  listDialogs(projectId: string, signal?: AbortSignal): Promise<DialogOut[]> {
    return apiRequest<DialogOut[]>(`/projects/${projectId}/dialogs`, { signal })
  },

  /** Загружает историю ходов конкретного диалога. */
  getDialog(projectId: string, dialogId: string, signal?: AbortSignal): Promise<DialogDetailOut> {
    return apiRequest<DialogDetailOut>(`/projects/${projectId}/dialogs/${dialogId}`, { signal })
  },

  /** Лениво создаёт диалог и отправляет первое сообщение. */
  sendFirstMessage(
    projectId: string,
    payload: FirstMessageRequest,
    signal?: AbortSignal,
  ): Promise<SendMessageResponse> {
    return apiRequest<SendMessageResponse>(`/projects/${projectId}/dialogs/first-message`, {
      method: 'POST',
      body: payload,
      signal,
    })
  },

  /** Отправляет очередное сообщение в существующий диалог. */
  sendMessage(
    projectId: string,
    dialogId: string,
    payload: SendMessageRequest,
    signal?: AbortSignal,
  ): Promise<SendMessageResponse> {
    return apiRequest<SendMessageResponse>(`/projects/${projectId}/dialogs/${dialogId}/messages`, {
      method: 'POST',
      body: payload,
      signal,
    })
  },

  /** Применяет предложенный ИИ-черновик (при пустом rationale тело не отправляется). */
  applyDraft(projectId: string, draftId: string, rationale?: string): Promise<DraftApplyResponse> {
    const trimmed = rationale?.trim()
    return apiRequest<DraftApplyResponse>(`/projects/${projectId}/drafts/${draftId}/apply`, {
      method: 'POST',
      body: trimmed ? { rationale: trimmed } : undefined,
    })
  },

  /** Отклоняет предложенный ИИ-черновик. */
  dismissDraft(projectId: string, draftId: string): Promise<DraftDismissResponse> {
    return apiRequest<DraftDismissResponse>(`/projects/${projectId}/drafts/${draftId}/dismiss`, {
      method: 'POST',
    })
  },

  pollDialogUntilSettled,
  sendTurnWithRecovery,
}
