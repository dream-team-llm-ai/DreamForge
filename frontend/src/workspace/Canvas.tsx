import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  MAX_ARTIFACT_JSON_BYTES,
  MAX_CANVAS_ITEMS_PER_BLOCK,
  MAX_CANVAS_ITEM_TEXT,
} from '../api/artifacts'
import { errorMessage, pythonJsonByteLength } from '../api/client'
import { normalizeCanvas } from '../api/normalizers'
import { OVERVIEW_MODULE_TITLES, type ProjectOverviewModuleKey } from '../api/projects'
import type { CanvasBlockKey, CanvasData, CanvasItem } from '../api/types'
import { IconButton } from './Icon'
import './artifact.css'
import './canvas.css'

export const CANVAS_REVIEW_PRIORITY_BLOCKS: readonly CanvasBlockKey[] = [
  'problem',
  'uvp',
  'customer_segments',
] as const

export interface CanvasReviewBanner {
  triggerTitle: string | null
  reason: string
  priorityBlocks: readonly CanvasBlockKey[]
}

/** Возвращает данные спокойного баннера пересмотра Canvas и список 3 стартовых блоков. */
export function getCanvasReviewBanner(
  needsReview: boolean,
  reviewTrigger?: string | null,
): CanvasReviewBanner | null {
  if (!needsReview) return null

  const triggerKey =
    typeof reviewTrigger === 'string' &&
    reviewTrigger !== 'canvas' &&
    Object.hasOwn(OVERVIEW_MODULE_TITLES, reviewTrigger)
      ? (reviewTrigger as ProjectOverviewModuleKey)
      : null
  const triggerTitle = triggerKey ? OVERVIEW_MODULE_TITLES[triggerKey] : null
  const reason = triggerTitle
    ? `Раздел «${triggerTitle}» обновился позже Lean Canvas — сверьте проблему, ценностное предложение и сегменты.`
    : 'Обновился предыдущий этап — проверьте актуальность блоков Lean Canvas и подтвердите решение.'

  return {
    triggerTitle,
    reason,
    priorityBlocks: CANVAS_REVIEW_PRIORITY_BLOCKS,
  }
}

/** Возвращает ключи блоков Canvas, изменившихся между двумя состояниями. */
export function diffCanvasUpdatedBlocks(prev: CanvasData, next: CanvasData): CanvasBlockKey[] {
  const allBlocks = [...TOP_BLOCKS, ...BOTTOM_BLOCKS]
  const changed: CanvasBlockKey[] = []
  for (const spec of allBlocks) {
    const prevItems = Array.isArray(prev[spec.key]) ? prev[spec.key] : []
    const nextItems = Array.isArray(next[spec.key]) ? next[spec.key] : []
    if (prevItems.length !== nextItems.length) {
      changed.push(spec.key)
      continue
    }
    const hasDiff = nextItems.some(
      (item, index) => item.id !== prevItems[index]?.id || item.text !== prevItems[index]?.text,
    )
    if (hasDiff) changed.push(spec.key)
  }
  return changed
}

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

export function Canvas({
  value: data,
  onChange,
  error,
  onFieldFocus,
  decisionTrail,
  needsReview = false,
  reviewTrigger = null,
  onConfirmReviewed,
  onAssembleWithAi,
  aiBusy = false,
}: {
  value: CanvasData
  onFieldFocus?: (field: string) => void
  onChange: (next: CanvasData) => void
  error?: string
  decisionTrail?: ReactNode
  needsReview?: boolean
  reviewTrigger?: string | null
  onConfirmReviewed?: () => Promise<void> | void
  onAssembleWithAi?: () => void
  aiBusy?: boolean
}) {
  const value = Array.isArray(data.problem) && [...TOP_BLOCKS, ...BOTTOM_BLOCKS].every(block => Array.isArray(data[block.key]))
    ? data : normalizeCanvas({ ...data })
  const [focusItemId, setFocusItemId] = useState<string | null>(null)
  const [limitError, setLimitError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [confirmError, setConfirmError] = useState('')
  const [expandedReading, setExpandedReading] = useState(false)
  const [highlightedBlocks, setHighlightedBlocks] = useState<ReadonlySet<CanvasBlockKey>>(() => new Set())
  const itemRefs = useRef<Record<string, HTMLTextAreaElement | null>>({})
  const prevValueRef = useRef<CanvasData>(value)
  const localEditRef = useRef(false)
  const highlightTimerRef = useRef<number | null>(null)
  const reviewBanner = getCanvasReviewBanner(needsReview, reviewTrigger)
  const priorityBlockSet = new Set<CanvasBlockKey>(reviewBanner?.priorityBlocks ?? [])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const prevValue = prevValueRef.current
    prevValueRef.current = value
    if (localEditRef.current) {
      localEditRef.current = false
      return
    }
    const changed = diffCanvasUpdatedBlocks(prevValue, value)
    if (changed.length === 0) return
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) return
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current)
    }
    setHighlightedBlocks(new Set(changed))
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null
      setHighlightedBlocks(new Set())
    }, 1100)
  }, [value])

  useEffect(() => {
    if (!focusItemId) return
    const target = itemRefs.current[focusItemId]
    if (target) target.focus()
    setFocusItemId(null)
  }, [focusItemId, value])

  useEffect(() => {
    if (!needsReview) setConfirmError('')
  }, [needsReview])

  async function handleConfirmReviewed() {
    if (!onConfirmReviewed || confirming) return
    setConfirming(true)
    setConfirmError('')
    try {
      await onConfirmReviewed()
    } catch (err) {
      setConfirmError(errorMessage(err, 'Не удалось сохранить подтверждение актуальности Canvas.'))
    } finally {
      setConfirming(false)
    }
  }

  function updateBlock(blockKey: CanvasBlockKey, items: CanvasItem[]): boolean {
    const next = { ...value, [blockKey]: items }
    if (pythonJsonByteLength(next) > MAX_ARTIFACT_JSON_BYTES) {
      setLimitError('Превышен лимит размера артефакта (64 КБ). Сократите текст или число карточек.')
      return false
    }
    setLimitError('')
    localEditRef.current = true
    onChange(next)
    return true
  }

  function handleAdd(blockKey: CanvasBlockKey) {
    if (value[blockKey].length >= MAX_CANVAS_ITEMS_PER_BLOCK) {
      setLimitError(`В одном блоке может быть не более ${MAX_CANVAS_ITEMS_PER_BLOCK} карточек.`)
      return
    }
    const id = crypto.randomUUID()
    if (updateBlock(blockKey, [...value[blockKey], { id, text: '' }])) {
      setFocusItemId(id)
    }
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
    const isEmpty = items.length === 0
    const isReviewFocus = priorityBlockSet.has(spec.key)
    const isStarter = !isReviewFocus && isEmpty && (spec.key === 'problem' || spec.key === 'customer_segments')
    const isUpdated = highlightedBlocks.has(spec.key)
    return (
      <section
        key={spec.key}
        className={[
          'canvas-block',
          spec.className,
          isEmpty ? 'canvas-block--empty' : '',
          isStarter ? 'canvas-block--starter' : '',
          isReviewFocus ? 'canvas-block--review-focus' : '',
          isUpdated ? 'canvas-block--updated' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-search-field={`canvas:${spec.key}`}
        tabIndex={-1}
        aria-label={spec.title}
      >
        <div className="canvas-block-header">
          <h2 className="canvas-block-title">{spec.title}</h2>
          {isReviewFocus && <span className="canvas-review-badge">Сверить сначала</span>}
          {isStarter && <span className="canvas-starter-badge">Начните здесь</span>}
        </div>
        {isEmpty && <small className="canvas-block-hint">Пока пусто</small>}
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
                  maxLength={MAX_CANVAS_ITEM_TEXT}
                  className="canvas-item-input"
                  aria-label={`${spec.title}: пункт ${index + 1}`}
                  placeholder="Опишите тезис…"
                  value={item.text}
                  onFocus={() => onFieldFocus?.(spec.key)}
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
        <button
          type="button"
          className="canvas-add-btn"
          disabled={items.length >= MAX_CANVAS_ITEMS_PER_BLOCK}
          onClick={() => handleAdd(spec.key)}
        >
          + Добавить
        </button>
      </section>
    )
  }

  return (
    <div className={expandedReading ? 'artifact canvas canvas--expanded-reading' : 'artifact canvas'}>
      <h1>Lean Canvas</h1>
      <div className="canvas-header-row">
        <p className="canvas-start">Начните с проблемы и сегментов клиентов, затем опишите решение.</p>
        <div className="canvas-header-actions">
          {onAssembleWithAi && (
            <button
              type="button"
              className="canvas-assemble-btn"
              disabled={aiBusy}
              aria-busy={aiBusy || undefined}
              aria-label={aiBusy
                ? 'Собираем Canvas… ИИ-тренер формирует 9 блоков'
                : 'Собрать Canvas с ИИ — все 9 блоков Lean Canvas'}
              onClick={onAssembleWithAi}
            >
              {aiBusy ? 'Собираем Canvas…' : 'Собрать Canvas с ИИ'}
            </button>
          )}
          <button
            type="button"
            className="canvas-reading-toggle"
            aria-pressed={expandedReading}
            onClick={() => setExpandedReading((prev) => !prev)}
          >
            Развёрнутое чтение
          </button>
        </div>
      </div>
      {reviewBanner && (
        <aside className="canvas-review-banner" aria-label="Требуется пересмотр Lean Canvas">
          <div className="canvas-review-copy">
            <strong>Нужно пересмотреть блоки</strong>
            <p>{reviewBanner.reason}</p>
          </div>
          {onConfirmReviewed && (
            <button
              type="button"
              className="canvas-review-confirm-btn"
              disabled={confirming}
              aria-busy={confirming}
              onClick={() => void handleConfirmReviewed()}
            >
              {confirming ? 'Сохраняем…' : 'Проверено — сохранить актуальность'}
            </button>
          )}
          {confirmError && (
            <p className="field-error canvas-review-error" role="alert">
              {confirmError}
            </p>
          )}
        </aside>
      )}
      {decisionTrail}
      <div className="canvas-top-grid">{TOP_BLOCKS.map(renderBlock)}</div>
      <div className="canvas-bottom-grid">{BOTTOM_BLOCKS.map(renderBlock)}</div>
      {limitError && <p className="field-error" role="alert">{limitError}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  )
}
