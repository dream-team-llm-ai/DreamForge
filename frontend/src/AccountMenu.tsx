import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Profile } from './api/account'
import { ExternalLinkIcon } from './ExternalLinkIcon'
import type { AuthTokenResponse } from './api/types'
import { AccountAvatar, AccountSettingsModal } from './AccountSettingsModal'
import './accountMenu.css'

export interface AccountMenuProps {
  profile: Profile
  onProjects?: () => void
  onLogout?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
}

export function AccountMenu({
  profile,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target
      if (target instanceof Node && containerRef.current?.contains(target)) return
      setOpen(false)
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('pointerdown', handlePointerDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [open])

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    if (!open) {
      setOpen(true)
      requestAnimationFrame(() => {
        menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
      })
      return
    }
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
      return
    }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'))
    if (items.length === 0) return

    event.preventDefault()
    const activeIndex = items.findIndex(item => item === document.activeElement)
    if (event.key === 'Home') {
      items[0]?.focus()
      return
    }
    if (event.key === 'End') {
      items[items.length - 1]?.focus()
      return
    }
    const delta = event.key === 'ArrowDown' ? 1 : -1
    const nextIndex = activeIndex === -1
      ? (delta > 0 ? 0 : items.length - 1)
      : (activeIndex + delta + items.length) % items.length
    items[nextIndex]?.focus()
  }

  return (
    <div ref={containerRef} className="account-menu">
      <button
        ref={triggerRef}
        type="button"
        className="account-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="account-menu-popover"
        onClick={() => setOpen(current => !current)}
        onKeyDown={handleTriggerKeyDown}
      >
        <AccountAvatar name={profile.name} email={profile.email} avatarUrl={profile.avatar_url} size="sm" />
        <span className="account-menu-name" title={profile.name}>{profile.name}</span>
        <svg className="account-menu-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div
          ref={menuRef}
          id="account-menu-popover"
          className="account-menu-popover"
          role="menu"
          aria-label="Меню аккаунта"
          onKeyDown={handleMenuKeyDown}
        >
          <div className="account-menu-summary">
            <AccountAvatar name={profile.name} email={profile.email} avatarUrl={profile.avatar_url} size="md" />
            <div className="account-menu-summary-copy">
              <strong title={profile.name}>{profile.name}</strong>
              <small title={profile.email}>{profile.email}</small>
            </div>
          </div>

          <div className="account-menu-items">
              <button
                type="button"
                role="menuitem"
                className="account-menu-item"
                onClick={() => {
                  setOpen(false)
                  setSettingsOpen(true)
                }}
              >
                Настройки аккаунта
              </button>
            {profile.is_admin && <a className="account-menu-item" role="menuitem" href="/admin">Администрирование</a>}
            <a className="account-menu-item" role="menuitem" href="/notifications" target="_blank" rel="noopener"
              aria-label="Уведомления в новой вкладке" onClick={() => setOpen(false)}>Уведомления <ExternalLinkIcon /></a>
            <a className="account-menu-item" role="menuitem" href="/faq" target="_blank" rel="noopener"
              aria-label="FAQ в новой вкладке" onClick={() => setOpen(false)}>FAQ <ExternalLinkIcon /></a>

            {onProjects && (
              <button
                type="button"
                role="menuitem"
                className="account-menu-item"
                onClick={() => {
                  setOpen(false)
                  onProjects()
                }}
              >
                Мои проекты
              </button>
            )}

            {onLogout && (
              <>
                <div className="account-menu-divider" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  className="account-menu-item account-menu-item--danger"
                  onClick={() => {
                    setOpen(false)
                    onLogout()
                  }}
                >
                  Выйти
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <AccountSettingsModal
        open={settingsOpen}
        profile={profile}
        onClose={() => {
          setSettingsOpen(false)
          requestAnimationFrame(() => triggerRef.current?.focus())
        }}
        onProfileChange={onProfileChange}
        onAccountDeleted={onAccountDeleted}
      />
    </div>
  )
}
