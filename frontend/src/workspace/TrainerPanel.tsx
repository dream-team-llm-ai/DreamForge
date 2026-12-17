import { useEffect, useRef, useState } from 'react'
import type { TrainerMode } from '../api/types'
import { canTriggerTrainerRetry } from './hooks/useWorkspaceTrainer'
import { IconButton } from './Icon'
import type { StageId } from './panels'
import { Trainer } from './Trainer'
import { useWorkspaceContext } from './WorkspaceContext'

const TRAINER_MODE_STAGES: Record<Exclude<TrainerMode, 'general'>, StageId> = {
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

/** Панель ИИ-тренера с дровером истории диалогов и чатом. */
export function TrainerPanel() {
  const { state, actions, meta } = useWorkspaceContext()
  const {
    historyOpen,
    dialogs,
    trainerDialogSummary,
    trainerDialog,
    draft,
    materials,
    materialIds,
    draftErrors,
    staleDrafts,
    draftOperations,
    pendingDialog,
    chatStatusNotice,
    trainerMode,
    chatError,
  } = state
  const regionRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const historyRef = useRef<HTMLElement>(null)
  const drawerCloseRef = useRef<HTMLButtonElement>(null)
  const [isNarrowPanel, setIsNarrowPanel] = useState(false)
  const isNewDialogActive = trainerDialog ? !trainerDialog.messages.length : !trainerDialogSummary

  useEffect(() => {
    const region = regionRef.current
    if (!region) return
    const updateOverlayState = () => {
      const backdrop = backdropRef.current
      const container = region.closest('.workspace-panel') ?? region
      const width = container.getBoundingClientRect().width
      const backdropVisible = backdrop ? getComputedStyle(backdrop).display !== 'none' : false
      setIsNarrowPanel(backdropVisible || (width > 0 && width <= 640))
    }
    updateOverlayState()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateOverlayState)
    observer.observe(region)
    return () => observer.disconnect()
  }, [historyOpen, state.isCompactViewport])

  const isOverlayChatInert = historyOpen && (state.isCompactViewport || isNarrowPanel)

  function openHistory() {
    actions.setHistoryOpen(true)
    requestAnimationFrame(() => {
      const drawerClose = drawerCloseRef.current
      if (drawerClose && drawerClose.offsetParent !== null) {
        drawerClose.focus()
      } else {
        meta.historyClose.current?.focus()
      }
    })
  }

  function closeHistory() {
    const focused = document.activeElement
    actions.closeHistory(
      focused === meta.historyClose.current || Boolean(historyRef.current?.contains(focused)),
    )
  }

  function openManualFinding() {
    actions.setResearchTab('analysis')
    actions.openTool('research')
    requestAnimationFrame(() => document.getElementById('research-findings-heading')?.focus())
  }

  function switchMode(targetMode: TrainerMode) {
    if (targetMode === 'general') return
    const stage = TRAINER_MODE_STAGES[targetMode]
    const stageOpen = state.layout.panels.some(panel => panel.tabs.includes(stage))
    if (state.tabsAtLimit && !stageOpen) {
      actions.openTool(stage)
      return
    }
    if (targetMode === 'research_plan' || targetMode === 'research_analysis') {
      actions.setResearchTab(targetMode === 'research_plan' ? 'plan' : 'analysis')
    }
    if (targetMode === 'sprint' || targetMode === 'team_review') {
      actions.setSprintsTab(targetMode === 'sprint' ? 'plan' : 'reviews')
    }
    actions.dispatchLayout({ type: 'open-trainer-beside', stage })
  }

  return (
    <div
      ref={regionRef}
      className={historyOpen ? 'trainer-region trainer-region--with-history' : 'trainer-region'}
      onKeyDown={event => {
        if (!historyOpen || event.defaultPrevented || event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        closeHistory()
      }}
    >
      <div
        ref={backdropRef}
        className="trainer-history-backdrop"
        aria-hidden="true"
        onPointerDown={event => event.preventDefault()}
        onClick={closeHistory}
      />
      {!state.isMobile && (historyOpen ? (
        <button
          ref={meta.historyClose}
          type="button"
          className="trainer-history-handle trainer-history-handle--close"
          aria-label="Закрыть историю"
          aria-expanded="true"
          aria-controls="trainer-history"
          onClick={closeHistory}
        >
          ‹
        </button>
      ) : (
        <button
          ref={meta.historyHandle}
          type="button"
          className="trainer-history-handle"
          aria-label="Открыть историю диалогов"
          aria-expanded="false"
          aria-controls="trainer-history"
          onClick={openHistory}
        >
          ›
        </button>
      ))}
      <div className="trainer-history-drawer" inert={!historyOpen}>
        <aside
          ref={historyRef}
          className="trainer-history"
          id="trainer-history"
          aria-labelledby="trainer-history-title"
        >
          <header className="trainer-history-header">
            <h2 id="trainer-history-title">Диалоги</h2>
            <IconButton
              icon="new-dialog"
              label="Новый диалог"
              className={`workspace-icon-button${isNewDialogActive ? ' trainer-new-dialog--active' : ''}`}
              aria-pressed={isNewDialogActive}
              onClick={() => actions.selectDialog()}
            />
            <button
              ref={drawerCloseRef}
              type="button"
              className="trainer-history-close-btn"
              aria-label="Закрыть историю"
              onClick={closeHistory}
            >
              ✕
            </button>
          </header>
          <ul className="trainer-history-list">
            {dialogs.map(dialog => (
              <li key={dialog.id}>
                <button
                  type="button"
                  title={dialog.title}
                  aria-current={trainerDialogSummary?.id === dialog.id ? 'true' : undefined}
                  onClick={() => actions.selectDialog(dialog.id)}
                >
                  {dialog.title}
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
      <div className="trainer-chat" ref={meta.trainerChat} inert={isOverlayChatInert}>
        {state.isMobile && (
          <div className="trainer-mobile-bar">
            <button
              ref={meta.historyHandle}
              type="button"
              className="trainer-mobile-btn"
              aria-expanded={historyOpen}
              aria-controls="trainer-history"
              onClick={openHistory}
            >
              Диалоги ({dialogs.length})
            </button>
            <button
              type="button"
              className={`trainer-mobile-btn${isNewDialogActive ? ' trainer-new-dialog--active' : ''}`}
              aria-pressed={isNewDialogActive}
              onClick={() => actions.selectDialog()}
            >
              Новый диалог
            </button>
          </div>
        )}
        <Trainer
          dialog={trainerDialog}
          draft={draft}
          draftMode={state.draftMode}
          materials={materials}
          materialIds={materialIds}
          draftErrors={draftErrors}
          staleDrafts={staleDrafts}
          draftOperations={draftOperations}
          busy={Boolean(pendingDialog)}
          statusNotice={chatStatusNotice}
          mode={trainerMode}
          style={state.trainerStyle}
          activeField={state.activeField}
          reviewTargetId={state.trainerReviewTargetId}
          reviews={state.teamReviews}
          needsIdeaHelp={state.project.onboarding.needs_idea_help}
          onOpenOverview={() => actions.openTool('overview')}
          onClearField={() => actions.setActiveField(trainerMode, null)}
          onStyleChange={actions.setTrainerStyle}
          onSwitchMode={switchMode}
          onSwitchField={field => actions.setActiveField(trainerMode, field)}
          onDraft={actions.setDraft}
          onMaterialIds={actions.setMaterialIds}
          onSend={actions.send}
          onApplyDraft={actions.applyDraft}
          onDismissDraft={actions.dismissDraft}
          onRebuildDraft={actions.rebuildDraft}
          onManualFinding={openManualFinding}
        />
        {state.sendError && <div className="workspace-chat-error trainer-recovery">
          <p role="alert">{trainerMode === 'research_analysis'
            ? `Не удалось подготовить вывод${materialIds.length ? ' по ' + materialIds.join(', ') : ''}.`
            : 'ИИ-тренер не завершил ответ.'}</p>
          <div className="project-action-row">
            <button
              type="button"
              className="text-button"
              disabled={!canTriggerTrainerRetry(pendingDialog, draft, state.canRetrySend)}
              onClick={() => {
                if (state.canRetrySend) {
                  void actions.retryLastSend()
                  return
                }
                if (draft.trim()) {
                  void actions.send(draft)
                }
              }}
            >
              {trainerMode === 'research_analysis' ? 'Повторить анализ' : 'Повторить'}
            </button>
            {trainerMode === 'research_analysis' && <button type="button" className="text-button" onClick={openManualFinding}>Ввести вывод вручную</button>}
          </div>
          <details><summary>Подробности</summary>{state.sendError}</details>
        </div>}
        {chatError && <p className="workspace-chat-error" role="alert">{chatError}</p>}
      </div>
    </div>
  )
}
