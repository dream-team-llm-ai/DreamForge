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
import type { PromptId } from '../Trainer'
import { dialogModuleToScope, type DialogSelection } from '../workspaceStorage'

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
) {
  const targetId = mode === 'sprint' || mode === 'team_review' ? targets[mode] : null
  const sourceIds = useOriginalSources ? (quickReplySourceIds ?? []).slice(0, 20)
    : materialIds.length ? [...materialIds] : (quickReplySourceIds ?? []).slice(0, 20)
  const payload = { content, mode, active_field: activeField, target_id: targetId, material_ids: sourceIds }
  const key = JSON.stringify([dialogId, content, mode, activeField, targetId, sourceIds])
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
  const pendingNewDialogIdRef = useRef<string | null>(null)
  const [activeDialogs, setActiveDialogs] = useState<DialogSelection>(initialActiveDialogs)
  const [draft, setDraft] = useState(params.initialDraft ?? '')
  const [draftMode, setDraftMode] = useState(params.initialDraftMode ?? trainerMode)
  const changeDraft = useCallback((value: string) => {
    setDraft(value)
    setDraftMode(trainerMode)
  }, [trainerMode])
  const [materialIds, setMaterialIds] = useState<string[]>([])
  const [draftErrors, setDraftErrors] = useState<Record<string, string>>({})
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
        sendSeqRef.current += 1
        sendingDialogRef.current = undefined
        sendAbortRef.current?.abort()
        sendAbortRef.current = null
        sendLock.current = false
        setPendingDialog(undefined)
      }
      pendingNewDialogIdRef.current = null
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
    [closeHistoryOverlay, dialogScope, trainerChatRef],
  )

  const send = useCallback(
    async (text: string, _topic?: PromptId, quickReplySourceIds?: string[], useOriginalSources = false) => {
      const content = text.trim()
      const hasTooManyMaterials = !useOriginalSources && quickReplySourceIds === undefined && materialIds.length > 20
      if (sendLock.current || content.length < 1 || content.length > 4000 || hasTooManyMaterials) return
      if (!useOriginalSources && quickReplySourceIds === undefined && content === draft.trim() && draftMode !== trainerMode) return

      const isFirst =
        !trainerDialogSummary || !persistedDialogIdsRef.current.has(trainerDialogSummary.id)
      const targetDialogId =
        !isFirst && trainerDialogSummary
          ? trainerDialogSummary.id
          : (pendingNewDialogIdRef.current ??= crypto.randomUUID())

      const { payload: context, key } = trainerTurnPayload(
        targetDialogId, content, trainerMode, activeField,
        { sprint: targetSprintId, team_review: targetReviewId }, materialIds, quickReplySourceIds, useOriginalSources,
      )
      const sentMaterialIds = context.material_ids
      if (!draft.trim() || quickReplySourceIds !== undefined) changeDraft(text)
      if (quickReplySourceIds !== undefined) {
        setMaterialIds(sentMaterialIds)
      }
      const seq = ++sendSeqRef.current
      const pending = pendingClientMessageIdRef.current.get(key) ?? { id: crypto.randomUUID(), accepted: false, seq }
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
            module_type: trainerMode === 'general' ? null : trainerMode,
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
          module_type: trainerMode === 'general' ? null : trainerMode,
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
      setChatStatusNotice('')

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
        if (controller.signal.aborted || seq !== sendSeqRef.current) return
        invalidateDialog(targetDialogId)
        const matchingTurn = (detail.turns ?? []).find(turn => turn.user_message.client_message_id === clientMessageId)
        if (!matchingTurn) {
          throw new ApiError(0, 'INTERNAL_ERROR', 'Сообщение пока не появилось в истории. Повторите загрузку.')
        }
        if (matchingTurn.run_status === 'failed') pending.accepted = false
        else pendingClientMessageIdRef.current.delete(key)
        setDialogCache(current => ({ ...current, [detail.id]: mergeDialogDetail(detail, current[detail.id]) }))
        persistedDialogIdsRef.current.add(detail.id)
        if (pendingNewDialogIdRef.current === targetDialogId) pendingNewDialogIdRef.current = null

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
          if (resolvedScope === dialogScope) {
            return previous[dialogScope] === savedSelection
              ? { ...previous, [dialogScope]: detail.id }
              : previous
          }
          return { ...previous, [resolvedScope]: detail.id }
        })
        if (matchingTurn.run_status === 'failed') {
          setSendError({ mode: trainerMode, details: 'Предыдущий ход завершился ошибкой.' })
          return
        }
        setDraft(previous => (previous === text ? '' : previous))
        setMaterialIds(previous =>
          previous.length === sentMaterialIds.length &&
          previous.every((code, index) => code === sentMaterialIds[index])
            ? []
            : previous,
        )
      } catch (error) {
        if (controller.signal.aborted || seq !== sendSeqRef.current) return
        setSendError({
          mode: trainerMode,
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
      activeField,
      authorName,
      changeDraft,
      dialogScope,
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
      if (draftItem.status !== 'pending' || draftLocks.current.has(draftItem.id) || moduleLocks.current.has(mod)) {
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
        setDraftErrors(current => ({
          ...current,
          [draftItem.id]: errorMessage(error, 'Не удалось применить черновик. Попробуйте ещё раз.'),
        }))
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
    draftOperations,
    applyingModules,
    pendingDialog,
    chatError,
    sendError: sendError?.mode === trainerMode ? sendError.details : undefined,
    chatStatusNotice,
    selectDialog,
    send,
    applyDraft,
    dismissDraft,
  }
}
