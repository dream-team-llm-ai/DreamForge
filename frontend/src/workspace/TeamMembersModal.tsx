import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  MAX_PROJECT_MEMBERS,
  MEMBER_ROLE_LABELS,
  RECOMMENDED_TEAM_MIN,
  createMockMember,
} from '../api/mockMembers'
import type { ProjectMemberOut } from '../api/types'
import { IconButton } from './Icon'
import './teamMembers.css'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function TeamMembersModal({
  open,
  projectName,
  members,
  onChangeMembers,
  onClose,
  error,
}: {
  open: boolean
  projectName: string
  members: ProjectMemberOut[]
  onChangeMembers: (next: ProjectMemberOut[]) => void
  onClose: () => void
  error?: boolean
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const emailInputRef = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [formError, setFormError] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      setEmail('')
      setFormError('')
      dialog.showModal()
      requestAnimationFrame(() => emailInputRef.current?.focus())
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const atLimit = members.length >= MAX_PROJECT_MEMBERS

  function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (atLimit) {
      setFormError(`Достигнут лимит команды: максимум ${MAX_PROJECT_MEMBERS} участников.`)
      return
    }
    const normalized = email.trim().toLowerCase()
    if (!EMAIL_RE.test(normalized)) {
      setFormError('Введите корректный email зарегистрированного участника.')
      emailInputRef.current?.focus()
      return
    }
    if (members.some(member => member.email.toLowerCase() === normalized)) {
      setFormError('Пользователь с таким email уже состоит в проекте.')
      emailInputRef.current?.focus()
      return
    }
    setFormError('')
    onChangeMembers([...members, createMockMember(normalized)])
    setEmail('')
  }

  function handleRemove(userId: string) {
    const target = members.find(member => member.user_id === userId)
    if (!target || target.role === 'owner') return
    setFormError('')
    onChangeMembers(members.filter(member => member.user_id !== userId))
  }

  return (
    <dialog
      ref={dialogRef}
      className="team-modal"
      aria-labelledby="team-modal-title"
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onClick={event => {
        if (event.target === dialogRef.current) onClose()
      }}
    >
      <div className="team-modal-body">
        <header className="team-modal-header">
          <div className="team-modal-title-group">
            <h2 id="team-modal-title">Команда проекта</h2>
            <span
              className={atLimit ? 'team-limit-pill team-limit-pill--full' : 'team-limit-pill'}
              title={`Рекомендуемый размер команды: ${RECOMMENDED_TEAM_MIN}–${MAX_PROJECT_MEMBERS} участников`}
            >
              {members.length} / {MAX_PROJECT_MEMBERS} чел.
            </span>
          </div>
          <IconButton icon="close" label="Закрыть окно команды" onClick={onClose} />
        </header>

        <p className="team-modal-hint">
          Проект «{projectName}»: рекомендуется {RECOMMENDED_TEAM_MIN}–{MAX_PROJECT_MEMBERS}{' '}
          участников. Новые участники получают доступ ко всем артефактам и бэклогу.
        </p>

        <form className="team-add-form" onSubmit={handleAdd} noValidate>
          <input
            ref={emailInputRef}
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            className="team-add-input"
            aria-label="Email участника"
            aria-invalid={Boolean(formError)}
            aria-describedby={formError ? 'team-form-error' : undefined}
            placeholder="teammate@urfu.ru"
            disabled={atLimit}
            value={email}
            onChange={event => {
              setFormError('')
              setEmail(event.target.value)
            }}
          />
          <button type="submit" className="team-add-btn" disabled={atLimit}>
            Добавить
          </button>
        </form>

        {atLimit && (
          <p className="team-limit-notice" role="status">
            Достигнут лимит команды: в одном проекте не может быть больше {MAX_PROJECT_MEMBERS}{' '}
            участников.
          </p>
        )}

        {formError && (
          <p id="team-form-error" className="field-error" role="alert">
            {formError}
          </p>
        )}

        <ul className="team-list" aria-label="Список участников проекта">
          {members.map(member => (
            <li key={member.user_id} className="team-member-row">
              <span className="team-member-avatar" aria-hidden="true">
                {(member.name.trim()[0] ?? member.email[0] ?? 'У').toUpperCase()}
              </span>
              <div className="team-member-copy">
                <strong>{member.name}</strong>
                <small>{member.email}</small>
              </div>
              <span
                className={
                  member.role === 'owner'
                    ? 'team-role-pill team-role-pill--owner'
                    : 'team-role-pill'
                }
              >
                {MEMBER_ROLE_LABELS[member.role]}
              </span>
              {member.role === 'member' ? (
                <button
                  type="button"
                  className="team-remove-btn"
                  aria-label={`Удалить участника ${member.name}`}
                  onClick={() => handleRemove(member.user_id)}
                >
                  Удалить
                </button>
              ) : (
                <span className="team-owner-lock" title="Владелец не может покинуть проект">
                  Закреплён
                </span>
              )}
            </li>
          ))}
        </ul>

        {error && (
          <p className="field-error" role="alert">
            Не удалось сохранить состав команды в этом браузере.
          </p>
        )}
      </div>
    </dialog>
  )
}
