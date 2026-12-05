import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import brandIcon from '../registration-brand.svg'
import headerBrandIcon from '../project-brand.svg'

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <img src={compact ? headerBrandIcon : brandIcon} alt="" />
      <span>AI PDLC-тренер</span>
    </div>
  )
}

export function PrimaryButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} className="primary-button" />
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  id: string
  label: string
  error?: string
  action?: ReactNode
}

export function Field({ id, label, error, action, ...input }: FieldProps) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className={action ? 'field-control has-action' : 'field-control'}>
        <input
          {...input}
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        {action}
      </div>
      {error && <span className="field-error" id={`${id}-error`}>{error}</span>}
    </div>
  )
}
