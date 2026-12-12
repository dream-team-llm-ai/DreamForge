import { useState, type InputHTMLAttributes, type ReactNode } from 'react'
import eyeIcon from '../registration-eye.svg'
import { AppHeader, Field, SkipLink } from './ui'

export function validAccountEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
}

export function AccountLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="registration">
      <SkipLink />
      <aside className="intro">
        <AppHeader />
        <div className="intro-copy">
          <h1>От идеи до продукта вместе с ИИ-тренером</h1>
          <p>Находите идеи, исследуйте потребности пользователей и планируйте разработку с помощью ИИ-наставника.</p>
        </div>
      </aside>
      <main className="registration-main" id="main-content" tabIndex={-1}>
        <div className="registration-content">
          <h2>{title}</h2>
          {children}
        </div>
      </main>
    </div>
  )
}

export function PasswordField({ error, ...props }: InputHTMLAttributes<HTMLInputElement> & { error?: string }) {
  const [visible, setVisible] = useState(false)
  return (
    <Field {...props} id="password" name="password" label="Пароль" type={visible ? 'text' : 'password'} required error={error}
      action={
        <button className={visible ? 'field-action field-action--password-visible' : 'field-action'} type="button"
          aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
          onClick={() => setVisible(current => !current)}>
          <img src={eyeIcon} alt="" aria-hidden="true" />
        </button>
      } />
  )
}
