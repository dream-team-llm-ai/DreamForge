import { useRef } from 'react'
import { IconButton } from './Icon'
import { Trainer } from './Trainer'
import { useWorkspaceContext } from './WorkspaceContext'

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
    draftOperations,
    pendingDialog,
    chatStatusNotice,
    trainerMode,
    chatError,
  } = state
  const historyRef = useRef<HTMLElement>(null)

  function closeHistory() {
    const focused = document.activeElement
    actions.closeHistory(
      focused === meta.historyClose.current || Boolean(historyRef.current?.contains(focused)),
    )
  }

  return (
    <div
      className={historyOpen ? 'trainer-region trainer-region--with-history' : 'trainer-region'}
      onKeyDown={event => {
        if (!historyOpen || event.defaultPrevented || event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        closeHistory()
      }}
    >
      {historyOpen ? (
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
          onClick={() => {
            actions.setHistoryOpen(true)
            requestAnimationFrame(() => meta.historyClose.current?.focus())
          }}
        >
          ›
        </button>
      )}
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
              onClick={() => actions.selectDialog()}
            />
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
      <div className="trainer-chat" ref={meta.trainerChat}>
        <Trainer
          dialog={trainerDialog}
          draft={draft}
          materials={materials}
          materialIds={materialIds}
          draftErrors={draftErrors}
          draftOperations={draftOperations}
          busy={Boolean(pendingDialog)}
          statusNotice={chatStatusNotice}
          mode={trainerMode}
          onDraft={actions.setDraft}
          onMaterialIds={actions.setMaterialIds}
          onSend={actions.send}
          onApplyDraft={actions.applyDraft}
          onDismissDraft={actions.dismissDraft}
        />
        {chatError && <p className="workspace-chat-error" role="alert">{chatError}</p>}
      </div>
    </div>
  )
}
