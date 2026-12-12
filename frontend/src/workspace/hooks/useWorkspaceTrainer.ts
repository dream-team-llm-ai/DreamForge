import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { ApiError, errorMessage } from '../../api/client'
import {
  dialogDetailToView,
  pollDialogUntilSettled,
  sendTurnWithRecovery,
  trainerApi,
  type Dialog,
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
  enqueue: EnqueueFn
  mountedRef: RefObject<boolean>
  unmountAbortRef: RefObject<AbortController | null>
  trainerChatRef: RefObject<HTMLDivElement | null>
  closeHistoryOnMobile: () => void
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
    enqueue,
    mountedRef,
    unmountAbortRef,
    trainerChatRef,
    closeHistoryOnMobile,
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
  const [draft, setDraft] = useState('')
  const [materialIds, setMaterialIds] = useState<string[]>([])
  const [draftErrors, setDraftErrors] = useState<Record<string, string>>({})
  const [applyingDrafts, setApplyingDrafts] = useState<ReadonlySet<string>>(new Set())
  const [applyingModules, setApplyingModules] = useState<ReadonlySet<string>>(new Set())
  const draftLocks = useRef(new Set<string>())
  const moduleLocks = useRef(new Set<string>())
  const sendLock = useRef(false)
  const sendAbortRef = useRef<AbortController | null>(null)
  const [pendingDialog, setPendingDialog] = useState<string>()
  const [chatError, setChatError] = useState('')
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

  // Ленивая догрузка выбранного диалога и дожимание run_status === 'running'
  const hasCachedActiveDialog = Boolean(displayedDialogId && dialogCache[displayedDialogId])
  useEffect(() => {
    const targetId = trainerDialogSummary?.id
    if (!targetId || hasCachedActiveDialog || !persistedDialogIdsRef.current.has(targetId)) return

    const controller = new AbortController()
    void (async () => {
      try {
        let detail = await trainerApi.getDialog(projectId, targetId, controller.signal)
        if (controller.signal.aborted) return
        setDialogCache(current => ({ ...current, [detail.id]: dialogDetailToView(detail) }))

        const lastTurn = detail.turns.at(-1)
        if (lastTurn?.run_status === 'running') {
          setChatStatusNotice('ИИ-тренер завершает ответ…')
          detail = await pollDialogUntilSettled(
            projectId,
            targetId,
            lastTurn.user_message.client_message_id,
            { signal: controller.signal },
          )
          if (controller.signal.aborted) return
          setDialogCache(current => ({ ...current, [detail.id]: dialogDetailToView(detail) }))
          setChatStatusNotice('')
        }
      } catch (error) {
        if (controller.signal.aborted) return
        setChatStatusNotice('')
        if (error instanceof ApiError && error.status === 401) return
        setChatError(errorMessage(error, 'Не удалось загрузить историю диалога.'))
      }
    })()

    return () => controller.abort()
  }, [projectId, trainerDialogSummary?.id, hasCachedActiveDialog])

  const selectDialog = useCallback(
    (id?: string) => {
      if (sendLock.current) {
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
      setChatStatusNotice('')
      if (trainerChatRef.current && getComputedStyle(trainerChatRef.current).display === 'none') {
        closeHistoryOnMobile()
        requestAnimationFrame(() =>
          trainerChatRef.current?.querySelector<HTMLTextAreaElement>('.trainer-input')?.focus(),
        )
      }
    },
    [closeHistoryOnMobile, dialogScope, trainerChatRef],
  )

  const send = useCallback(
    async (text: string, _topic?: PromptId) => {
      const content = text.trim()
      if (sendLock.current || content.length < 1 || content.length > 4000 || materialIds.length > 20) return

      const isFirst =
        !trainerDialogSummary || !persistedDialogIdsRef.current.has(trainerDialogSummary.id)
      const targetDialogId =
        !isFirst && trainerDialogSummary
          ? trainerDialogSummary.id
          : (pendingNewDialogIdRef.current ??= crypto.randomUUID())

      const sentMaterialIds = [...materialIds]
      const clientMessageId = crypto.randomUUID()

      const basePayload: SendMessageRequest = {
        client_message_id: clientMessageId,
        content,
        mode: trainerMode,
        active_field: trainerMode === 'smarter' ? activeField : null,
        target_id: trainerMode === 'sprint' ? targetSprintId : null,
        material_ids: sentMaterialIds,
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
            messages: [...existing.messages, optimisticMessage],
          },
        }
      })

      const controller = new AbortController()
      sendAbortRef.current?.abort()
      sendAbortRef.current = controller

      sendLock.current = true
      setPendingDialog(targetDialogId)
      setChatError('')
      setChatStatusNotice('')

      try {
        const detail = await enqueue('send', () =>
          sendTurnWithRecovery({
            projectId,
            dialogId: targetDialogId,
            isFirst,
            payload,
            signal: controller.signal,
            onStatus: message => {
              if (!controller.signal.aborted) setChatStatusNotice(message)
            },
          }),
        )
        if (controller.signal.aborted) return

        const view = dialogDetailToView(detail)
        setDialogCache(current => ({ ...current, [detail.id]: view }))
        persistedDialogIdsRef.current.add(detail.id)
        if (isFirst) pendingNewDialogIdRef.current = null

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
        setDraft(previous => (previous === text ? '' : previous))
        setMaterialIds(previous =>
          previous.length === sentMaterialIds.length &&
          previous.every((code, index) => code === sentMaterialIds[index])
            ? []
            : previous,
        )

        const matchingTurn =
          detail.turns.find(turn => turn.user_message.client_message_id === clientMessageId) ??
          detail.turns.at(-1)
        if (matchingTurn?.run_status === 'failed') {
          setChatError('ИИ-тренер не смог завершить ответ. Попробуйте отправить сообщение ещё раз.')
        }
      } catch (error) {
        if (controller.signal.aborted) return
        setDialogCache(current => {
          const existing = current[targetDialogId]
          if (!existing) return current
          const remaining = existing.messages.filter(msg => msg.id !== clientMessageId)
          if (remaining.length === 0 && !persistedDialogIdsRef.current.has(targetDialogId)) {
            const next = { ...current }
            delete next[targetDialogId]
            return next
          }
          return { ...current, [targetDialogId]: { ...existing, messages: remaining } }
        })
        setChatError(
          error instanceof ApiError && error.code === 'LLM_CONTEXT_TOO_LARGE'
            ? 'Контекст слишком велик для модели. Уменьшите текст сообщения или открепите часть материалов.'
            : errorMessage(error, 'Не удалось получить ответ. Отправьте сообщение ещё раз.'),
        )
      } finally {
        sendLock.current = false
        if (sendAbortRef.current === controller) sendAbortRef.current = null
        setPendingDialog(undefined)
        setChatStatusNotice('')
      }
    },
    [
      activeField,
      authorName,
      dialogScope,
      enqueue,
      materialIds,
      projectId,
      savedSelection,
      scope,
      targetSprintId,
      trainerDialogSummary,
      trainerMode,
    ],
  )

  const refreshDialogSilently = useCallback(
    async (dialogId: string): Promise<void> => {
      try {
        const fresh = await trainerApi.getDialog(projectId, dialogId, unmountAbortRef.current?.signal)
        if (!mountedRef.current) return
        setDialogCache(current => ({ ...current, [fresh.id]: dialogDetailToView(fresh) }))
      } catch {
        // Игнорируем ошибку фонового обновления диалога.
      }
    },
    [mountedRef, projectId, unmountAbortRef],
  )

  const applyDraft = useCallback(
    async (dialogId: string, draftItem: DraftOut, rationale?: string) => {
      const mod = draftPanelModule(draftItem)
      if (draftItem.status !== 'pending' || draftLocks.current.has(draftItem.id) || moduleLocks.current.has(mod)) {
        return
      }
      draftLocks.current.add(draftItem.id)
      moduleLocks.current.add(mod)
      setApplyingDrafts(new Set(draftLocks.current))
      setApplyingModules(new Set(moduleLocks.current))
      setDraftErrors(current => ({ ...current, [draftItem.id]: '' }))

      try {
        if (draftItem.target_kind === 'sprint') await flushSprints()
        else if (draftItem.target_kind === 'team_review') await flushReviews()
        else if (draftItem.target_kind === 'artifact' && isArtifactModule(draftItem.artifact_type)) {
          await flushArtifact(draftItem.artifact_type)
        }

        const applied = await trainerApi.applyDraft(projectId, draftItem.id, rationale)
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
        setApplyingDrafts(new Set(draftLocks.current))
        setApplyingModules(new Set(moduleLocks.current))
      }
    },
    [
      flushArtifact,
      flushReviews,
      flushSprints,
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
      draftLocks.current.add(draftItem.id)
      moduleLocks.current.add(mod)
      setApplyingDrafts(new Set(draftLocks.current))
      setApplyingModules(new Set(moduleLocks.current))
      setDraftErrors(current => ({ ...current, [draftItem.id]: '' }))

      try {
        await trainerApi.dismissDraft(projectId, draftItem.id)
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
        setApplyingDrafts(new Set(draftLocks.current))
        setApplyingModules(new Set(moduleLocks.current))
      }
    },
    [projectId, refreshDialogSilently],
  )

  return {
    dialogs,
    persistedDialogIds: persistedDialogIdsRef.current,
    activeDialogs,
    trainerDialogSummary,
    trainerDialog,
    draft,
    setDraft,
    materialIds,
    setMaterialIds,
    draftErrors,
    applyingDrafts,
    applyingModules,
    pendingDialog,
    chatError,
    chatStatusNotice,
    selectDialog,
    send,
    applyDraft,
    dismissDraft,
  }
}
