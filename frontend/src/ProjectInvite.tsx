import { useState } from 'react'
import { AccountLayout } from './AccountLayout'
import { LegalLinks } from './Legal'
import { apiRequest, errorMessage } from './api/client'
import type { ProjectOut } from './api/types'
import { PrimaryButton } from './ui'

export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export async function joinProjectInvite(token: string): Promise<ProjectOut> {
  return apiRequest<ProjectOut>('/project-invites/join', { method: 'POST', body: { token } })
}

export function ProjectInviteView({
  valid,
  busy = false,
  error = '',
  onJoin,
}: {
  valid: boolean
  busy?: boolean
  error?: string
  onJoin?: () => void
}) {
  return <AccountLayout title="Приглашение в команду">
    <div className="registration-form">
      {valid
        ? <PrimaryButton type="button" disabled={busy} onClick={onJoin}>{busy ? 'Вступаем…' : 'Вступить в команду'}</PrimaryButton>
        : <p className="registration-notice" role="alert">Приглашение недействительно. Попросите владельца прислать новую ссылку.</p>}
    </div>
    {error && <p className="registration-notice" role="alert">{error}</p>}
    <div className="registration-login"><a className="text-button" href="/projects">К проектам</a></div>
    <LegalLinks />
  </AccountLayout>
}

export function ProjectInvite({ token, onJoin }: { token: string; onJoin: (project: ProjectOut) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const valid = INVITE_TOKEN_PATTERN.test(token)

  async function join() {
    if (!valid || busy) return
    setBusy(true)
    setError('')
    try {
      const project = await joinProjectInvite(token)
      onJoin(project)
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось вступить в команду.'))
    } finally { setBusy(false) }
  }

  return <ProjectInviteView valid={valid} busy={busy} error={error} onJoin={() => void join()} />
}
