import { useState } from 'react'
import { AccountLayout } from './AccountLayout'
import { apiRequest, errorMessage } from './api/client'
import type { ProjectOut } from './api/types'
import { PrimaryButton } from './ui'

export function ProjectInvite({ token, onJoin }: { token: string; onJoin: (project: ProjectOut) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token)

  async function join() {
    if (!valid || busy) return
    setBusy(true)
    setError('')
    try {
      const project = await apiRequest<ProjectOut>('/project-invites/join', { method: 'POST', body: { token } })
      onJoin(project)
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось вступить в команду.'))
    } finally { setBusy(false) }
  }

  return <AccountLayout title="Приглашение в команду">
    {valid
      ? <PrimaryButton type="button" disabled={busy} onClick={() => void join()}>Вступить в команду</PrimaryButton>
      : <p role="alert">Приглашение недействительно. Попросите владельца прислать новую ссылку.</p>}
    {error && <p role="alert">{error}</p>}
    <a href="/projects">К проектам</a>
  </AccountLayout>
}
