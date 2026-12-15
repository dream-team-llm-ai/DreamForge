import { useEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react'
import {
  HYPOTHESIS_VERDICT_LABELS,
  MATERIAL_KIND_LABELS,
  MATERIAL_STATUS_LABELS,
  MAX_ANALYSIS_ITEMS,
  MAX_ARTIFACT_JSON_BYTES,
  MAX_MATERIAL_CONTENT,
  type Hypothesis,
} from '../api/artifacts'
import { errorMessage, pythonJsonByteLength } from '../api/client'
import { todayLocalIso } from '../api/date'
import type {
  HypothesisVerdict,
  MaterialCreate,
  MaterialDraftState,
  MaterialUpdate,
  MaterialKind,
  MaterialOut,
  MaterialStatus,
  ResearchAnalysisData,
} from '../api/types'
import { IconButton } from './Icon'
import { RussianDateInput } from './RussianDateInput'

const MATERIAL_KINDS: MaterialKind[] = ['note', 'interview', 'survey']
const MATERIAL_STATUSES: MaterialStatus[] = ['conducted', 'planned']
const VERDICT_OPTIONS: HypothesisVerdict[] = ['confirmed', 'refuted', 'inconclusive', 'unverified']

type MaterialDraft = MaterialDraftState

export type MaterialEditorState = {
  draft: MaterialDraft | null
  initial: MaterialDraft | null
  saving: boolean
}

export type MaterialEditorDispatch = Dispatch<SetStateAction<MaterialEditorState>>

function emptyMaterialDraft(): MaterialDraft {
  return {
    id: null,
    title: '',
    kind: 'interview',
    status: 'conducted',
    conducted_at: todayLocalIso(),
    plan_action_ref: '',
    content: '',
  }
}

function toDraft(item: MaterialOut): MaterialDraft {
  return {
    id: item.id,
    title: item.title,
    kind: item.kind,
    status: item.status,
    conducted_at: item.conducted_at ? item.conducted_at.slice(0, 10) : '',
    plan_action_ref: item.plan_action_ref ?? '',
    content: item.content,
    updated_at: item.updated_at,
  }
}

export function materialPayload(draft: MaterialDraft, original?: MaterialOut | MaterialDraft): MaterialCreate & MaterialUpdate {
  const nextTitle = draft.title.trim()
  const nextPlanRef = draft.plan_action_ref.trim() || null
  if (!original) {
    const created: MaterialCreate & MaterialUpdate = {
      title: nextTitle, kind: draft.kind, status: draft.status,
      plan_action_ref: nextPlanRef, content: draft.content,
    }
    if (draft.status === 'conducted') {
      created.conducted_at = (draft.conducted_at || todayLocalIso()) + 'T12:00:00Z'
    }
    return created
  }

  const patch: MaterialUpdate = {}
  if (nextTitle !== original.title) patch.title = nextTitle
  if (draft.kind !== original.kind) patch.kind = draft.kind
  if (draft.status !== original.status) patch.status = draft.status
  if (nextPlanRef !== (original.plan_action_ref || null)) patch.plan_action_ref = nextPlanRef
  if (draft.content !== original.content) patch.content = draft.content
  if (original.status !== draft.status || (original.conducted_at ?? '').slice(0, 10) !== draft.conducted_at) {
    patch.conducted_at = draft.status === 'conducted'
      ? (draft.conducted_at || todayLocalIso()) + 'T12:00:00Z'
      : null
  }
  if (Object.keys(patch).length && original.updated_at) patch.expected_updated_at = original.updated_at
  return patch as MaterialCreate & MaterialUpdate
}

function nextFindingId(analysis: ResearchAnalysisData): string {
  let maxNumber = 0
  for (const item of analysis.findings) {
    const match = /^fnd_(\d{1,12})$/.exec(item.id)
    if (match) {
      const num = Number(match[1])
      if (Number.isSafeInteger(num) && num > maxNumber) maxNumber = num
    }
  }
  const existing = new Set(analysis.findings.map(item => item.id))
  for (let offset = 1; offset <= 100; offset++) {
    const candidate = `fnd_${String(maxNumber + offset).padStart(2, '0')}`
    if (!existing.has(candidate)) return candidate
  }
  return `fnd_${crypto.randomUUID().slice(0, 8)}`
}

function formatDateRu(iso: string | null): string {
  if (!iso) return ''
  const datePart = iso.slice(0, 10)
  const [year, month, day] = datePart.split('-')
  return year && month && day ? `${day}.${month}.${year}` : datePart
}

export function hasMaterialChanges(draft: MaterialDraft | null, initial: MaterialDraft | null) {
  return draft !== null && JSON.stringify(draft) !== JSON.stringify(initial)
}

export function ResearchMaterialsView({
  materials,
  editor,
  setEditor,
  onSave,
  onAnalyze,
  focusedMaterialId,
}: {
  materials: MaterialOut[]
  editor: MaterialEditorState
  setEditor: MaterialEditorDispatch
  onSave: (id: string | null, payload: MaterialCreate & MaterialUpdate) => Promise<MaterialOut | undefined>
  onAnalyze?: (code: string) => void
  focusedMaterialId?: string | null
}) {
  const [kindFilter, setKindFilter] = useState<MaterialKind | ''>('')
  const [statusFilter, setStatusFilter] = useState<MaterialStatus | ''>('')
  const { draft, initial, saving } = editor
  const [formError, setFormError] = useState('')
  const [errorField, setErrorField] = useState<'title' | 'content' | null>(null)
  const [notice, setNotice] = useState('')
  const [pendingTransition, setPendingTransition] = useState<(() => void) | null>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const contentInputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!focusedMaterialId) return
    const target = materials.find(item => item.id === focusedMaterialId)
    if (!target) return
    if ((kindFilter && target.kind !== kindFilter) || (statusFilter && target.status !== statusFilter)) {
      setKindFilter('')
      setStatusFilter('')
    }
  }, [focusedMaterialId, materials, kindFilter, statusFilter])

  const matchesFilter = (item: MaterialOut) =>
    (!kindFilter || item.kind === kindFilter) && (!statusFilter || item.status === statusFilter)
  const filtered = materials.filter(matchesFilter)
  const dirty = hasMaterialChanges(draft, initial)

  function setDraft(update: (previous: MaterialDraft | null) => MaterialDraft | null) {
    setEditor(previous => ({ ...previous, draft: update(previous.draft) }))
  }

  function openDraft(next: MaterialDraft | null) {
    setPendingTransition(null)
    setFormError('')
    setErrorField(null)
    setEditor({ draft: next, initial: next, saving: false })
  }

  function navigate(transition: () => void) {
    if (saving) return
    if (dirty) setPendingTransition(() => transition)
    else transition()
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || saving) return
    const title = draft.title.trim()
    if (!title) {
      setFormError('Укажите название материала.')
      setErrorField('title')
      titleInputRef.current?.focus()
      return
    }
    if (draft.status === 'conducted' && !draft.content.trim()) {
      setFormError('Для проведённого материала добавьте текстовое содержимое.')
      setErrorField('content')
      contentInputRef.current?.focus()
      return
    }

    const payload = materialPayload(draft, initial?.id ? initial : undefined)
    setEditor(previous => ({ ...previous, saving: true }))
    setFormError('')
    try {
      const saved = await onSave(draft.id, payload)
      if (!draft.id && saved) {
        const hidden = matchesFilter(saved) ? '' : ' Активный фильтр скрывает новую карточку.'
        setNotice(`Материал ${saved.code} создан.${hidden}`)
      }
      openDraft(null)
      pendingTransition?.()
    } catch (error) {
      setFormError(errorMessage(error, 'Не удалось сохранить материал.'))
    } finally {
      setEditor(previous => ({ ...previous, saving: false }))
    }
  }

  return (
    <div className="research-materials-flow">
      <div className="research-flow-toolbar">
        <div className="research-flow-filters">
          <select
            className="research-flow-select"
            aria-label="Фильтр по типу материала"
            disabled={saving}
            value={kindFilter}
            onChange={event => setKindFilter(event.target.value as MaterialKind | '')}
          >
            <option value="">Все типы</option>
            {MATERIAL_KINDS.map(kind => (
              <option key={kind} value={kind}>
                {MATERIAL_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
          <select
            className="research-flow-select"
            aria-label="Фильтр по статусу материала"
            disabled={saving}
            value={statusFilter}
            onChange={event => setStatusFilter(event.target.value as MaterialStatus | '')}
          >
            <option value="">Все статусы</option>
            {MATERIAL_STATUSES.map(status => (
              <option key={status} value={status}>
                {MATERIAL_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
          {(kindFilter || statusFilter) && <button type="button" className="research-flow-ghost" onClick={() => {
            setKindFilter('')
            setStatusFilter('')
          }}>Сбросить фильтры</button>}
        </div>
        <button
          type="button"
          className="research-flow-primary"
          disabled={saving}
          onClick={() => navigate(() => openDraft(emptyMaterialDraft()))}
        >
          + Добавить материал
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <details className="research-flow-empty-inline">
        <summary>Как читать коды источников</summary>
        <p>Код присваивается автоматически по типу материала: Mxx для заметок, Rxx для интервью и опросов.</p>
        <p>При редактировании код сохраняется.</p>
      </details>

      {draft && (
        <form className="research-material-form" onSubmit={handleSubmit} noValidate>
          <div className="research-material-form-header">
            <strong>
              {draft.id ? 'Редактирование материала' : 'Новый материал — вставьте текст'}
            </strong>
            <IconButton
              icon="close"
              label="Отменить редактирование материала"
              disabled={saving}
              onClick={() => openDraft(null)}
            />
          </div>

          <fieldset className="form-fieldset research-material-grid" disabled={saving}>
            <label className="research-flow-field research-flow-field--wide">
              Название
              <input
                ref={titleInputRef}
                name="materialTitle"
                maxLength={255}
                aria-invalid={errorField === 'title'}
                placeholder="Например: Интервью #2 — студент о поиске списаний"
                value={draft.title}
                onChange={event => {
                  setFormError('')
                  setErrorField(null)
                  setDraft(prev => (prev ? { ...prev, title: event.target.value } : null))
                }}
              />
            </label>

            <label className="research-flow-field">
              Тип материала
              <select
                value={draft.kind}
                onChange={event =>
                  setDraft(prev => (prev ? { ...prev, kind: event.target.value as MaterialKind } : null))
                }
              >
                {MATERIAL_KINDS.map(kind => (
                  <option key={kind} value={kind}>
                    {MATERIAL_KIND_LABELS[kind]}
                  </option>
                ))}
              </select>
            </label>

            <label className="research-flow-field">
              Статус
              <select
                value={draft.status}
                onChange={event => {
                  const status = event.target.value as MaterialStatus
                  setFormError('')
                  setDraft(prev =>
                    prev
                      ? {
                          ...prev,
                          status,
                          conducted_at:
                            status === 'planned'
                              ? ''
                              : prev.conducted_at || todayLocalIso(),
                        }
                      : null,
                  )
                }}
              >
                {MATERIAL_STATUSES.map(status => (
                  <option key={status} value={status}>
                    {MATERIAL_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>
            </label>

            {draft.status === 'conducted' && (
              <div className="research-flow-field">
                <label htmlFor="material-conducted-at">Дата проведения</label>
                <RussianDateInput
                  id="material-conducted-at"
                  aria-label="Дата проведения"
                  disabled={saving}
                  value={draft.conducted_at}
                  onChange={value =>
                    setDraft(prev => (prev ? { ...prev, conducted_at: value } : null))
                  }
                />
              </div>
            )}

            <label className="research-flow-field">
              Шаг плана (необязательно)
              <input
                maxLength={255}
                placeholder="Например: Провести 5 интервью"
                value={draft.plan_action_ref}
                onChange={event =>
                  setDraft(prev =>
                    prev ? { ...prev, plan_action_ref: event.target.value } : null,
                  )
                }
              />
            </label>
          </fieldset>
          <fieldset className="form-fieldset" disabled={saving}>
            <label className="research-flow-field">
              Текстовое содержимое ({draft.content.length} / {MAX_MATERIAL_CONTENT.toLocaleString('ru-RU')} симв.)
              <textarea
                ref={contentInputRef}
                name="materialContent"
                className="artifact-textarea"
                rows={4}
                maxLength={MAX_MATERIAL_CONTENT}
                aria-invalid={errorField === 'content'}
                placeholder={
                  draft.status === 'conducted'
                    ? 'Запишите заметки, цитаты респондента или сводку результатов…'
                    : 'Для запланированного материала можно оставить заметку или пустое поле'
                }
                value={draft.content}
                onChange={event => {
                  setFormError('')
                  setErrorField(null)
                  setDraft(prev => (prev ? { ...prev, content: event.target.value } : null))
                }}
              />
            </label>
          </fieldset>

          {formError && (
            <p className="field-error" role="alert">
              {formError}
            </p>
          )}

          <div className="research-material-form-actions">
            {pendingTransition && <span role="status">В материале есть несохранённые изменения.</span>}
            <button
              type="button"
              className="research-flow-ghost"
              disabled={saving}
              onClick={() => pendingTransition ? setPendingTransition(null) : openDraft(null)}
            >
              {pendingTransition ? 'Отменить переход' : 'Отмена'}
            </button>
            <button type="submit" disabled={saving} className="research-flow-primary">
              {pendingTransition ? 'Сохранить и перейти' : draft.id ? 'Сохранить материал' : 'Создать материал'}
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="research-flow-empty">
          <p>
            {materials.length === 0
              ? 'Материалов исследования пока нет. Добавьте заметку, транскрипт интервью или результаты опроса.'
              : 'По выбранным фильтрам материалы не найдены.'}
          </p>
        </div>
      ) : (
        <ul className="research-material-list" aria-label="Материалы исследования">
          {filtered.map(item => (
            <li key={item.id} id={`search-item-${item.id}`} tabIndex={-1} className="research-material-card"
              data-editing={draft?.id === item.id || undefined}>
              <div className="research-material-top">
                <span className="research-code-badge">{item.code}</span>
                <strong className="research-material-title">{item.title}</strong>
                <span className="research-kind-pill">{MATERIAL_KIND_LABELS[item.kind]}</span>
                <span className={`research-status-pill research-status-pill--${item.status}`}>
                  {MATERIAL_STATUS_LABELS[item.status]}
                </span>
              </div>

              {(item.conducted_at || item.plan_action_ref || item.content) && (
                <div className="research-material-meta">
                  {item.conducted_at && <span>Дата: {formatDateRu(item.conducted_at)}</span>}
                  {item.plan_action_ref && <span>План: {item.plan_action_ref}</span>}
                  <span>{item.content.length} симв.</span>
                </div>
              )}

              {item.content.trim() ? (
                <p className="research-material-content">{item.content}</p>
              ) : (
                <p className="research-material-placeholder">
                  Материал запланирован — добавьте текст после проведения.
                </p>
              )}

              <div className="research-material-actions">
                <button
                  type="button"
                  className="research-flow-ghost" disabled={saving}
                  onClick={() => {
                    if (draft?.id !== item.id) navigate(() => openDraft(toDraft(item)))
                  }}
                >
                  Редактировать
                </button>
                {item.status === 'conducted' && onAnalyze && (
                  <button type="button" className="research-flow-ghost" disabled={saving}
                    onClick={() => navigate(() => onAnalyze(item.code))}>
                    Анализировать с тренером
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

    </div>
  )
}

export function ResearchAnalysisView({
  analysis,
  materials,
  planHypotheses,
  onChange,
  error,
  onFieldFocus,
  onOpenSource,
  impactMap,
}: {
  analysis: ResearchAnalysisData
  materials: MaterialOut[]
  planHypotheses: Hypothesis[]
  onChange: (next: ResearchAnalysisData) => void
  error?: string
  onFieldFocus?: (field: string) => void
  onOpenSource?: (id: string) => void
  impactMap?: ReactNode
}) {
  const [sizeError, setSizeError] = useState('')
  const availableCodes = materials.map(item => item.code)
  const pendingFocusRef = useRef<{ kind: 'finding' | 'verdict' | 'action'; index: number } | null>(null)
  const findingInputRefs = useRef<Array<HTMLTextAreaElement | null>>([])
  const verdictInputRefs = useRef<Array<HTMLInputElement | null>>([])
  const actionInputRefs = useRef<Array<HTMLInputElement | null>>([])

  useEffect(() => {
    const pending = pendingFocusRef.current
    if (!pending) return
    pendingFocusRef.current = null
    const target =
      pending.kind === 'finding'
        ? findingInputRefs.current[pending.index]
        : pending.kind === 'verdict'
          ? verdictInputRefs.current[pending.index]
          : actionInputRefs.current[pending.index]
    target?.focus()
  }, [analysis.findings.length, analysis.hypothesis_verdicts.length, analysis.next_actions.length])

  function commit(next: ResearchAnalysisData): boolean {
    if (pythonJsonByteLength(next) > MAX_ARTIFACT_JSON_BYTES) {
      setSizeError('Превышен лимит размера анализа исследования (64 КБ UTF-8).')
      return false
    }
    setSizeError('')
    onChange(next)
    return true
  }

  function toggleCitation(findingId: string, code: string) {
    commit({
      ...analysis,
      findings: analysis.findings.map(item => {
        if (item.id !== findingId) return item
        const exists = item.cited_source_ids.includes(code)
        if (!exists && item.cited_source_ids.length >= 20) return item
        return {
          ...item,
          cited_source_ids: exists
            ? item.cited_source_ids.filter(entry => entry !== code)
            : [...item.cited_source_ids, code],
        }
      }),
    })
  }

  function importPlanHypotheses() {
    const existing = new Set(
      analysis.hypothesis_verdicts.map(row => row.hypothesis.trim().toLowerCase()),
    )
    const additions = planHypotheses
      .map(item => item.text.trim())
      .filter(text => text && !existing.has(text.toLowerCase()))
      .map(hypothesis => ({
        hypothesis,
        verdict: 'unverified' as const,
        evidence: '',
      }))
    if (!additions.length) return
    commit({
      ...analysis,
      hypothesis_verdicts: [...analysis.hypothesis_verdicts, ...additions].slice(
        0,
        MAX_ANALYSIS_ITEMS,
      ),
    })
  }

  return (
    <div className="research-analysis-flow">
      <section className="research-section" data-search-field="research_analysis:summary" tabIndex={-1}>
        <h2>
          <label htmlFor="research-analysis-summary">Общий итог анализа</label>
        </h2>
        <textarea
          id="research-analysis-summary"
          className="artifact-textarea"
          rows={3}
          maxLength={4000}
          placeholder="Сформулируйте главный вывод по собранным материалам…"
          value={analysis.summary}
          onFocus={() => onFieldFocus?.('summary')}
          onChange={event => commit({ ...analysis, summary: event.target.value })}
        />
      </section>

      <section className="research-section" data-search-field="research_analysis:findings" tabIndex={-1} onFocus={() => onFieldFocus?.('findings')}>
        <header>
          <h2 id="research-findings-heading" tabIndex={-1}>Выводы с опорой на источники ({analysis.findings.length})</h2>
          <button
            type="button"
            className="research-flow-ghost"
            disabled={analysis.findings.length >= MAX_ANALYSIS_ITEMS}
            onClick={() => {
              const nextIndex = analysis.findings.length
              if (commit({
                ...analysis,
                findings: [
                  ...analysis.findings,
                  { id: nextFindingId(analysis), text: '', cited_source_ids: [] },
                ],
              })) {
                pendingFocusRef.current = { kind: 'finding', index: nextIndex }
              }
            }}
          >
            + Добавить вывод
          </button>
        </header>

        {analysis.findings.length === 0 ? (
          <p className="research-flow-empty-inline">
            Выберите проведённый материал в тренере или добавьте вывод вручную и отметьте его источники.
          </p>
        ) : (
          <div className="research-findings-list">
            {analysis.findings.map((finding, index) => {
              const allCodes = Array.from(
                new Set([...availableCodes, ...finding.cited_source_ids]),
              )
              const citedMaterials = materials.filter(item => finding.cited_source_ids.includes(item.code))
              return (
                <div key={finding.id} className="research-finding-card">
                  <div className="research-finding-header">
                    <span className="research-finding-num">Вывод {index + 1}</span>
                    <button
                      type="button"
                      className="research-finding-delete"
                      aria-label={`Удалить вывод ${index + 1}`}
                      onClick={() =>
                        commit({
                          ...analysis,
                          findings: analysis.findings.filter(item => item.id !== finding.id),
                        })
                      }
                    >
                      Удалить
                    </button>
                  </div>
                  <textarea
                    ref={element => {
                      findingInputRefs.current[index] = element
                    }}
                    rows={3}
                    maxLength={4000}
                    className="artifact-textarea research-finding-textarea"
                    aria-label={`Вывод ${index + 1}`}
                    placeholder="Опишите вывод из интервью, опроса или заметок…"
                    value={finding.text}
                    onChange={event => {
                      commit({
                        ...analysis,
                        findings: analysis.findings.map(item =>
                          item.id === finding.id ? { ...item, text: event.target.value } : item,
                        ),
                      })
                    }}
                  />
                  <div className="research-citation-bar research-finding-sources">
                    <span>Источники:</span>
                    {allCodes.length === 0 ? (
                      <small>Добавьте материалы на вкладке «Материалы»</small>
                    ) : (
                      allCodes.map(code => {
                        const selected = finding.cited_source_ids.includes(code)
                        const atSourceLimit = !selected && finding.cited_source_ids.length >= 20
                        return (
                          <button
                            key={code}
                            type="button"
                            disabled={atSourceLimit}
                            className={
                              selected
                                ? 'research-source-chip research-source-chip--active'
                                : 'research-source-chip'
                            }
                            aria-pressed={selected}
                            onClick={() => toggleCitation(finding.id, code)}
                          >
                            {code}{!availableCodes.includes(code) && ' (источник не найден)'}
                          </button>
                        )
                      })
                    )}
                    {onOpenSource && citedMaterials.length > 0 && (
                      <span className="research-open-source-group">
                        {citedMaterials.map(item => (
                          <button
                            key={item.id}
                            type="button"
                            className="research-open-source-btn"
                            onClick={() => onOpenSource(item.id)}
                          >
                            Открыть {item.code} →
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="research-section" data-search-field="research_analysis:hypothesis_verdicts" tabIndex={-1} onFocus={() => onFieldFocus?.('hypothesis_verdicts')}>
        <header>
          <h2>Вердикты по гипотезам</h2>
          <div className="research-verdict-actions">
            {planHypotheses.length > 0 && (
              <button type="button" className="research-flow-ghost" onClick={importPlanHypotheses}>
                Из плана
              </button>
            )}
            <button
              type="button"
              className="research-flow-ghost"
              disabled={analysis.hypothesis_verdicts.length >= MAX_ANALYSIS_ITEMS}
              onClick={() => {
                const nextIndex = analysis.hypothesis_verdicts.length
                if (commit({
                  ...analysis,
                  hypothesis_verdicts: [
                    ...analysis.hypothesis_verdicts,
                    { hypothesis: '', verdict: 'unverified', evidence: '' },
                  ],
                })) {
                  pendingFocusRef.current = { kind: 'verdict', index: nextIndex }
                }
              }}
            >
              + Добавить вердикт
            </button>
          </div>
        </header>

        {analysis.hypothesis_verdicts.length === 0 ? (
          <p className="research-flow-empty-inline">
            Вердиктов пока нет — добавьте вручную или перенесите гипотезы из плана.
          </p>
        ) : (
          <div className="research-verdict-list">
            {analysis.hypothesis_verdicts.map((item, index) => (
              <div key={index} className="research-verdict-card">
                <div className="research-verdict-top">
                  <input
                    ref={element => {
                      verdictInputRefs.current[index] = element
                    }}
                    maxLength={1000}
                    className="research-flow-input"
                    aria-label={`Гипотеза ${index + 1}`}
                    placeholder="Формулировка гипотезы"
                    value={item.hypothesis}
                    onChange={event =>
                      commit({
                        ...analysis,
                        hypothesis_verdicts: analysis.hypothesis_verdicts.map((row, idx) =>
                          idx === index ? { ...row, hypothesis: event.target.value } : row,
                        ),
                      })
                    }
                  />
                  <select
                    className="research-flow-select"
                    aria-label={`Статус гипотезы ${index + 1}`}
                    value={item.verdict}
                    onChange={event =>
                      commit({
                        ...analysis,
                        hypothesis_verdicts: analysis.hypothesis_verdicts.map((row, idx) =>
                          idx === index
                            ? { ...row, verdict: event.target.value as HypothesisVerdict }
                            : row,
                        ),
                      })
                    }
                  >
                    {VERDICT_OPTIONS.map(verdict => (
                      <option key={verdict} value={verdict}>
                        {HYPOTHESIS_VERDICT_LABELS[verdict]}
                      </option>
                    ))}
                  </select>
                  <IconButton
                    icon="research-remove"
                    label={`Удалить вердикт ${index + 1}`}
                    onClick={() =>
                      commit({
                        ...analysis,
                        hypothesis_verdicts: analysis.hypothesis_verdicts.filter(
                          (_, idx) => idx !== index,
                        ),
                      })
                    }
                  />
                </div>
                <input
                  maxLength={1000}
                  className="research-flow-input"
                  aria-label={`Доказательства по гипотезе ${index + 1}`}
                  placeholder="Доказательства и ссылки на коды материалов (например: M01, R02)"
                  value={item.evidence}
                  onChange={event =>
                    commit({
                      ...analysis,
                      hypothesis_verdicts: analysis.hypothesis_verdicts.map((row, idx) =>
                        idx === index ? { ...row, evidence: event.target.value } : row,
                      ),
                    })
                  }
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="research-section" data-search-field="research_analysis:next_actions" tabIndex={-1} onFocus={() => onFieldFocus?.('next_actions')}>
        <header>
          <h2>Следующие шаги</h2>
          <button
            type="button"
            className="research-flow-ghost"
            disabled={analysis.next_actions.length >= MAX_ANALYSIS_ITEMS}
            onClick={() => {
              const nextIndex = analysis.next_actions.length
              if (commit({
                ...analysis,
                next_actions: [...analysis.next_actions, ''],
              })) {
                pendingFocusRef.current = { kind: 'action', index: nextIndex }
              }
            }}
          >
            + Добавить действие
          </button>
        </header>
        {analysis.next_actions.length === 0 ? (
          <p className="research-flow-empty-inline">
            Следующих шагов пока нет — нажмите «Добавить действие», чтобы зафиксировать действия после анализа.
          </p>
        ) : (
          <ol className="research-list">
            {analysis.next_actions.map((action, index) => (
              <li key={index}>
                <span aria-hidden="true">{index + 1}</span>
                <input
                  ref={element => {
                    actionInputRefs.current[index] = element
                  }}
                  maxLength={1000}
                  aria-label={`Следующий шаг ${index + 1}`}
                  placeholder="Опишите следующий шаг после анализа"
                  value={action}
                  onChange={event =>
                    commit({
                      ...analysis,
                      next_actions: analysis.next_actions.map((entry, idx) =>
                        idx === index ? event.target.value : entry,
                      ),
                    })
                  }
                />
                <IconButton
                  icon="research-remove"
                  label={`Удалить следующий шаг ${index + 1}`}
                  onClick={() =>
                    commit({
                      ...analysis,
                      next_actions: analysis.next_actions.filter((_, idx) => idx !== index),
                    })
                  }
                />
              </li>
            ))}
          </ol>
        )}
      </section>

      {impactMap}

      {sizeError && (
        <p className="field-error" role="alert">
          {sizeError}
        </p>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
