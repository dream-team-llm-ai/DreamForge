import { useEffect, useRef, useState } from 'react'
import './russianDateInput.css'

export function displayDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return match ? `${match[3]}.${match[2]}.${match[1]}` : ''
}

export function parseDate(value: string) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value)
  if (!match) return null
  const [, day, month, year] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day))
  if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) return null
  return `${year}-${month}-${day}`
}

export function RussianDateInput({ value, onChange, disabled, required = false, className, 'aria-label': label }: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  required?: boolean
  className?: string
  'aria-label'?: string
}) {
  const [text, setText] = useState(() => displayDate(value))
  const [invalid, setInvalid] = useState(false)
  const calendar = useRef<HTMLInputElement>(null)
  useEffect(() => { setText(displayDate(value)); setInvalid(false) }, [value])

  function updateText(next: string) {
    setText(next)
    if (!next) {
      setInvalid(required)
      if (!required) onChange('')
      return
    }
    const parsed = parseDate(next)
    setInvalid(!parsed)
    if (parsed) onChange(parsed)
  }

  return <span className="russian-date-input">
    <input type="text" inputMode="text" placeholder="дд.мм.гггг" className={className}
      aria-label={label} aria-invalid={invalid} required={required} value={text} disabled={disabled}
      onChange={event => updateText(event.target.value)}
      onBlur={() => { if (invalid) { setText(displayDate(value)); setInvalid(false) } }} />
    <span className="russian-date-calendar">
      <button type="button" className="russian-date-button" aria-label={`Открыть календарь${label ? `: ${label}` : ''}`}
        disabled={disabled} onClick={() => {
          const input = calendar.current
          if (!input) return
          if (typeof input.showPicker === 'function') input.showPicker()
          else input.focus()
        }}>📅</button>
      <input ref={calendar} type="date" tabIndex={-1} aria-hidden="true" aria-label={`Календарь${label ? `: ${label}` : ''}`}
        value={value} disabled={disabled} onChange={event => { setText(displayDate(event.target.value)); setInvalid(false); onChange(event.target.value) }} />
    </span>
    {invalid && <small role="alert">Введите дату в формате дд.мм.гггг.</small>}
  </span>
}
