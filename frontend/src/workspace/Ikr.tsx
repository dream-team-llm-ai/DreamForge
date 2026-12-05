import { useState } from 'react'
import type { FunnelLevel, Ikr as IkrValue } from '../api/mockIkr'
import { IconButton } from './Icon'
import './artifact.css'

const fields = [
  ['Система сама выполняет функцию', 'Опишите, какую функцию система выполняет самостоятельно'],
  ['Системы нет, а функция выполняется', 'Что должно происходить, если самой системы не существует'],
  ['Функция вообще не нужна', 'При каких условиях потребность исчезает совсем'],
] as const

const funnelTransfer = 'application/x-dreamforge-funnel'

export function Ikr({ value, onChange, error }: {
  value: IkrValue
  onChange: (value: IkrValue) => void
  error: boolean
}) {
  const [dragged, setDragged] = useState<string | null>(null)
  const [selected, setSelected] = useState(value.funnel[0]?.id)

  function updateFunnel(funnel: FunnelLevel[]) {
    onChange({ ...value, funnel })
  }

  function moveLevel(id: string, index: number) {
    const level = value.funnel.find(row => row.id === id)
    if (!level || index < 0 || index >= value.funnel.length) return
    const next = value.funnel.filter(row => row.id !== id)
    next.splice(index, 0, level)
    updateFunnel(next)
  }

  return (
    <div className="artifact ikr">
      <h1>Идеальный конечный результат</h1>
      <section className="ikr-levels" aria-labelledby="ikr-levels">
        <h2 id="ikr-levels">Три уровня ИКР</h2>
        <div className="ikr-fields">
          {fields.map(([title, placeholder], index) => (
            <label key={title}>
              <span className="ikr-field-label"><span aria-hidden="true">{index + 1}</span>{title}</span>
              <textarea className="artifact-textarea" placeholder={placeholder} value={value.levels[index]}
                onChange={event => {
                  const levels: IkrValue['levels'] = [...value.levels]
                  levels[index] = event.target.value
                  onChange({ ...value, levels })
                }} />
            </label>
          ))}
        </div>
      </section>
      <section className="ikr-funnel" aria-labelledby="ikr-funnel">
        <header>
          <h2 id="ikr-funnel">Воронка ИКР</h2>
          <IconButton icon="ikr-add" label="Добавить уровень" onClick={() => {
            const level = { id: crypto.randomUUID(), text: '' }
            updateFunnel([...value.funnel, level])
            setSelected(level.id)
          }} />
        </header>
        <ol>
          {value.funnel.map((level, index) => (
            <li key={level.id} className={dragged === level.id ? 'ikr-funnel-dragged' : undefined}
              data-selected={selected === level.id}
              style={{ width: `max(52%, calc(100% - ${Math.min(index, 6) * 40 + 39}px))` }}
              onDragOver={event => {
                if (!event.dataTransfer.types.includes(funnelTransfer)) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
              }}
              onDrop={event => {
                const id = event.dataTransfer.getData(funnelTransfer)
                if (!id) return
                event.preventDefault()
                if (id !== level.id) moveLevel(id, index)
                setDragged(null)
              }}>
              <span aria-hidden="true" draggable onDragStart={event => {
                event.dataTransfer.setData(funnelTransfer, level.id)
                event.dataTransfer.effectAllowed = 'move'
                setDragged(level.id)
              }} onDragEnd={() => setDragged(null)}>{index + 1}</span>
              <input aria-label={`Уровень воронки ${index + 1}`} placeholder="Опишите уровень" value={level.text}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onFocus={() => setSelected(level.id)}
                onChange={event => updateFunnel(value.funnel.map(row => row.id === level.id
                  ? { ...row, text: event.target.value } : row))}
                onKeyDown={event => {
                  if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
                  event.preventDefault()
                  moveLevel(level.id, index + (event.key === 'ArrowUp' ? -1 : 1))
                }} />
              <IconButton icon="ikr-delete" label={`Удалить уровень ${index + 1}`}
                onClick={() => {
                  const rows = value.funnel.filter(row => row.id !== level.id)
                  updateFunnel(rows)
                  if (selected === level.id) setSelected(rows[index]?.id ?? rows.at(-1)?.id)
                }} />
            </li>
          ))}
        </ol>
      </section>
      {error && <p className="field-error" role="alert">Не удалось сохранить ИКР в этом браузере.</p>}
    </div>
  )
}
