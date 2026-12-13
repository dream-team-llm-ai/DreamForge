import { useEffect, useId, useRef, useState } from 'react'
import './russianDateInput.css'

export function displayDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return match ? `${match[3]}.${match[2]}.${match[1]}` : ''
}

export function parseDate(value: string) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value.trim())
  if (!match) return null
  const [, day, month, year] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day))
  if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) return null
  return `${year}-${month}-${day}`
}

export function RussianDateInput({ id, value, onChange, disabled, required = false, className, 'aria-label': label }: {
  id?: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  required?: boolean
  className?: string
  'aria-label'?: string
}) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const errorId = `${inputId}-error`
  const [text, setText] = useState(() => displayDate(value))
  const [invalid, setInvalid] = useState(false)
  const calendar = useRef<HTMLInputElement>(null)
  useEffect(() => { setText(displayDate(value)); setInvalid(false) }, [value])

  function updateText(next: string) {
    setText(next)
    if (!next.trim()) {
      setInvalid(required)
      if (!required) onChange('')
      return
    }
    const parsed = parseDate(next)
    setInvalid(!parsed)
    if (parsed) onChange(parsed)
  }

  return (
    <span className="russian-date-input">
      <input
        id={inputId}
        type="text"
        inputMode="text"
        autoComplete="off"
        placeholder="дд.мм.гггг"
        className={className}
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        required={required}
        value={text}
        disabled={disabled}
        onChange={event => updateText(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          if (text === displayDate(value) && !invalid) return
          event.preventDefault()
          event.stopPropagation()
          setText(displayDate(value))
          setInvalid(false)
        }}
        onBlur={() => { if (invalid) { setText(displayDate(value)); setInvalid(false) } }}
      />
      <span className="russian-date-calendar">
        <button
          type="button"
          className="russian-date-button"
          aria-label={`Открыть календарь${label ? `: ${label}` : ''}`}
          disabled={disabled}
          onClick={() => {
            const input = calendar.current
            if (!input) return
            try {
              if (typeof input.showPicker === 'function') input.showPicker()
              else input.click()
            } catch {
              input.click()
            }
          }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2" y="3" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
            <path d="M5 1.75v2.5M11 1.75v2.5M2 6.5h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
        <input
          ref={calendar}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={value}
          disabled={disabled}
          onChange={event => { setText(displayDate(event.target.value)); setInvalid(false); onChange(event.target.value) }}
        />
      </span>
      {invalid && <small id={errorId} role="alert">Введите дату в формате дд.мм.гггг.</small>}
    </span>
  )
}
