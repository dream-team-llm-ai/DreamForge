import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { AccountLayout, PasswordField, validAccountEmail } from './AccountLayout'
import { accountApi } from './api/account'
import { errorMessage } from './api/client'
import type { AuthTokenResponse } from './api/types'
import { navigate } from './router'
import { Field, PrimaryButton } from './ui'

export function Login({ onComplete }: { onComplete: (session: AuthTokenResponse) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const attempt = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => attempt.current?.abort(), [])
  const emailError = validAccountEmail(email) ? undefined : 'Введите корректный адрес электронной почты.'
  const passwordError = password.length >= 1 && password.length <= 128
    ? undefined
    : 'Введите пароль (до 128 символов).'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (attempt.current) return

    setSubmitted(true)
    setNotice('')
    if (emailError || passwordError) {
      document.getElementById(emailError ? 'email' : 'password')?.focus()
      return
    }

    const controller = new AbortController()
    attempt.current = controller
    const isCurrent = () => attempt.current === controller && !controller.signal.aborted
    setSaving(true)
    try {
      const session = await accountApi.login({ email, password }, controller.signal)
      if (isCurrent()) onComplete(session)
    } catch (error) {
      if (isCurrent()) setNotice(errorMessage(error, 'Не удалось войти. Попробуйте ещё раз.'))
    } finally {
      if (attempt.current === controller) {
        attempt.current = null
        if (!controller.signal.aborted) setSaving(false)
      }
    }
  }

  return (
    <AccountLayout title="Войдите в аккаунт">
      <form className="registration-form" noValidate onSubmit={submit}>
        <Field id="email" name="email" label="Университетская почта" type="email" autoComplete="email" spellCheck={false} required
          placeholder="name@university.ru" value={email} error={submitted ? emailError : undefined}
          onChange={event => {
            setEmail(event.target.value)
            setNotice('')
          }} />
        <PasswordField autoComplete="current-password" placeholder="Введите пароль" maxLength={128} value={password}
          error={submitted ? passwordError : undefined}
          onChange={event => {
            setPassword(event.target.value)
            setNotice('')
          }} />
        <div className="registration-submit">
          <PrimaryButton type="submit" disabled={saving} aria-busy={saving}>{saving ? 'Входим…' : 'Войти'}</PrimaryButton>
        </div>
      </form>
      <p className="registration-login">
        Нет аккаунта? <a className="text-button" href="/register" onClick={event => {
          event.preventDefault()
          attempt.current?.abort()
          navigate('/register')
        }}>Зарегистрироваться</a>
      </p>
      {notice && <p className="registration-notice" role="alert">{notice}</p>}
    </AccountLayout>
  )
}
