import { useRef, useState } from 'react'
import type { ConflictController } from './WorkspaceContext'

/** Отображает панель разрешения конфликта версий (409 *_VERSION_CONFLICT). */
export function ConflictBar({
  controller,
  label,
}: {
  controller: ConflictController
  label?: string
}) {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  if (!controller.conflict && !busy) return null

  async function resolve(action: () => Promise<void> | void) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await action()
    } catch {
      // Ошибку показывает редактор.
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <div className="workspace-conflict-bar" role="status">
      <span>
        {label ? `${label}: ` : ''}Обнаружен конфликт версий. Вы можете сохранить свои изменения поверх новой версии или загрузить данные с сервера.
      </span>
      <div className="workspace-conflict-actions">
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => void resolve(controller.overwriteConflict)}
        >
          Сохранить мои поверх
        </button>
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => void resolve(controller.reloadFromLatest)}
        >
          Загрузить с сервера
        </button>
      </div>
    </div>
  )
}
