import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AccountLayout, PasswordField, validAccountEmail } from './AccountLayout'
import { accountApi } from './api/account'
import { errorMessage } from './api/client'
import { Field, PrimaryButton } from './ui'
import { LegalLinks, resolvePilotOperator, type PilotOperator } from './Legal'

export function PasswordReset({
  initialEmail,
  operator,
  onBack,
}: {
  initialEmail: string
  operator?: PilotOperator
  onBack: () => void
}) {
  const [email, setEmail] = useState(initialEmail)
  const [codeSent, setCodeSent] = useState(false)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const attempt = useRef<AbortController | null>(null)
  const activeOperator = operator ?? resolvePilotOperator()
  useEffect(() => () => attempt.current?.abort(), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (attempt.current) return
    const address = email.trim().toLowerCase()
    if (!validAccountEmail(address)) {
      setError('Введите корректную электронную почту.')
      return
    }
    const controller = new AbortController()
    attempt.current = controller
    setError('')
    setBusy(true)
    try {
      if (codeSent) {
        await accountApi.resetPassword({ email: address, code, new_password: password }, controller.signal)
        if (!controller.signal.aborted) {
          setDone(true)
          setNotice('Пароль изменён. Войдите с новым паролем.')
        }
      } else {
        await accountApi.requestPasswordReset(address, controller.signal)
        if (!controller.signal.aborted) {
          setCodeSent(true)
          setNotice('Если эта почта подтверждена, на неё придёт код. Он действует 10 минут.')
        }
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorMessage(reason, 'Попробуйте ещё раз.'))
    } finally {
      attempt.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <AccountLayout title="Восстановление пароля">
      {!done && (
        <p className="reset-help">
          {codeSent
            ? 'Код действует 10 минут.'
            : 'Введите подтверждённый адрес почты вашего аккаунта для сброса пароля.'}{' '}
          <a href="/faq">Помощь с доступом</a>
        </p>
      )}
      {!done && <form className="registration-form" onSubmit={submit}>
        <Field id="reset-email" name="email" label="Электронная почта" type="email" autoComplete="email" spellCheck={false}
          aria-describedby="reset-email-hint" value={email} required disabled={busy || codeSent}
          onChange={event => setEmail(event.target.value)} />
        <p className="field-hint" id="reset-email-hint">
          Код отправляется только на подтверждённый адрес почты. Если почта ещё не подтверждена или письмо не пришло, обратитесь к организатору пилота — {activeOperator.contact}.
        </p>
        {codeSent && <>
          <Field id="reset-code" name="code" label="Шестизначный код" inputMode="numeric"
            autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code}
            onChange={event => setCode(event.target.value)} />
          <PasswordField autoComplete="new-password" placeholder="Минимум 8 символов"
            minLength={8} maxLength={128} value={password}
            onChange={event => setPassword(event.target.value)} />
        </>}
        <div className="registration-submit">
          <PrimaryButton type="submit" disabled={busy}>{codeSent ? 'Изменить пароль' : 'Получить код'}</PrimaryButton>
        </div>
        {codeSent && <button className="text-button" type="button" disabled={busy} onClick={() => {
          setCodeSent(false)
          setCode('')
          setPassword('')
          setNotice('')
          setError('')
        }}>Изменить адрес или запросить код повторно</button>}
      </form>}
      {notice && <p className="registration-notice" role="status">{notice}</p>}
      {error && <p className="registration-notice" role="alert">{error}</p>}
      <div className="registration-login"><button className="text-button" type="button" onClick={onBack}>Вернуться ко входу</button></div>
      <LegalLinks />
    </AccountLayout>
  )
}
