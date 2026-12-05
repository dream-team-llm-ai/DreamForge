import { useState, type FormEvent } from 'react'
import eyeIcon from '../registration-eye.svg'
import { accountApi, type Profile } from './api/mockAccount'
import { Brand, Field, PrimaryButton } from './ui'

type RegistrationValues = Profile & { password: string }
type Errors = Partial<Record<keyof RegistrationValues, string>>

function validate({ name, email, password }: RegistrationValues): Errors {
  const errors: Errors = {}
  if (!name.trim()) errors.name = 'Введите имя.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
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
  const [visible, setVisible] = useState(false)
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
    <div className="registration">
      <aside className="intro">
        <Brand />
        <div className="intro-copy">
          <h1>От идеи до продукта вместе с ИИ-тренером</h1>
          <p>Находите идеи, исследуйте потребности пользователей и планируйте разработку с помощью ИИ-наставника.</p>
        </div>
      </aside>
      <main className="registration-main">
        <div className="registration-content">
          <h2>Создайте аккаунт</h2>
          <form className="registration-form" noValidate onSubmit={submit}>
            <Field id="name" label="Имя" autoComplete="name" required
              placeholder="Введите имя" value={values.name} error={errors.name}
              onChange={event => change('name', event.target.value)} />
            <Field id="email" label="Университетская почта" type="email" autoComplete="email" required
              placeholder="name@university.ru" value={values.email} error={errors.email}
              onChange={event => change('email', event.target.value)} />
            <Field id="password" label="Пароль" type={visible ? 'text' : 'password'}
              autoComplete="new-password" minLength={8} required
              placeholder="Минимум 8 символов" value={values.password} error={errors.password}
              onChange={event => change('password', event.target.value)}
              action={
                <button className={visible ? 'field-action field-action--password-visible' : 'field-action'} type="button"
                  aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
                  onClick={() => setVisible(current => !current)}>
                  <img src={eyeIcon} alt="" />
                </button>
              } />
            <div className="registration-submit">
              <PrimaryButton type="submit" disabled={saving}>Зарегистрироваться</PrimaryButton>
            </div>
          </form>
          <p className="registration-login">
            Уже есть аккаунт?{' '}
            <button type="button" className="text-button" onClick={() => {
              if (profile) {
                onComplete(profile)
              } else {
                setNotice('Вход недоступен на этапе регистрации.')
              }
            }}>Войти</button>
          </p>
          {notice && <p className="registration-notice" role="status">{notice}</p>}
        </div>
      </main>
    </div>
  )
}
