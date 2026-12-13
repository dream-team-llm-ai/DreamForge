import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import brandIcon from '../registration-brand.svg'
import headerBrandIcon from '../project-brand.svg'
import backIcon from '../project-back.svg'
import { AccountMenu } from './AccountMenu'
import { ExternalLinkIcon } from './ExternalLinkIcon'
import type { Profile } from './api/account'
import type { AuthTokenResponse } from './api/types'

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <img src={compact ? headerBrandIcon : brandIcon} alt="" aria-hidden="true" />
      <span>AI PDLC-тренер</span>
    </div>
  )
}

export function SkipLink() {
  return <a className="skip-link" href="#main-content">Перейти к основному содержимому</a>
}

export function PrimaryButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} className="primary-button" />
}

export function AppHeader({
  profile,
  workspace = false,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
}: {
  profile?: Profile
  workspace?: ReactNode
  onProjects?: () => void
  onLogout?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
}) {
  if (!profile) return <header className="account-header"><Brand /></header>

  return (
    <header className={workspace ? 'project-header project-header--workspace' : 'project-header'}>
      {!workspace && <Brand compact />}
      {typeof workspace !== 'boolean' && workspace}
      <div className="project-header-actions">
        <a className="text-button" href="/search" target={workspace ? '_blank' : undefined} rel="noopener"
          aria-label={workspace ? 'Поиск в новой вкладке' : undefined}>
          Поиск{workspace && <> <ExternalLinkIcon /></>}
        </a>
        <AccountMenu
          profile={profile}
          onProjects={onProjects}
          onLogout={onLogout}
          onProfileChange={onProfileChange}
          onAccountDeleted={onAccountDeleted}
        />
      </div>
    </header>
  )
}

export function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="project-back" type="button" onClick={onClick}>
      <img src={backIcon} alt="" aria-hidden="true" />
      Назад
    </button>
  )
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  id: string
  label: string
  error?: string
  action?: ReactNode
}

export function Field({ id, label, error, action, ...input }: FieldProps) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className={action ? 'field-control has-action' : 'field-control'}>
        <input
          {...input}
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={[input['aria-describedby'], error ? `${id}-error` : undefined].filter(Boolean).join(' ') || undefined}
        />
        {action}
      </div>
      {error && <span className="field-error" id={`${id}-error`} role="alert">{error}</span>}
    </div>
  )
}
