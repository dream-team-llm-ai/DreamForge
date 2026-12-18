import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { ApiError, errorMessage } from '../../api/client'
import {
  dialogDetailToView,
  pollDialogUntilSettled,
  sendTurnWithRecovery,
  trainerApi,
  type Dialog,
  type DraftOperation,
  type Message,
} from '../../api/trainer'
import type {
  ArtifactModule,
  DialogDetailOut,
  DialogModule,
  DialogOut,
  DraftArtifactType,
  DraftOut,
  FirstMessageRequest,
  SendMessageRequest,
  TrainerMode,
  TrainerStyle,
} from '../../api/types'

const ARTIFACT_MODULES: ReadonlySet<string> = new Set<ArtifactModule>([
  'ikr',
  'smarter',
  'research_plan',
  'research_analysis',
  'canvas',
  'story_map',
])

function isArtifactModule(value: DraftArtifactType): value is ArtifactModule {
  return ARTIFACT_MODULES.has(value)
}
import type { StageId } from '../panels'
import { detectTrainerModeConflict, PATCH_FIELD_LABELS, type PromptId } from '../Trainer'
import { dialogModuleToScope, type DialogSelection } from '../workspaceStorage'

export interface StaleDraftInfo {
  message: string
  baseRevisions: Record<string, number>
  currentRevisions: Record<string, number>
}

const REVISION_SCOPE_LABELS: Record<string, string> = {
  artifact: 'Версия артефакта',
  backlog: 'Версия бэклога',
  backlog_version: 'Версия бэклога',
  sprint: 'Версия спринта',
  team_review: 'Версия встречи',
}

const DRAFT_SECTION_LABELS: Record<DraftArtifactType, string> = {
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

function toNumericRevisionRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      result[key] = value
    }
  }
  return result
}

/** Извлекает структурированные версии конфликта из ответа 409 DRAFT_STALE. */
export function parseStaleDraftDetails(error: ApiError): StaleDraftInfo {
  const details = error.details && typeof error.details === 'object' ? error.details : null
  const baseRevisions = toNumericRevisionRecord(details?.base_revisions)
  const currentRevisions = toNumericRevisionRecord(details?.current_revisions)
  return {
    message: error.message.trim() || 'Раздел изменился после создания черновика.',
    baseRevisions,
    currentRevisions,
  }
}

/** Форматирует человекочитаемую строку несовпадения версий для устаревшего черновика. */
export function formatStaleRevisions(info: StaleDraftInfo): string {
  const keys = Array.from(new Set([
    ...Object.keys(info.baseRevisions),
    ...Object.keys(info.currentRevisions),
  ]))
  const parts: string[] = []
  for (const key of keys) {
    const base = info.baseRevisions[key]
    const current = info.currentRevisions[key]
    const label = REVISION_SCOPE_LABELS[key] ?? 'Версия'
    if (base !== undefined && current !== undefined) {
      parts.push(`${label}: была v${base} → сейчас v${current}`)
    } else if (current !== undefined) {
      parts.push(`${label}: текущая v${current}`)
    } else if (base !== undefined) {
      parts.push(`${label}: черновик от v${base}`)
    }
  }
  return parts.length > 0 ? parts.join(', ') : 'Черновик создан для устаревшей версии раздела'
}

/** Определяет целевое поле черновика для прицельной пересборки. */
export function firstDraftPatchField(draft: DraftOut): string | null {
  if (draft.scope === 'full') return null
  if (typeof draft.target_field === 'string' && draft.target_field.trim()) {
    return draft.target_field.trim()
  }
  if (draft.target_kind !== 'artifact') return null
  for (const [key, value] of Object.entries(draft.patch ?? {})) {
    if (value !== undefined && value !== null) return key
  }
  return null
}

/** Формирует короткий целевой запрос в тот же диалог для пересборки устаревшего черновика. */
export function buildRebuildDraftPrompt(draft: DraftOut, fieldLabel?: string | null): string {
  const sectionLabel = DRAFT_SECTION_LABELS[draft.artifact_type]
  const cleanField = fieldLabel?.trim()
  const fieldPart = cleanField && cleanField !== sectionLabel ? ` (поле «${cleanField}»)` : ''
  return `Пересобери черновик для раздела «${sectionLabel}»${fieldPart} с учётом последней сохранённой версии.`
}

/** Временно переопределяет стиль тренера при пересборке черновика из режима «Консультант». */
export function resolveRebuildStyleOverride(
  draftItem: Pick<DraftOut, 'artifact_type' | 'scope'>,
  trainerStyle: TrainerStyle,
): { style?: TrainerStyle; statusNotice?: string } {
  if (trainerStyle !== 'consultant') return {}
  return {
    style: draftItem.artifact_type === 'canvas' && draftItem.scope === 'full' ? 'autonomous' : 'coach',
    statusNotice: 'Для пересборки черновика временно используется режим с черновиками (ваш режим «Консультант» сохранён)…',
  }
}

export interface SendOverride {
  mode?: TrainerMode
  activeField?: string | null
  targetId?: string | null
  style?: TrainerStyle
  statusNotice?: string
  preserveComposer?: boolean
  dialogId?: string
  clientMessageId?: string
}

export interface FailedSendSnapshot {
  text: string
  mode: TrainerMode
  activeField: string | null
  targetId: string | null
  style: TrainerStyle
  sourceIds: string[]
  dialogId: string
  clientMessageId: string
  topic?: PromptId
  preserveComposer?: boolean
  statusNotice?: string
}

/** Определяет, должна ли отправка не затрагивать набранный текст и выбранные источники в форме. */
export function shouldPreserveComposerOnSend(params: {
  override?: SendOverride
  quickReplySourceIds?: string[]
  topic?: PromptId
}): boolean {
  if (params.override?.preserveComposer !== undefined) return params.override.preserveComposer
  return params.override !== undefined || params.quickReplySourceIds !== undefined || params.topic !== undefined
}

/** Создаёт полный снимок параметров неудачной отправки для независимого повтора. */
export function buildFailedSendSnapshot(params: FailedSendSnapshot): FailedSendSnapshot {
  return {
    text: params.text,
    mode: params.mode,
    activeField: params.activeField,
    targetId: params.targetId,
    style: params.style,
    sourceIds: [...params.sourceIds],
    dialogId: params.dialogId,
    clientMessageId: params.clientMessageId,
    topic: params.topic,
    preserveComposer: params.preserveComposer,
    statusNotice: params.statusNotice,
  }
}

/** Преобразует снимок неудачной отправки в аргументы вызова send() без опоры на текущее состояние UI. */
export function toRetrySendArgs(snapshot: FailedSendSnapshot): {
  text: string
  topic?: PromptId
  quickReplySourceIds: string[]
  useOriginalSources: true
  override: SendOverride
} {
  return {
    text: snapshot.text,
    topic: snapshot.topic,
    quickReplySourceIds: [...snapshot.sourceIds],
    useOriginalSources: true,
    override: {
      mode: snapshot.mode,
      activeField: snapshot.activeField,
      targetId: snapshot.targetId,
      style: snapshot.style,
      dialogId: snapshot.dialogId,
      clientMessageId: snapshot.clientMessageId,
      preserveComposer: snapshot.preserveComposer,
      statusNotice: snapshot.statusNotice,
    },
  }
}

/** Сбрасывает id первого диалога только при детерминированной 4xx-ошибке (не 409/429/504/таймауте). */
export function shouldResetFailedFirstDialog(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 409 &&
    error.status !== 429
  )
}

/** Проверяет, вызвана ли ошибка отменой запроса (AbortError). */
export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

/** Удаляет диалог из кэша, чтобы при повторном открытии подтянулась актуальная история сервера. */
export function evictDialogFromCache(
  cache: Record<string, Dialog>,
  dialogId: string,
): Record<string, Dialog> {
  if (!(dialogId in cache)) return cache
  const next = { ...cache }
  delete next[dialogId]
  return next
}

/** Проверяет, доступна ли кнопка повтора отправки сообщения ИИ-тренеру. */
export function canTriggerTrainerRetry(
  pendingDialog: string | undefined,
  draft: string,
  canRetrySend: boolean,
): boolean {
  return !pendingDialog && (Boolean(draft.trim()) || canRetrySend)
}

type EnqueueFn = <T>(key: string, save: () => Promise<T>) => Promise<T>

export function trainerTurnPayload(
  dialogId: string,
  content: string,
  mode: TrainerMode,
  activeField: string | null,
  targets: { sprint: string | null; team_review: string | null },
  materialIds: string[],
  quickReplySourceIds?: string[],
  useOriginalSources = false,
  style?: TrainerStyle,
) {
  const targetId = mode === 'sprint' || mode === 'team_review' ? targets[mode] : null
  const sourceIds = useOriginalSources ? (quickReplySourceIds ?? []).slice(0, 20)
    : materialIds.length ? [...materialIds] : (quickReplySourceIds ?? []).slice(0, 20)
  const payload = style
    ? { content, mode, style, active_field: activeField, target_id: targetId, material_ids: sourceIds }
    : { content, mode, active_field: activeField, target_id: targetId, material_ids: sourceIds }
  const key = JSON.stringify(
    style
      ? [dialogId, content, mode, activeField, targetId, sourceIds, style]
      : [dialogId, content, mode, activeField, targetId, sourceIds],
  )
  return { payload, key }
}

function stageMatchesModule(stage: StageId | undefined, moduleType: DialogModule | null): boolean {
  if (!stage) return moduleType === null
  switch (stage) {
    case 'research':
      return moduleType === 'research_plan' || moduleType === 'research_analysis'
    case 'stories':
      return moduleType === 'story_map'
    case 'sprints':
      return moduleType === 'sprint' || moduleType === 'team_review'
    default:
      return moduleType === stage
  }
}

function updateDraftInDialog(
  dialog: Dialog,
  draftId: string,
  status: DraftOut['status'],
  rationale?: string | null,
): Dialog {
  let changed = false
  const messages = dialog.messages.map(msg => {
    if (msg.draft?.id !== draftId) return msg
    changed = true
    return {
      ...msg,
      draft: { ...msg.draft, status },
      ...(rationale !== undefined ? { applied_rationale: rationale } : {}),
    }
  })
  return changed ? { ...dialog, messages } : dialog
}

function mergeDialogDetail(detail: DialogDetailOut, previous?: Dialog): Dialog {
  const view = dialogDetailToView(detail)
  for (const message of previous?.messages ?? []) {
    const draft = message.draft
    if (!draft || draft.status === 'pending') continue
    const fresh = view.messages.find(row => row.draft?.id === draft.id)
    if (fresh?.draft?.status === 'pending') {
      fresh.draft = { ...fresh.draft, status: draft.status }
      fresh.applied_rationale = message.applied_rationale
    }
  }
  return view
}

function draftPanelModule(draftItem: DraftOut): string {
  if (draftItem.target_kind === 'artifact') {
    if (draftItem.artifact_type === 'research_analysis' || draftItem.artifact_type === 'research_plan') {
      return 'research'
    }
    if (draftItem.artifact_type === 'story_map') return 'stories'
    return draftItem.artifact_type
  }
  if (draftItem.target_kind === 'sprint' || draftItem.target_kind === 'team_review') return 'sprints'
  return draftItem.target_kind
}

/** Управляет диалогами с ИИ-тренером, отправкой ходов, polling при 409 и HITL apply/dismiss черновиков. */
export function useWorkspaceTrainer(params: {
  initialDraft?: string | null
  initialDraftMode?: TrainerMode | null
  projectId: string
  authorName: string
  initialDialogs: DialogOut[]
  initialActiveDialog: DialogDetailOut | null
  initialActiveDialogs: DialogSelection
  scope: StageId | undefined
  dialogScope: StageId | 'general'
  trainerMode: TrainerMode
  trainerStyle: TrainerStyle
  activeField: string | null
  targetSprintId: string | null
  targetReviewId: string | null
  enqueue: EnqueueFn
  mountedRef: RefObject<boolean>
  unmountAbortRef: RefObject<AbortController | null>
  trainerChatRef: RefObject<HTMLDivElement | null>
  closeHistoryOverlay: () => void
  flushArtifact: (module: ArtifactModule) => Promise<void>
  reloadArtifact: (module: ArtifactModule) => Promise<void>
  reloadBacklog: () => Promise<void>
  flushSprints: () => Promise<void>
  reloadSprints: (targetId?: string | null) => Promise<void>
  flushReviews: () => Promise<void>
  reloadReviews: () => Promise<void>
  onDraftApplied: () => void
}) {
  const {
    projectId,
    authorName,
    initialDialogs,
    initialActiveDialog,
    initialActiveDialogs,
    scope,
    dialogScope,
    trainerMode,
    trainerStyle,
    activeField,
    targetSprintId,
    targetReviewId,
    enqueue,
    mountedRef,
    unmountAbortRef,
    trainerChatRef,
    closeHistoryOverlay,
    flushArtifact,
    reloadArtifact,
    reloadBacklog,
    flushSprints,
    reloadSprints,
    flushReviews,
    reloadReviews,
    onDraftApplied,
  } = params

  const [dialogs, setDialogs] = useState<DialogOut[]>(initialDialogs)
  const [dialogCache, setDialogCache] = useState<Record<string, Dialog>>(() =>
    initialActiveDialog ? { [initialActiveDialog.id]: dialogDetailToView(initialActiveDialog) } : {},
  )
  const persistedDialogIdsRef = useRef(new Set(initialDialogs.map(dialog => dialog.id)))
  const pendingNewDialogIdRef = useRef(new Map<StageId | 'general', string>())
  const lastFailedDraftRef = useRef('')
  const [activeDialogs, setActiveDialogs] = useState<DialogSelection>(initialActiveDialogs)
  const [draft, setDraft] = useState(params.initialDraft ?? '')
  const [draftMode, setDraftMode] = useState(params.initialDraftMode ?? trainerMode)
  useEffect(() => {
    if (draft.trim() && draftMode !== trainerMode && detectTrainerModeConflict(draft, draftMode) === trainerMode) {
      setDraftMode(trainerMode)
    }
  }, [draft, draftMode, trainerMode])

  const changeDraft = useCallback((value: string) => {
    setDraft(value)
    setDraftMode(trainerMode)
  }, [trainerMode])
  const [materialIds, setMaterialIds] = useState<string[]>([])
  const [draftErrors, setDraftErrors] = useState<Record<string, string>>({})
  const [staleDrafts, setStaleDrafts] = useState<Record<string, StaleDraftInfo>>({})
  const staleDraftsRef = useRef<Record<string, StaleDraftInfo>>({})
  staleDraftsRef.current = staleDrafts
  const [draftOperations, setDraftOperations] = useState<ReadonlyMap<string, DraftOperation>>(new Map())
  const [applyingModules, setApplyingModules] = useState<ReadonlySet<string>>(new Set())
  const draftLocks = useRef(new Map<string, DraftOperation>())
  const moduleLocks = useRef(new Set<string>())
  const sendLock = useRef(false)
  const sendSeqRef = useRef(0)
  const sendingDialogRef = useRef<string | undefined>(undefined)
  const pendingClientMessageIdRef = useRef(new Map<string, { id: string; accepted: boolean; seq: number }>())
  const cacheGeneration = useRef(new Map<string, number>())
  const invalidateDialog = useCallback((id: string) => {
    const generation = (cacheGeneration.current.get(id) ?? 0) + 1
    cacheGeneration.current.set(id, generation)
    return generation
  }, [])
  const sendAbortRef = useRef<AbortController | null>(null)
  const [pendingDialog, setPendingDialog] = useState<string>()
  const [chatError, setChatError] = useState('')
  const [sendError, setSendError] = useState<{ mode: TrainerMode; details: string }>()
  const [lastFailedSend, setLastFailedSend] = useState<FailedSendSnapshot | null>(null)
  const lastFailedSendRef = useRef<FailedSendSnapshot | null>(null)
  const [chatStatusNotice, setChatStatusNotice] = useState('')

  useEffect(() => {
    return () => {
      sendAbortRef.current?.abort()
    }
  }, [])

  const savedSelection = activeDialogs[dialogScope]
  const trainerDialogSummary =
    savedSelection === null
      ? undefined
      : dialogs.find(dialog => dialog.id === savedSelection) ??
        dialogs.find(dialog => stageMatchesModule(scope, dialog.module_type))
  const displayedDialogId = pendingDialog ?? trainerDialogSummary?.id
  const trainerDialog = displayedDialogId ? dialogCache[displayedDialogId] : undefined

  const targetId = trainerDialogSummary?.id
  const cachedDialogs = useRef(dialogCache)
  cachedDialogs.current = dialogCache
  useEffect(() => {
    if (!targetId || cachedDialogs.current[targetId] || sendingDialogRef.current === targetId) return
    const controller = new AbortController()
    const generation = invalidateDialog(targetId)
    void trainerApi.getDialog(projectId, targetId, controller.signal).then(detail => {
      if (controller.signal.aborted || cacheGeneration.current.get(targetId) !== generation) return
      setDialogCache(current => ({ ...current, [detail.id]: dialogDetailToView(detail) }))
    }).catch(error => {
      if (controller.signal.aborted || cacheGeneration.current.get(targetId) !== generation) return
      if (error instanceof ApiError && error.status === 401) return
      setChatError(errorMessage(error, 'Не удалось загрузить историю диалога.'))
    })
    return () => controller.abort()
  }, [invalidateDialog, projectId, targetId, pendingDialog])

  const lastUserMessage = trainerDialog?.messages.filter(message => message.role === 'user').at(-1)
  const runningMessageId = lastUserMessage?.run_status === 'running'
    ? lastUserMessage.client_message_id
    : undefined
  useEffect(() => {
    if (!displayedDialogId || !runningMessageId || pendingDialog) return
    const controller = new AbortController()
    const seq = sendSeqRef.current
    setChatStatusNotice('ИИ-тренер завершает ответ…')
    void pollDialogUntilSettled(projectId, displayedDialogId, runningMessageId, {
      signal: controller.signal,
      requireExactMatch: true,
    }).then(detail => {
      if (controller.signal.aborted || sendSeqRef.current !== seq) return
      invalidateDialog(displayedDialogId)
      setDialogCache(current => ({ ...current, [detail.id]: mergeDialogDetail(detail, current[detail.id]) }))
    }).catch(error => {
      if (controller.signal.aborted || sendSeqRef.current !== seq) return
      if (error instanceof ApiError && error.status === 401) return
      setChatError(errorMessage(error, 'Не удалось загрузить историю диалога.'))
    }).finally(() => {
      if (!controller.signal.aborted) setChatStatusNotice('')
    })
    return () => {
      controller.abort()
      if (!sendLock.current) setChatStatusNotice('')
    }
  }, [displayedDialogId, invalidateDialog, pendingDialog, projectId, runningMessageId])

  const selectDialog = useCallback(
    (id?: string) => {
      if (sendLock.current) {
        const abortedDialogId = sendingDialogRef.current
        sendSeqRef.current += 1
        sendingDialogRef.current = undefined
        sendAbortRef.current?.abort()
        sendAbortRef.current = null
        sendLock.current = false
        setPendingDialog(undefined)
        if (abortedDialogId) {
          invalidateDialog(abortedDialogId)
          setDialogCache(current => evictDialogFromCache(current, abortedDialogId))
        }
      }
      pendingNewDialogIdRef.current.delete(dialogScope)
      pendingClientMessageIdRef.current.clear()
      lastFailedDraftRef.current = ''
      lastFailedSendRef.current = null
      setLastFailedSend(null)
      setActiveDialogs(current => ({ ...current, [dialogScope]: id ?? null }))
      setDraft('')
      setMaterialIds([])
      setChatError('')
      setSendError(undefined)
      setChatStatusNotice('')
      const historyBackdrop = trainerChatRef.current
        ?.closest('.trainer-region--with-history')
        ?.querySelector('.trainer-history-backdrop')
      if (historyBackdrop && getComputedStyle(historyBackdrop).display !== 'none') {
        closeHistoryOverlay()
        requestAnimationFrame(() =>
          trainerChatRef.current?.querySelector<HTMLTextAreaElement>('.trainer-input')?.focus(),
        )
      }
    },
    [closeHistoryOverlay, dialogScope, invalidateDialog, trainerChatRef],
  )

  const send = useCallback(
    async (
      text: string,
      topic?: PromptId,
      quickReplySourceIds?: string[],
      useOriginalSources = false,
      override?: SendOverride,
    ) => {
      const content = text.trim()
      const effectiveMode = override?.mode ?? trainerMode
      const effectiveStyle = override?.style ?? trainerStyle
      const effectiveActiveField = override?.activeField !== undefined ? override.activeField : activeField
      const effectiveTargetId =
        override?.targetId !== undefined
          ? override.targetId
          : effectiveMode === 'sprint'
            ? targetSprintId
            : effectiveMode === 'team_review'
              ? targetReviewId
              : null
      const preserveComposer = shouldPreserveComposerOnSend({ override, quickReplySourceIds, topic })
      const hasTooManyMaterials = !useOriginalSources && quickReplySourceIds === undefined && materialIds.length > 20
      if (sendLock.current || content.length < 1 || content.length > 4000 || hasTooManyMaterials) return
      if (!override && !useOriginalSources && quickReplySourceIds === undefined && content === draft.trim() && draftMode !== trainerMode) return

      const effectiveDialogScope = override?.mode
        ? dialogModuleToScope(override.mode === 'general' ? null : override.mode)
        : dialogScope
      const effectiveSavedSelection = override?.mode && override.mode !== trainerMode
        ? activeDialogs[effectiveDialogScope]
        : savedSelection
      const effectiveDialogSummary = override?.mode && override.mode !== trainerMode
        ? (effectiveSavedSelection === null
            ? undefined
            : dialogs.find(dialog => dialog.id === effectiveSavedSelection) ??
              dialogs.find(dialog => dialog.module_type === (override.mode === 'general' ? null : override.mode)))
        : trainerDialogSummary

      const isFirst = override?.dialogId
        ? !persistedDialogIdsRef.current.has(override.dialogId)
        : !effectiveDialogSummary || !persistedDialogIdsRef.current.has(effectiveDialogSummary.id)
      let targetDialogId: string
      if (override?.dialogId) {
        targetDialogId = override.dialogId
      } else if (!isFirst && effectiveDialogSummary) {
        targetDialogId = effectiveDialogSummary.id
      } else {
        const existingPendingId = pendingNewDialogIdRef.current.get(effectiveDialogScope)
        if (existingPendingId) {
          targetDialogId = existingPendingId
        } else {
          targetDialogId = crypto.randomUUID()
          pendingNewDialogIdRef.current.set(effectiveDialogScope, targetDialogId)
        }
      }

      const { payload: context, key } = trainerTurnPayload(
        targetDialogId, content, effectiveMode, effectiveActiveField,
        {
          sprint: effectiveTargetId,
          team_review: effectiveTargetId,
        },
        materialIds, quickReplySourceIds, useOriginalSources, effectiveStyle,
      )
      const sentMaterialIds = context.material_ids
      const seq = ++sendSeqRef.current
      const pending = pendingClientMessageIdRef.current.get(key) ?? {
        id: override?.clientMessageId ?? crypto.randomUUID(),
        accepted: false,
        seq,
      }
      if (override?.clientMessageId && pending.id !== override.clientMessageId) {
        pending.id = override.clientMessageId
      }
      pending.seq = seq
      pendingClientMessageIdRef.current.set(key, pending)
      const clientMessageId = pending.id
      invalidateDialog(targetDialogId)

      const basePayload: SendMessageRequest = {
        client_message_id: clientMessageId,
        ...context,
      }
      const payload: SendMessageRequest | FirstMessageRequest = isFirst
        ? {
            ...basePayload,
            dialog_id: targetDialogId,
            title: content.slice(0, 80),
            module_type: effectiveMode === 'general' ? null : effectiveMode,
          }
        : basePayload

      const optimisticMessage: Message = {
        id: clientMessageId,
        role: 'user',
        author_name: authorName,
        mode: basePayload.mode,
        text: basePayload.content,
        material_ids: sentMaterialIds,
        client_message_id: clientMessageId,
      }

      setDialogCache(current => {
        const existing = current[targetDialogId] ?? {
          id: targetDialogId,
          title: content.slice(0, 80),
          scope,
          module_type: effectiveMode === 'general' ? null : effectiveMode,
          messages: [],
        }
        return {
          ...current,
          [targetDialogId]: {
            ...existing,
            messages: [...existing.messages.filter(msg => msg.id !== clientMessageId), optimisticMessage],
          },
        }
      })

      const controller = new AbortController()
      sendAbortRef.current?.abort()
      sendAbortRef.current = controller

      sendLock.current = true
      sendingDialogRef.current = targetDialogId
      setPendingDialog(targetDialogId)
      setChatError('')
      setSendError(undefined)
      setChatStatusNotice(override?.statusNotice ?? '')

      let resetFailedFirst = false
      try {
        const detail = await enqueue('send', () => pending.accepted
          ? trainerApi.getDialog(projectId, targetDialogId, controller.signal)
          : sendTurnWithRecovery({
            projectId,
            dialogId: targetDialogId,
            isFirst,
            payload,
            signal: controller.signal,
            onAccepted: () => {
              pending.accepted = true
              persistedDialogIdsRef.current.add(targetDialogId)
            },
            onStatus: message => {
              if (!controller.signal.aborted) setChatStatusNotice(message)
            },
          }),
        )
        if (controller.signal.aborted || seq !== sendSeqRef.current) {
          if (controller.signal.aborted) {
            invalidateDialog(targetDialogId)
            if (mountedRef.current) {
              setDialogCache(current => evictDialogFromCache(current, targetDialogId))
            }
          }
          return
        }
        invalidateDialog(targetDialogId)
        const matchingTurn = (detail.turns ?? []).find(turn => turn.user_message.client_message_id === clientMessageId)
        if (!matchingTurn) {
          throw new ApiError(0, 'INTERNAL_ERROR', 'Сообщение пока не появилось в истории. Повторите загрузку.')
        }
        if (matchingTurn.run_status === 'failed') pending.accepted = false
        else pendingClientMessageIdRef.current.delete(key)
        setDialogCache(current => ({ ...current, [detail.id]: mergeDialogDetail(detail, current[detail.id]) }))
        persistedDialogIdsRef.current.add(detail.id)
        if (pendingNewDialogIdRef.current.get(effectiveDialogScope) === targetDialogId) {
          pendingNewDialogIdRef.current.delete(effectiveDialogScope)
        }

        const nowIso = new Date().toISOString()
        setDialogs(current => {
          const existingSummary = current.find(dialog => dialog.id === detail.id)
          const summary: DialogOut = existingSummary
            ? {
                ...existingSummary,
                title: detail.title,
                module_type: detail.module_type,
                last_activity_at: nowIso,
                updated_at: nowIso,
              }
            : {
                id: detail.id,
                project_id: projectId,
                title: detail.title,
                module_type: detail.module_type,
                last_activity_at: nowIso,
                created_at: nowIso,
                updated_at: nowIso,
              }
          return [summary, ...current.filter(dialog => dialog.id !== detail.id)]
        })

        setActiveDialogs(previous => {
          const resolvedScope = dialogModuleToScope(detail.module_type)
          if (resolvedScope === effectiveDialogScope) {
            return previous[effectiveDialogScope] === effectiveSavedSelection
              ? { ...previous, [effectiveDialogScope]: detail.id }
              : previous
          }
          return { ...previous, [resolvedScope]: detail.id }
        })
        if (matchingTurn.run_status === 'failed') {
          const failedParams = buildFailedSendSnapshot({
            text,
            mode: effectiveMode,
            activeField: effectiveActiveField,
            targetId: effectiveTargetId,
            style: effectiveStyle,
            sourceIds: sentMaterialIds,
            dialogId: targetDialogId,
            clientMessageId,
            topic,
            preserveComposer,
            statusNotice: override?.statusNotice,
          })
          lastFailedSendRef.current = failedParams
          setLastFailedSend(failedParams)
          setSendError({ mode: effectiveMode, details: 'Предыдущий ход завершился ошибкой.' })
          return
        }
        lastFailedSendRef.current = null
        setLastFailedSend(null)
        if (!preserveComposer) {
          setDraft(previous =>
            previous === text ||
            previous.trim() === content ||
            (lastFailedDraftRef.current && previous.trim() === lastFailedDraftRef.current)
              ? ''
              : previous,
          )
          lastFailedDraftRef.current = ''
          setMaterialIds(previous =>
            previous.length === sentMaterialIds.length &&
            previous.every((code, index) => code === sentMaterialIds[index])
              ? []
              : previous,
          )
        }
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) {
          invalidateDialog(targetDialogId)
          if (mountedRef.current) {
            setDialogCache(current => evictDialogFromCache(current, targetDialogId))
          }
          return
        }
        if (seq !== sendSeqRef.current) return
        if (!preserveComposer) lastFailedDraftRef.current = content
        const failedParams = buildFailedSendSnapshot({
          text,
          mode: effectiveMode,
          activeField: effectiveActiveField,
          targetId: effectiveTargetId,
          style: effectiveStyle,
          sourceIds: sentMaterialIds,
          dialogId: targetDialogId,
          clientMessageId,
          topic,
          preserveComposer,
          statusNotice: override?.statusNotice,
        })
        lastFailedSendRef.current = failedParams
        setLastFailedSend(failedParams)
        if (isFirst && shouldResetFailedFirstDialog(error)) {
          resetFailedFirst = true
        }
        setSendError({
          mode: effectiveMode,
          details: error instanceof ApiError && error.code === 'LLM_CONTEXT_TOO_LARGE'
            ? 'Контекст слишком велик для модели. Уменьшите текст сообщения или открепите часть материалов.'
            : errorMessage(error, 'Не удалось получить ответ. Отправьте сообщение ещё раз.'),
        })
      } finally {
        if (pendingClientMessageIdRef.current.get(key) === pending && pending.seq === seq) {
          setDialogCache(current => {
            const existing = current[targetDialogId]
            if (!existing || pending.seq !== seq) return current
            const remaining = existing.messages.filter(msg => msg.id !== clientMessageId)
            if (remaining.length === 0 && !persistedDialogIdsRef.current.has(targetDialogId)) {
              const next = { ...current }
              delete next[targetDialogId]
              return next
            }
            return { ...current, [targetDialogId]: { ...existing, messages: remaining } }
          })
          if (resetFailedFirst) {
            if (pendingNewDialogIdRef.current.get(effectiveDialogScope) === targetDialogId) {
              pendingNewDialogIdRef.current.delete(effectiveDialogScope)
            }
            pendingClientMessageIdRef.current.delete(key)
          }
        }
        if (seq === sendSeqRef.current && sendAbortRef.current === controller) {
          sendingDialogRef.current = undefined
          sendLock.current = false
          sendAbortRef.current = null
          setPendingDialog(undefined)
          setChatStatusNotice('')
        }
      }
    },
    [
      activeDialogs,
      activeField,
      authorName,
      changeDraft,
      dialogScope,
      dialogs,
      draft,
      draftMode,
      enqueue,
      invalidateDialog,
      materialIds,
      projectId,
      savedSelection,
      scope,
      targetSprintId,
      targetReviewId,
      trainerDialogSummary,
      trainerMode,
      trainerStyle,
    ],
  )

  const refreshDialogSilently = useCallback(
    async (dialogId: string): Promise<void> => {
      if (sendingDialogRef.current === dialogId) return
      const generation = invalidateDialog(dialogId)
      try {
        const fresh = await trainerApi.getDialog(projectId, dialogId, unmountAbortRef.current?.signal)
        if (!mountedRef.current || cacheGeneration.current.get(dialogId) !== generation) return
        setDialogCache(current => ({ ...current, [fresh.id]: dialogDetailToView(fresh) }))
      } catch {
        // Игнорируем ошибку фонового обновления диалога.
      }
    },
    [invalidateDialog, mountedRef, projectId, unmountAbortRef],
  )

  const applyDraft = useCallback(
    async (dialogId: string, draftItem: DraftOut, rationale?: string) => {
      const mod = draftPanelModule(draftItem)
      if (draftItem.status !== 'pending' || staleDraftsRef.current[draftItem.id] || draftLocks.current.has(draftItem.id) || moduleLocks.current.has(mod)) {
        return
      }
      invalidateDialog(dialogId)
      draftLocks.current.set(draftItem.id, 'applying')
      moduleLocks.current.add(mod)
      setDraftOperations(new Map(draftLocks.current))
      setApplyingModules(new Set(moduleLocks.current))
      setDraftErrors(current => ({ ...current, [draftItem.id]: '' }))

      try {
        if (draftItem.target_kind === 'sprint') await flushSprints()
        else if (draftItem.target_kind === 'team_review') await flushReviews()
        else if (draftItem.target_kind === 'artifact' && isArtifactModule(draftItem.artifact_type)) {
          await flushArtifact(draftItem.artifact_type)
        }

        const applied = await trainerApi.applyDraft(projectId, draftItem.id, rationale)
        invalidateDialog(dialogId)
        setDialogCache(current => {
          const existing = current[dialogId]
          if (!existing) return current
          return {
            ...current,
            [dialogId]: updateDraftInDialog(existing, draftItem.id, 'applied', applied.rationale ?? null),
          }
        })

        if (draftItem.target_kind === 'backlog') {
          await reloadBacklog()
        } else if (draftItem.target_kind === 'sprint') {
          await reloadSprints(draftItem.target_id)
        } else if (draftItem.target_kind === 'team_review') {
          await reloadReviews()
        } else if (draftItem.target_kind === 'artifact' && isArtifactModule(draftItem.artifact_type)) {
          await reloadArtifact(draftItem.artifact_type)
        }
        onDraftApplied()
      } catch (error) {
        if (error instanceof ApiError && error.code === 'DRAFT_STALE') {
          const info = parseStaleDraftDetails(error)
          setStaleDrafts(current => {
            const next = { ...current, [draftItem.id]: info }
            staleDraftsRef.current = next
            return next
          })
          setDraftErrors(current => ({ ...current, [draftItem.id]: '' }))
        } else {
          setDraftErrors(current => ({
            ...current,
            [draftItem.id]: errorMessage(error, 'Не удалось применить черновик. Попробуйте ещё раз.'),
          }))
        }
        void refreshDialogSilently(dialogId)
      } finally {
        draftLocks.current.delete(draftItem.id)
        moduleLocks.current.delete(mod)
        setDraftOperations(new Map(draftLocks.current))
        setApplyingModules(new Set(moduleLocks.current))
      }
    },
    [
      flushArtifact,
      flushReviews,
      flushSprints,
      invalidateDialog,
      onDraftApplied,
      projectId,
      refreshDialogSilently,
      reloadArtifact,
      reloadBacklog,
      reloadReviews,
      reloadSprints,
    ],
  )

  const dismissDraft = useCallback(
    async (dialogId: string, draftItem: DraftOut) => {
      const mod = draftPanelModule(draftItem)
      if (draftItem.status !== 'pending' || draftLocks.current.has(draftItem.id) || moduleLocks.current.has(mod)) {
        return
      }
      invalidateDialog(dialogId)
      draftLocks.current.set(draftItem.id, 'dismissing')
      moduleLocks.current.add(mod)
      setDraftOperations(new Map(draftLocks.current))
      setApplyingModules(new Set(moduleLocks.current))
      setDraftErrors(current => ({ ...current, [draftItem.id]: '' }))

      try {
        await trainerApi.dismissDraft(projectId, draftItem.id)
        invalidateDialog(dialogId)
        setStaleDrafts(current => {
          if (!current[draftItem.id]) return current
          const next = { ...current }
          delete next[draftItem.id]
          staleDraftsRef.current = next
          return next
        })
        setDialogCache(current => {
          const existing = current[dialogId]
          if (!existing) return current
          return {
            ...current,
            [dialogId]: updateDraftInDialog(existing, draftItem.id, 'dismissed'),
          }
        })
      } catch (error) {
        setDraftErrors(current => ({
          ...current,
          [draftItem.id]: errorMessage(error, 'Не удалось отклонить черновик. Попробуйте ещё раз.'),
        }))
        void refreshDialogSilently(dialogId)
      } finally {
        draftLocks.current.delete(draftItem.id)
        moduleLocks.current.delete(mod)
        setDraftOperations(new Map(draftLocks.current))
        setApplyingModules(new Set(moduleLocks.current))
      }
    },
    [invalidateDialog, projectId, refreshDialogSilently],
  )

  const rebuildDraft = useCallback(
    async (draftItem: DraftOut) => {
      const targetField = firstDraftPatchField(draftItem)
      const fieldLabel = targetField ? (PATCH_FIELD_LABELS[targetField] ?? targetField) : null
      const prompt = buildRebuildDraftPrompt(draftItem, fieldLabel)
      const hasCitedSources = Boolean(draftItem.cited_source_ids?.length)
      const rebuildStyleOverride = resolveRebuildStyleOverride(draftItem, trainerStyle)
      await send(
        prompt,
        undefined,
        hasCitedSources ? draftItem.cited_source_ids : undefined,
        hasCitedSources,
        {
          mode: draftItem.artifact_type,
          activeField: targetField,
          targetId: draftItem.target_id,
          ...rebuildStyleOverride,
        },
      )
    },
    [send, trainerStyle],
  )

  const retryLastSend = useCallback(async () => {
    const saved = lastFailedSendRef.current
    if (!saved || saved.mode !== trainerMode) return
    const args = toRetrySendArgs(saved)
    await send(
      args.text,
      args.topic,
      args.quickReplySourceIds,
      args.useOriginalSources,
      args.override,
    )
  }, [send, trainerMode])

  return {
    dialogs,
    persistedDialogIds: persistedDialogIdsRef.current,
    activeDialogs,
    trainerDialogSummary,
    trainerDialog,
    draft,
    draftMode,
    setDraft: changeDraft,
    materialIds,
    setMaterialIds,
    draftErrors,
    staleDrafts,
    draftOperations,
    applyingModules,
    pendingDialog,
    chatError,
    sendError: sendError?.mode === trainerMode ? sendError.details : undefined,
    canRetrySend: Boolean(lastFailedSend && lastFailedSend.mode === trainerMode),
    chatStatusNotice,
    selectDialog,
    send,
    retryLastSend,
    applyDraft,
    dismissDraft,
    rebuildDraft,
  }
}
