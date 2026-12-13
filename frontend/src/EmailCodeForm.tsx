import { useState, type FormEvent } from 'react'
import { PasswordField } from './AccountLayout'
import { accountApi } from './api/account'
import { errorMessage } from './api/client'
import type { AuthTokenResponse } from './api/types'
import { Field, PrimaryButton } from './ui'

export function EmailCodeForm({ address, change = false, onComplete, onBusyChange }: {
  address: string
  change?: boolean
  onComplete: (session: AuthTokenResponse) => void
  onBusyChange?: (busy: boolean) => void
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const kind = change ? 'email-change' : 'email-verification'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    onBusyChange?.(true)
    setError('')
    try {
      if (sent) {
        onComplete(await accountApi.confirmEmailCode(code, change))
      } else {
        await accountApi.requestEmailCode(change ? { email: email.trim(), current_password: password } : undefined)
        setPassword('')
        setSent(true)
      }
    } catch (reason) {
      setError(errorMessage(reason, 'Не удалось подтвердить адрес. Попробуйте ещё раз.'))
    } finally {
      setBusy(false)
      onBusyChange?.(false)
    }
  }

  return (
    <form className="account-settings-form" onSubmit={submit} aria-labelledby={`${kind}-title`}>
      <h3 id={`${kind}-title`}>{change ? 'Смена почты' : 'Подтверждение почты'}</h3>
      {change && !sent && <>
        <Field id="change-email" label="Новая почта" type="email" autoComplete="email" required
          value={email} onChange={event => setEmail(event.target.value)} />
        <PasswordField id="change-email-password" autoComplete="current-password"
          placeholder="Текущий пароль" maxLength={128} value={password}
          onChange={event => setPassword(event.target.value)} />
      </>}
      {sent ? <>
        <p role="status">Введите код из письма на {change ? email : address}. Код действует 10 минут.</p>
        <Field id={`${kind}-code`} label="Шестизначный код" inputMode="numeric"
          autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code}
          onChange={event => setCode(event.target.value)} />
      </> : !change && <p>Подтвердите {address}, чтобы восстанавливать пароль по почте.</p>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <PrimaryButton type="submit" disabled={busy}>{sent ? 'Подтвердить' : 'Отправить код'}</PrimaryButton>
      {sent && <button className="text-button" type="button" disabled={busy} onClick={() => {
        setSent(false)
        setCode('')
        setError('')
      }}>Запросить код повторно</button>}
    </form>
  )
}
