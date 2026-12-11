import { useState, type FormEvent } from 'react'
import { AccountLayout, PasswordField, validAccountEmail } from './AccountLayout'
import { accountApi, type Profile } from './api/mockAccount'
import { navigate } from './router'
import { Field, PrimaryButton } from './ui'

type RegistrationValues = Profile & { password: string }
type Errors = Partial<Record<keyof RegistrationValues, string>>

function validate({ name, email, password }: RegistrationValues): Errors {
  const errors: Errors = {}
  if (!name.trim()) errors.name = 'Введите имя.'
  if (!validAccountEmail(email)) {
    errors.email = 'Введите корректный адрес электронной почты.'
  }
  if (password.length < 8) errors.password = 'Пароль должен содержать минимум 8 символов.'
  return errors
}

type RegistrationProps = {
  profile: Profile | null
  onComplete: (profile: Profile) => void
}

export function Registration({ profile, onComplete }: RegistrationProps) {
  const [values, setValues] = useState<RegistrationValues>(() => ({
    name: profile?.name ?? '',
    email: profile?.email ?? '',
    password: '',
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
      const profile = await accountApi.register({ name: values.name, email: values.email })
      onComplete(profile)
    } catch {
      setNotice('Не удалось сохранить аккаунт в этом браузере. Попробуйте ещё раз.')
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
