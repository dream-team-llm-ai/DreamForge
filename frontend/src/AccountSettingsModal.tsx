import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react'
import eyeIcon from '../registration-eye.svg'
import { EmailCodeForm } from './EmailCodeForm'
import { accountApi, type Profile } from './api/account'
import { errorMessage, getAccessToken } from './api/client'
import type { AuthTokenResponse } from './api/types'
import { Field } from './ui'
import { LegalLinks } from './Legal'
import { captureOpener, focusInsideDialog, restoreOpenerFocus } from './dialogFocus'

type SettingsTabId = 'profile' | 'email' | 'password' | 'danger'
const profileTabs = [{ id: 'profile', label: 'Профиль' }, { id: 'password', label: 'Пароль' }] as const

const SAFE_AVATAR_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/

export function AccountAvatar({
  name,
  email,
  avatarUrl,
  size = 'sm',
}: {
  name: string
  email: string
  avatarUrl?: string | null
  size?: 'sm' | 'md' | 'lg'
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const safeAvatarUrl = avatarUrl && SAFE_AVATAR_URL_RE.test(avatarUrl) ? avatarUrl : null
  const showImage = Boolean(safeAvatarUrl && failedUrl !== safeAvatarUrl)
  const initial = (Array.from(name.trim())[0] ?? Array.from(email.trim())[0] ?? 'П').toLocaleUpperCase('ru')

  return (
    <span className={`account-avatar account-avatar--${size}`} aria-hidden="true">
      {showImage ? (
        <img src={safeAvatarUrl ?? undefined} alt="" onError={() => setFailedUrl(safeAvatarUrl)} />
      ) : (
        initial
      )}
    </span>
  )
}

function ModalPasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  disabled,
  error,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: string
  disabled?: boolean
  error?: string
}) {
  const [visible, setVisible] = useState(false)
  return (
    <Field
      id={id}
      name={id}
      label={label}
      type={visible ? 'text' : 'password'}
      autoComplete={autoComplete}
      required
      disabled={disabled}
      value={value}
      error={error}
      onChange={event => onChange(event.target.value)}
      action={
        <button
          className={visible ? 'field-action field-action--password-visible' : 'field-action'}
          type="button"
          disabled={disabled}
          aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
          onClick={() => setVisible(current => !current)}
        >
          <img src={eyeIcon} alt="" aria-hidden="true" />
        </button>
      }
    />
  )
}

function AccountSettingsContent({
  profile,
  onClose,
  onBusyChange,
  onProfileChange,
  onAccountDeleted,
}: {
  profile: Profile
  onClose: () => void
  onBusyChange: (busy: boolean) => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
}) {
  const tabs = [
    ...profileTabs,
    ...(profile.email_codes_enabled ? [{ id: 'email', label: 'Почта' } as const] : []),
    ...(profile.is_admin ? [] : [{ id: 'danger', label: 'Удаление аккаунта' } as const]),
  ]

  const [activeTab, setActiveTab] = useState<SettingsTabId>(tabs[0]?.id ?? 'profile')
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [name, setName] = useState(profile.name)
  const [email, setEmail] = useState(profile.email)
  const [username, setUsername] = useState(profile.username ?? '')
  const [profilePassword, setProfilePassword] = useState('')
  const [avatarDraft, setAvatarDraft] = useState<string | null>(profile.avatar_url ?? null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [profileNotice, setProfileNotice] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailNotice, setEmailNotice] = useState('')
  const [emailChanging, setEmailChanging] = useState(false)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [passwordNotice, setPasswordNotice] = useState('')

  const [deletePassword, setDeletePassword] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const anyBusy = avatarBusy || profileBusy || passwordBusy || deleteBusy || emailBusy
  const mountedRef = useRef(true)
  const profileIdRef = useRef(profile.id)
  profileIdRef.current = profile.id

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    onBusyChange(anyBusy)
    return () => onBusyChange(false)
  }, [anyBusy, onBusyChange])

  const identityChanged = (!profile.email_codes_enabled && email.trim().toLowerCase() !== profile.email) ||
    username.trim().toLowerCase() !== (profile.username ?? '')

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = tabs.findIndex(tab => tab.id === activeTab)
    if (currentIndex === -1) return
    let nextIndex = -1
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = tabs.length - 1
    if (nextIndex === -1) return
    event.preventDefault()
    setActiveTab(tabs[nextIndex].id)
    tabRefs.current[nextIndex]?.focus()
  }

  async function handleAvatarSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || anyBusy) return
    setAvatarBusy(true)
    setProfileError('')
    setProfileNotice('')
    try {
      const { fileToAvatarDataUrl } = await import('./avatarCrop')
      const dataUrl = await fileToAvatarDataUrl(file)
      setAvatarDraft(dataUrl)
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'Не удалось загрузить изображение.')
    } finally {
      setAvatarBusy(false)
    }
  }

  async function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (anyBusy) return
    const trimmed = name.trim()
    if (trimmed.length < 1 || trimmed.length > 200) {
      setProfileError('Имя должно содержать от 1 до 200 символов.')
      return
    }
    const requestUserId = profile.id
    const requestToken = getAccessToken()
    setProfileBusy(true)
    setProfileError('')
    setProfileNotice('')
    try {
      const updated = await accountApi.updateProfile({
        name: trimmed, avatar_url: avatarDraft,
        ...(identityChanged ? {
          ...(!profile.email_codes_enabled ? { email: email.trim() } : {}),
          username: username.trim().toLowerCase() || null,
          current_password: profilePassword,
        } : {}),
      }, { expectedUserId: requestUserId, expectedToken: requestToken })
      if (
        !mountedRef.current ||
        profileIdRef.current !== requestUserId ||
        updated.user.id !== requestUserId ||
        getAccessToken() !== updated.access_token
      ) {
        return
      }
      setName(updated.user.name)
      setEmail(updated.user.email)
      setUsername(updated.user.username ?? '')
      setProfilePassword('')
      onProfileChange?.(updated)
      setProfileNotice('Профиль обновлён.')
    } catch (error) {
      if (mountedRef.current && profileIdRef.current === requestUserId) {
        setProfileError(errorMessage(error, 'Не удалось сохранить профиль.'))
      }
    } finally {
      if (mountedRef.current) setProfileBusy(false)
    }
  }

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (anyBusy) return
    if (!currentPassword) {
      setPasswordError('Введите текущий пароль.')
      return
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      setPasswordError('Новый пароль должен содержать от 8 до 128 символов.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Новые пароли не совпадают.')
      return
    }
    const requestUserId = profile.id
    const requestToken = getAccessToken()
    setPasswordBusy(true)
    setPasswordError('')
    setPasswordNotice('')
    try {
      const updated = await accountApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      }, { expectedUserId: requestUserId, expectedToken: requestToken })
      if (
        !mountedRef.current ||
        profileIdRef.current !== requestUserId ||
        updated.user.id !== requestUserId ||
        getAccessToken() !== updated.access_token
      ) {
        return
      }
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      onProfileChange?.(updated)
      setPasswordNotice('Пароль обновлён.')
    } catch (error) {
      if (mountedRef.current && profileIdRef.current === requestUserId) {
        setPasswordError(errorMessage(error, 'Не удалось изменить пароль.'))
      }
    } finally {
      if (mountedRef.current) setPasswordBusy(false)
    }
  }

  async function handleDeleteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (anyBusy || !confirmed || !deletePassword) return
    const requestUserId = profile.id
    const requestToken = getAccessToken()
    setDeleteBusy(true)
    setDeleteError('')
    try {
      await accountApi.deleteAccount({ current_password: deletePassword })
      if (
        !mountedRef.current ||
        profileIdRef.current !== requestUserId ||
        !requestToken ||
        getAccessToken() !== requestToken
      ) {
        return
      }
      onClose()
      onAccountDeleted?.()
    } catch (error) {
      if (mountedRef.current && profileIdRef.current === requestUserId) {
        setDeleteError(errorMessage(error, 'Не удалось удалить аккаунт.'))
      }
    } finally {
      if (mountedRef.current) setDeleteBusy(false)
    }
  }

  return (
    <>
      <header className="account-settings-header">
        <h2 id="account-settings-title">Настройки аккаунта</h2>
        <button
          type="button"
          className="account-settings-close"
          aria-label="Закрыть настройки аккаунта"
          disabled={anyBusy}
          onClick={onClose}
        >
          ✕
        </button>
      </header>

      <div className="account-settings-tabs" role="tablist" aria-label="Разделы настроек" onKeyDown={handleTabKeyDown}>
        {tabs.map((tab, index) => {
          const selected = tab.id === activeTab
          return (
            <button
              key={tab.id}
              ref={node => { tabRefs.current[index] = node }}
              id={`account-tab-${tab.id}`}
              type="button"
              role="tab"
              className={selected ? 'account-settings-tab account-settings-tab--active' : 'account-settings-tab'}
              aria-selected={selected}
              aria-controls={`account-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      <div className="account-settings-body">
        {activeTab === 'profile' && (
          <div id="account-panel-profile" role="tabpanel" aria-labelledby="account-tab-profile">
            <form className="account-settings-form" onSubmit={handleProfileSubmit} noValidate>
                <div className="account-avatar-editor">
                  <AccountAvatar name={name || profile.name} email={profile.email} avatarUrl={avatarDraft} size="lg" />
                  <div className="account-avatar-controls">
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="account-file-input"
                      accept="image/png,image/jpeg,image/webp"
                      aria-label="Загрузить изображение аватара"
                      disabled={anyBusy}
                      onChange={handleAvatarSelect}
                    />
                    <div className="account-avatar-actions">
                      <button
                        type="button"
                        className="account-btn account-btn--secondary"
                        disabled={anyBusy}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {avatarBusy ? 'Обработка…' : 'Выбрать фото'}
                      </button>
                      <button
                        type="button"
                        className="account-btn account-btn--ghost"
                        disabled={anyBusy || !avatarDraft}
                        onClick={() => {
                          setAvatarDraft(null)
                          setProfileError('')
                          setProfileNotice('')
                        }}
                      >
                        Убрать фото
                      </button>
                    </div>
                    <p className="account-settings-hint">PNG, JPEG или WebP до 5 МБ (обрезка 128×128).</p>
                  </div>
                </div>

                <Field
                  id="account-profile-name"
                  name="name"
                  label="Имя"
                  type="text"
                  maxLength={200}
                  required
                  disabled={anyBusy}
                  value={name}
                  onChange={event => {
                    setName(event.target.value)
                    setProfileError('')
                    setProfileNotice('')
                  }}
                />
              {!profile.email_codes_enabled && <Field id="account-profile-email" name="email" label="Электронная почта" type="email" required
                disabled={anyBusy} value={email} onChange={event => setEmail(event.target.value)} />}
              <Field id="account-profile-username" name="username" label="Логин" autoComplete="username" maxLength={32}
                disabled={anyBusy} value={username} onChange={event => setUsername(event.target.value)} />
              {identityChanged && <ModalPasswordField id="account-identity-password" label="Текущий пароль для подтверждения"
                value={profilePassword} onChange={setProfilePassword} autoComplete="current-password" disabled={anyBusy} />}
              <div className="account-legal-section">
                <p className="account-legal-label">Документы сервиса</p>
                <LegalLinks />
              </div>

              {profileError && <p className="field-error" role="alert">{profileError}</p>}
              {profileNotice && <p className="account-settings-notice" role="status">{profileNotice}</p>}

              <div className="account-settings-footer">
                <button type="submit" className="account-btn account-btn--primary" disabled={anyBusy}>
                  {profileBusy ? 'Сохранение…' : 'Сохранить'}
                </button>
              </div>
            </form>
          </div>
        )}

        {activeTab === 'email' && (
          <div id="account-panel-email" role="tabpanel" aria-labelledby="account-tab-email">
            <p>{profile.email} · {profile.email_verified ? 'Подтверждена' : 'Ожидает подтверждения'}</p>
            {!emailChanging && !profile.email_verified && <EmailCodeForm address={profile.email}
              onBusyChange={setEmailBusy} onComplete={updated => {
                if (
                  !mountedRef.current ||
                  profileIdRef.current !== profile.id ||
                  updated.user.id !== profile.id ||
                  getAccessToken() !== updated.access_token
                ) {
                  return
                }
                onProfileChange?.(updated)
                setEmailNotice('Почта подтверждена.')
              }} />}
            {emailChanging && <EmailCodeForm key={profile.email} address={profile.email} change
              onBusyChange={setEmailBusy} onComplete={updated => {
                if (
                  !mountedRef.current ||
                  profileIdRef.current !== profile.id ||
                  updated.user.id !== profile.id ||
                  getAccessToken() !== updated.access_token
                ) {
                  return
                }
                setEmail(updated.user.email)
                onProfileChange?.(updated)
                setEmailChanging(false)
                setEmailNotice('Новая почта подтверждена.')
              }} />}
            <button type="button" className="text-button" disabled={emailBusy} onClick={() => {
              setEmailNotice('')
              setEmailChanging(value => !value)
            }}>{emailChanging ? 'Отменить смену почты' : 'Изменить адрес'}</button>
            {emailNotice && <p className="account-settings-notice" role="status">{emailNotice}</p>}
          </div>
        )}

        {activeTab === 'password' && (
          <div id="account-panel-password" role="tabpanel" aria-labelledby="account-tab-password">
            <form className="account-settings-form" onSubmit={handlePasswordSubmit} noValidate>
              <ModalPasswordField
                id="account-current-password"
                label="Текущий пароль"
                value={currentPassword}
                autoComplete="current-password"
                disabled={anyBusy}
                onChange={value => {
                  setCurrentPassword(value)
                  setPasswordError('')
                  setPasswordNotice('')
                }}
              />
              <ModalPasswordField
                id="account-new-password"
                label="Новый пароль"
                value={newPassword}
                autoComplete="new-password"
                disabled={anyBusy}
                onChange={value => {
                  setNewPassword(value)
                  setPasswordError('')
                  setPasswordNotice('')
                }}
              />
              <ModalPasswordField
                id="account-confirm-password"
                label="Подтвердите новый пароль"
                value={confirmPassword}
                autoComplete="new-password"
                disabled={anyBusy}
                onChange={value => {
                  setConfirmPassword(value)
                  setPasswordError('')
                  setPasswordNotice('')
                }}
              />

              {passwordError && <p className="field-error" role="alert">{passwordError}</p>}
              {passwordNotice && <p className="account-settings-notice" role="status">{passwordNotice}</p>}

              <div className="account-settings-footer">
                <button type="submit" className="account-btn account-btn--primary" disabled={anyBusy}>
                  {passwordBusy ? 'Обновление…' : 'Изменить пароль'}
                </button>
              </div>
            </form>
          </div>
        )}

        {activeTab === 'danger' && (
          <div id="account-panel-danger" role="tabpanel" aria-labelledby="account-tab-danger">
            <form className="account-settings-form" onSubmit={handleDeleteSubmit} noValidate>
              <div className="account-danger-box">
                <strong>Необратимое удаление аккаунта</strong>
                <p>
                  Личные проекты, где вы являетесь единственным участником, будут удалены безвозвратно вместе со всеми
                  материалами. В общих проектах с командой права владельца перейдут другому участнику.
                </p>
              </div>

              <ModalPasswordField
                id="account-delete-password"
                label="Текущий пароль"
                value={deletePassword}
                autoComplete="current-password"
                disabled={anyBusy}
                onChange={value => {
                  setDeletePassword(value)
                  setDeleteError('')
                }}
              />

              <label className="onboarding-checkbox account-confirm-checkbox">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={anyBusy}
                  onChange={event => {
                    setConfirmed(event.target.checked)
                    setDeleteError('')
                  }}
                />
                <span>Я понимаю, что это действие необратимо</span>
              </label>

              {deleteError && <p className="field-error" role="alert">{deleteError}</p>}

              <div className="account-settings-footer">
                <button
                  type="submit"
                  className="account-btn account-btn--danger"
                  disabled={anyBusy || !confirmed || !deletePassword}
                >
                  {deleteBusy ? 'Удаление…' : 'Удалить аккаунт'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </>
  )
}

export interface AccountSettingsModalProps {
  open: boolean
  profile: Profile
  onClose: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
}

export function AccountSettingsModal({
  open,
  profile,
  onClose,
  onProfileChange,
  onAccountDeleted,
}: AccountSettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const busyRef = useRef(false)
  const handleBusyChange = useRef((busy: boolean) => {
    busyRef.current = busy
  }).current

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      openerRef.current = captureOpener()
      dialog.showModal()
      const focusClose = () => focusInsideDialog(dialog, dialog.querySelector<HTMLElement>('.account-settings-close'))
      if (typeof requestAnimationFrame === 'function') {
        const frame = requestAnimationFrame(focusClose)
        return () => cancelAnimationFrame(frame)
      }
      focusClose()
    } else if (!open && dialog.open) {
      dialog.close()
      restoreOpenerFocus(openerRef.current)
      openerRef.current = null
    }
  }, [open])

  return (
    <dialog
      ref={dialogRef}
      className="account-settings-dialog"
      aria-labelledby="account-settings-title"
      onCancel={event => {
        event.preventDefault()
        if (!busyRef.current) onClose()
      }}
      onClick={event => {
        if (event.target === dialogRef.current && !busyRef.current) onClose()
      }}
    >
      {open && (
        <AccountSettingsContent
          key={profile.id}
          profile={profile}
          onClose={onClose}
          onBusyChange={handleBusyChange}
          onProfileChange={onProfileChange}
          onAccountDeleted={onAccountDeleted}
        />
      )}
    </dialog>
  )
}
