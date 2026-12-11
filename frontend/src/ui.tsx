import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import brandIcon from '../registration-brand.svg'
import headerBrandIcon from '../project-brand.svg'
import backIcon from '../project-back.svg'
import type { Profile } from './api/mockAccount'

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

function ProfileBadge({ profile }: { profile: Profile }) {
  return (
    <div className="project-profile">
      <span className="project-avatar" aria-hidden="true">{Array.from(profile.name)[0]?.toLocaleUpperCase('ru')}</span>
      <span className="project-user" title={profile.name}>{profile.name}</span>
    </div>
  )
}

export function AppHeader({ profile, workspace = false, onProjects, onLogout }: {
  profile?: Profile
  workspace?: boolean
  onProjects?: () => void
  onLogout?: () => void
}) {
  if (!profile) return <header className="account-header"><Brand /></header>

  return (
    <header className={workspace ? 'project-header project-header--workspace' : 'project-header'}>
      {!workspace && <Brand compact />}
      <div className="project-header-actions">
        {onProjects && <button type="button" className="header-action" onClick={onProjects}>Проекты</button>}
        <ProfileBadge profile={profile} />
        {onLogout && <button type="button" className="header-action" onClick={onLogout}>Выйти</button>}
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
          aria-describedby={error ? `${id}-error` : undefined}
        />
        {action}
      </div>
      {error && <span className="field-error" id={`${id}-error`} role="alert">{error}</span>}
    </div>
  )
}
