import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { AccountLayout, PasswordField, validAccountEmail } from './AccountLayout'
import { EmailCodeForm } from './EmailCodeForm'
import { ExternalLinkIcon } from './ExternalLinkIcon'
import { LegalLinks, PILOT_DOCUMENT_VERSION } from './Legal'
import { accountApi, type Profile } from './api/account'
import { errorMessage } from './api/client'
import type { AuthTokenResponse, RegisterRequest } from './api/types'
import { navigate } from './router'
import { Field, PrimaryButton } from './ui'

type RegistrationValues = Omit<RegisterRequest, 'invite_code' | 'terms_version' | 'privacy_version'>
type Errors = Partial<Record<keyof RegistrationValues, string>>

function parseAllowedEmailDomains(
  env: { VITE_ALLOWED_EMAIL_DOMAINS?: string } = import.meta.env ?? {},
): string[] {
  return (env.VITE_ALLOWED_EMAIL_DOMAINS ?? '')
    .split(',')
    .map(item => item.trim().toLowerCase().replace(/^@+/, ''))
    .filter(Boolean)
}

/** Формирует подсказку о допустимых почтовых адресах для регистрации в текущем пилоте. */
export function formatRegistrationEmailHint(
  env: { VITE_ALLOWED_EMAIL_DOMAINS?: string } = import.meta.env ?? {},
): string {
  const domains = parseAllowedEmailDomains(env)
  if (domains.length > 0) {
    return `Для текущего пилота подходят адреса в доменах: ${domains.map(domain => `@${domain}`).join(', ')}. Почта нужна для подтверждения аккаунта и восстановления доступа.`
  }
  return 'В текущем пилоте подойдёт университетская или личная почта с доступом к письмам — она нужна для подтверждения аккаунта и восстановления пароля.'
}

/** Формирует пример email в placeholder поля регистрации по активным доменам пилота. */
export function formatRegistrationEmailPlaceholder(
  env: { VITE_ALLOWED_EMAIL_DOMAINS?: string } = import.meta.env ?? {},
): string {
  const domains = parseAllowedEmailDomains(env)
  return domains.length > 0 ? `name@${domains[0]}` : 'name@urfu.ru или личная почта'
}

function validate({ name, email, password }: RegistrationValues): Errors {
  const errors: Errors = {}
  if (!name.trim()) errors.name = 'Введите имя.'
  if (!validAccountEmail(email)) {
    errors.email = 'Введите корректный адрес электронной почты.'
  }
  if (password.length < 8) errors.password = 'Пароль должен содержать минимум 8 символов.'
  if (name.trim().length > 200) errors.name = 'Имя должно содержать не более 200 символов.'
  if (password.length > 128) errors.password = 'Пароль должен содержать не более 128 символов.'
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
  }))
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [privacyAccepted, setPrivacyAccepted] = useState(false)
  const [created, setCreated] = useState<AuthTokenResponse | null>(null)
  const [verifying, setVerifying] = useState(false)
  const attempt = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => attempt.current?.abort(), [])
  const errors = submitted ? validate(values) : {}
  const emailHint = formatRegistrationEmailHint()
  const emailPlaceholder = formatRegistrationEmailPlaceholder()

  function change(field: keyof RegistrationValues, value: string) {
    setValues(current => ({ ...current, [field]: value }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (attempt.current) return

    setSubmitted(true)
    setNotice('')
    const invalidFields = Object.keys(validate(values))
    if (invalidFields.length) {
      document.getElementById(invalidFields[0])?.focus()
      return
    }
    if (!termsAccepted || !privacyAccepted) {
      setNotice('Подтвердите соглашение и согласие на обработку данных отдельно.')
      return
    }

    const controller = new AbortController()
    attempt.current = controller
    const isCurrent = () => attempt.current === controller && !controller.signal.aborted
    setSaving(true)
    try {
      const session = await accountApi.register({
        ...values,
        terms_version: PILOT_DOCUMENT_VERSION, privacy_version: PILOT_DOCUMENT_VERSION,
      }, controller.signal)
      if (isCurrent()) {
        if (session.user.email_codes_enabled) {
          setCreated(session)
          change('password', '')
        } else onComplete(session)
      }
    } catch (error) {
      if (isCurrent()) setNotice(errorMessage(error, 'Не удалось создать аккаунт. Попробуйте ещё раз.'))
    } finally {
      if (attempt.current === controller) {
        attempt.current = null
        if (!controller.signal.aborted) setSaving(false)
      }
    }
  }

  if (created) return (
    <AccountLayout title="Аккаунт создан">
      <EmailCodeForm address={created.user.email} onBusyChange={setVerifying} onComplete={onComplete} />
      <div className="registration-login">
        <button className="text-button" type="button" disabled={verifying} onClick={() => onComplete(created)}>
          Подтвердить позже в настройках
        </button>
      </div>
      <LegalLinks />
    </AccountLayout>
  )

  return (
    <AccountLayout title="Создайте аккаунт">
      <form className="registration-form" noValidate onSubmit={submit}>
        <Field id="name" name="name" label="Имя" autoComplete="name" required
          placeholder="Введите имя" value={values.name} error={errors.name}
          onChange={event => change('name', event.target.value)} />
        <Field id="email" name="email" label="Почта для аккаунта" type="email" autoComplete="email" spellCheck={false} required
          aria-describedby="registration-email-hint"
          placeholder={emailPlaceholder} value={values.email} error={errors.email}
          onChange={event => change('email', event.target.value)} />
        <p className="field-hint" id="registration-email-hint">{emailHint}</p>
        <PasswordField autoComplete="new-password" minLength={8}
          placeholder="Минимум 8 символов" value={values.password} error={errors.password}
          onChange={event => change('password', event.target.value)} />
        <label className="legal-choice"><input type="checkbox" checked={termsAccepted}
          onChange={event => setTermsAccepted(event.target.checked)} /> <span>Принимаю <a href="/terms?from=registration" target="_blank" rel="noreferrer">условия учебного пилота <ExternalLinkIcon /></a></span></label>
        <label className="legal-choice"><input type="checkbox" checked={privacyAccepted}
          onChange={event => setPrivacyAccepted(event.target.checked)} /> <span>Согласен на <a href="/consent?from=registration" target="_blank" rel="noreferrer">обработку данных для учебного пилота <ExternalLinkIcon /></a></span></label>
        <div className="registration-submit">
          <PrimaryButton type="submit" disabled={saving} aria-busy={saving}>{saving ? 'Создаём…' : 'Зарегистрироваться'}</PrimaryButton>
        </div>
      </form>
      <p className="registration-login">
        Уже есть аккаунт? <a className="text-button" href="/login" onClick={event => {
          event.preventDefault()
          attempt.current?.abort()
          navigate('/login')
        }}>Войти</a>
      </p>
      {notice && <p className="registration-notice" role="alert">{notice}</p>}
      <LegalLinks />
    </AccountLayout>
  )
}
