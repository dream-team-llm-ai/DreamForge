import { useEffect, useRef, useState } from 'react'
import type { CanvasBlockKey, CanvasData, CanvasItem } from '../api/types'
import { IconButton } from './Icon'
import './artifact.css'
import './canvas.css'

interface CanvasBlockSpec {
  key: CanvasBlockKey
  title: string
  hint: string
  className: string
}

const TOP_BLOCKS: readonly CanvasBlockSpec[] = [
  {
    key: 'problem',
    title: 'Проблема',
    hint: 'Какие 1–3 главные проблемы решает продукт? Какие альтернативы существуют?',
    className: 'canvas-block--problem',
  },
  {
    key: 'solution',
    title: 'Решение',
    hint: 'Какие ключевые функции отвечают на проблемы?',
    className: 'canvas-block--solution',
  },
  {
    key: 'key_metrics',
    title: 'Ключевые метрики',
    hint: 'Какие показатели покажут успех продукта?',
    className: 'canvas-block--key-metrics',
  },
  {
    key: 'uvp',
    title: 'Уникальное ценностное предложение',
    hint: 'Почему продукт отличается и почему на него стоит обратить внимание?',
    className: 'canvas-block--uvp',
  },
  {
    key: 'unfair_advantage',
    title: 'Труднокопируемое преимущество',
    hint: 'Что нельзя легко скопировать или купить?',
    className: 'canvas-block--unfair-advantage',
  },
  {
    key: 'channels',
    title: 'Каналы',
    hint: 'Как вы будете достигать клиентов?',
    className: 'canvas-block--channels',
  },
  {
    key: 'customer_segments',
    title: 'Сегменты клиентов',
    hint: 'Кто целевые пользователи? Кто станет первыми пользователями?',
    className: 'canvas-block--customer-segments',
  },
] as const

const BOTTOM_BLOCKS: readonly CanvasBlockSpec[] = [
  {
    key: 'cost_structure',
    title: 'Структура затрат',
    hint: 'Какие основные расходы потребуются для запуска и развития?',
    className: 'canvas-block--cost-structure',
  },
  {
    key: 'revenue_streams',
    title: 'Источники доходов',
    hint: 'За что и как клиенты будут платить?',
    className: 'canvas-block--revenue-streams',
  },
] as const

export function Canvas({ value, onChange, error }: {
  value: CanvasData
  onChange: (next: CanvasData) => void
  error?: boolean
}) {
  const [focusItemId, setFocusItemId] = useState<string | null>(null)
  const itemRefs = useRef<Record<string, HTMLTextAreaElement | null>>({})

  useEffect(() => {
    if (!focusItemId) return
    const target = itemRefs.current[focusItemId]
    if (target) target.focus()
    setFocusItemId(null)
  }, [focusItemId, value])

  function updateBlock(blockKey: CanvasBlockKey, items: CanvasItem[]) {
    onChange({ ...value, [blockKey]: items })
  }

  function handleAdd(blockKey: CanvasBlockKey) {
    const id = crypto.randomUUID()
    updateBlock(blockKey, [...value[blockKey], { id, text: '' }])
    setFocusItemId(id)
  }

  function handleEdit(blockKey: CanvasBlockKey, itemId: string, text: string) {
    updateBlock(
      blockKey,
      value[blockKey].map((item) => (item.id === itemId ? { ...item, text } : item)),
    )
  }

  function handleDelete(blockKey: CanvasBlockKey, itemId: string) {
    updateBlock(
      blockKey,
      value[blockKey].filter((item) => item.id !== itemId),
    )
  }

  function renderBlock(spec: CanvasBlockSpec) {
    const items = value[spec.key]
    return (
      <section key={spec.key} className={`canvas-block ${spec.className}`} aria-label={spec.title}>
        <h2 className="canvas-block-title">{spec.title}</h2>
        <p className="canvas-block-hint">{spec.hint}</p>
        {items.length > 0 && (
          <ul className="canvas-items">
            {items.map((item, index) => (
              <li key={item.id} className="canvas-item">
                <textarea
                  ref={(el) => {
                    itemRefs.current[item.id] = el
                  }}
                  rows={1}
                  className="canvas-item-input"
                  aria-label={`${spec.title}: пункт ${index + 1}`}
                  placeholder="Опишите тезис..."
                  value={item.text}
                  onChange={(event) => handleEdit(spec.key, item.id, event.target.value)}
                />
                <IconButton
                  icon="ikr-delete"
                  label={`Удалить пункт ${index + 1} в блоке «${spec.title}»`}
                  onClick={() => handleDelete(spec.key, item.id)}
                />
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="canvas-add-btn" onClick={() => handleAdd(spec.key)}>
          + Добавить
        </button>
      </section>
    )
  }

  return (
    <div className="artifact canvas">
      <h1>Lean Canvas</h1>
      <div className="canvas-top-grid">{TOP_BLOCKS.map(renderBlock)}</div>
      <div className="canvas-bottom-grid">{BOTTOM_BLOCKS.map(renderBlock)}</div>
      {error && <p className="field-error" role="alert">Не удалось сохранить Lean Canvas в этом браузере.</p>}
    </div>
  )
}
