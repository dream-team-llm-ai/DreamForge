import type { ConflictController } from './WorkspaceContext'

/** Отображает панель разрешения конфликта версий (409 *_VERSION_CONFLICT). */
export function ConflictBar({
  controller,
  label,
}: {
  controller: ConflictController
  label?: string
}) {
  if (!controller.conflict) return null
  return (
    <div className="workspace-conflict-bar" role="status">
      <span>
        {label ? `${label}: ` : ''}Обнаружен конфликт версий. Вы можете сохранить свои изменения поверх новой версии или загрузить данные с сервера.
      </span>
      <div className="workspace-conflict-actions">
        <button
          type="button"
          className="text-button"
          onClick={() => {
            void controller.overwriteConflict().catch(() => undefined)
          }}
        >
          Сохранить мои поверх
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            void controller.reloadFromLatest()
          }}
        >
          Загрузить с сервера
        </button>
      </div>
    </div>
  )
}
