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
      <img
        src={compact ? headerBrandIcon : brandIcon}
        alt=""
        width={compact ? 23 : 27}
        height={compact ? 20 : 24}
        aria-hidden="true"
      />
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

export type HeaderAccountProps = {
  profile?: Profile
  onProjects?: () => void
  onLogout?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
}

export function AppHeader({
  profile,
  workspace = false,
  surface = 'auth',
  rightAction,
  searchSlot,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
}: HeaderAccountProps & {
  workspace?: ReactNode
  surface?: 'auth' | 'page'
  rightAction?: ReactNode
  searchSlot?: ReactNode
}) {
  if (!profile) {
    if (surface === 'page') {
      return (
        <header className="project-header">
          <a className="brand-link" href="/projects"><Brand compact /></a>
          {rightAction ? <div className="project-header-actions">{rightAction}</div> : null}
        </header>
      )
    }
    return <header className="account-header"><Brand /></header>
  }

  return (
    <header className={workspace ? 'project-header project-header--workspace' : 'project-header'}>
      {!workspace && <a className="brand-link" href="/projects"><Brand compact /></a>}
      {typeof workspace !== 'boolean' && workspace}
      <div className="project-header-actions">
        {searchSlot ?? (
          <a className="header-nav-link" href="/search" target={workspace ? '_blank' : undefined} rel="noopener"
            aria-label={workspace ? 'Поиск в новой вкладке' : undefined}>
            <span>Поиск</span>
            {workspace && <ExternalLinkIcon />}
          </a>
        )}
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

export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <a className="support-back-link" href={href}>
      <img src={backIcon} alt="" width={11} height={12} aria-hidden="true" />
      <span>{label}</span>
    </a>
  )
}

export function SupportPageLayout({
  profile,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
  publicAction,
  mainClassName,
  children,
}: HeaderAccountProps & {
  publicAction?: ReactNode
  mainClassName?: string
  children: ReactNode
}) {
  return (
    <div className="project-page">
      <SkipLink />
      <AppHeader
        surface="page"
        profile={profile}
        rightAction={publicAction}
        onProjects={onProjects}
        onLogout={onLogout}
        onProfileChange={onProfileChange}
        onAccountDeleted={onAccountDeleted}
      />
      <main id="main-content" tabIndex={-1} className={mainClassName ? `project-main ${mainClassName}` : 'project-main'}>
        {children}
      </main>
    </div>
  )
}

export function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="project-back" type="button" onClick={onClick}>
      <img src={backIcon} alt="" width={11} height={12} aria-hidden="true" />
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
