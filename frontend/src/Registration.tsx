import { useState, type FormEvent } from 'react'
import { AccountLayout, PasswordField, validAccountEmail } from './AccountLayout'
import { accountApi, type Profile } from './api/mockAccount'
import { errorMessage } from './api/mockStorage'
import type { AuthTokenResponse, RegisterRequest } from './api/types'
import { navigate } from './router'
import { Field, PrimaryButton } from './ui'

type RegistrationValues = Omit<RegisterRequest, 'invite_code'> & { invite_code: string }
type Errors = Partial<Record<keyof RegistrationValues, string>>

function validate({ name, email, password, invite_code }: RegistrationValues): Errors {
  const errors: Errors = {}
  if (!name.trim()) errors.name = 'Введите имя.'
  if (!validAccountEmail(email)) {
    errors.email = 'Введите корректный адрес электронной почты.'
  }
  if (password.length < 8) errors.password = 'Пароль должен содержать минимум 8 символов.'
  if (name.trim().length > 200) errors.name = 'Имя должно содержать не более 200 символов.'
  if (password.length > 128) errors.password = 'Пароль должен содержать не более 128 символов.'
  if (invite_code.trim().length > 128) errors.invite_code = 'Код приглашения должен содержать не более 128 символов.'
  return errors
}

type RegistrationProps = {
  profile: Profile | null
  onComplete: (session: AuthTokenResponse) => void
}

export function Registration({ profile, onComplete }: RegistrationProps) {
  const [values, setValues] = useState<RegistrationValues>(() => ({
    name: profile?.name ?? '',
    email: profile?.email ?? '',
    password: '',
    invite_code: '',
  }))
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const errors = submitted ? validate(values) : {}

  function change(field: keyof RegistrationValues, value: string) {
    setValues(current => ({ ...current, [field]: value }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return

    setSubmitted(true)
    setNotice('')
    const invalidFields = Object.keys(validate(values))
    if (invalidFields.length) {
      document.getElementById(invalidFields[0])?.focus()
      return
    }

    setSaving(true)
    try {
      onComplete(await accountApi.register({ ...values, invite_code: values.invite_code.trim() || null }))
    } catch (error) {
      setNotice(errorMessage(error, 'Не удалось сохранить аккаунт в этом браузере. Попробуйте ещё раз.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AccountLayout title="Создайте аккаунт">
      <form className="registration-form" noValidate onSubmit={submit}>
        <Field id="name" name="name" label="Имя" autoComplete="name" required
          placeholder="Введите имя" value={values.name} error={errors.name}
          onChange={event => change('name', event.target.value)} />
        <Field id="email" name="email" label="Университетская почта" type="email" autoComplete="email" spellCheck={false} required
          placeholder="name@university.ru" value={values.email} error={errors.email}
          onChange={event => change('email', event.target.value)} />
        <PasswordField autoComplete="new-password" minLength={8}
          placeholder="Минимум 8 символов" value={values.password} error={errors.password}
          onChange={event => change('password', event.target.value)} />
        <Field id="invite_code" name="invite_code" label="Код приглашения (если требуется)"
          value={values.invite_code} error={errors.invite_code}
          onChange={event => change('invite_code', event.target.value)} />
        <div className="registration-submit">
          <PrimaryButton type="submit" disabled={saving} aria-busy={saving}>{saving ? 'Создаём…' : 'Зарегистрироваться'}</PrimaryButton>
        </div>
      </form>
      <p className="registration-login">
        Уже есть аккаунт? <a className="text-button" href="/login" onClick={event => {
          event.preventDefault()
          navigate('/login')
        }}>Войти</a>
      </p>
      {notice && <p className="registration-notice" role="alert">{notice}</p>}
    </AccountLayout>
  )
}
