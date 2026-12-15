import { useRef, type ReactNode } from 'react'
import { researchMethods, type Hypothesis, type ResearchItem, type ResearchPlan, type ResearchTask } from '../api/artifacts'
import type { MaterialCreate, MaterialOut, MaterialUpdate, ResearchAnalysisData } from '../api/types'
import { IconButton } from './Icon'
import { ResearchAnalysisView, ResearchMaterialsView, type MaterialEditorDispatch, type MaterialEditorState } from './ResearchMaterials'
import { formatArtifactSaveStatus, type SaveStatus } from './useSaveQueue'
import './research.css'

export type ResearchSubtab = 'plan' | 'materials' | 'analysis'

export function resolveResearchNextStep(
  plan: Pick<ResearchPlan, 'goals' | 'questions'>,
  materialsCount: number,
): { text: string; actionLabel?: string; targetTab?: ResearchSubtab } {
  const hasGoal = plan.goals.some(item => item.text.trim().length > 0)
  const hasQuestion = plan.questions.some(item => item.text.trim().length > 0)
  if (!hasGoal || !hasQuestion) {
    return {
      text: 'Ориентир: заполните минимум 1 цель и 1 исследовательский вопрос, чтобы зафиксировать фокус плана.',
    }
  }
  if (materialsCount === 0) {
    return {
      text: 'Ориентир: план готов — добавьте интервью или заметку во вкладке «Материалы».',
      actionLabel: 'Перейти к материалам',
      targetTab: 'materials',
    }
  }
  return {
    text: `Ориентир: загружено материалов ${materialsCount} — разберите их во вкладке «Анализ» с ИИ-тренером.`,
    actionLabel: 'Перейти к анализу',
    targetTab: 'analysis',
  }
}

/** Считает сводку свёрнутых секций плана исследования и признак незаполненных полей, блокирующих «Готово». */
export function summarizeResearchCollapsedSections(plan: ResearchPlan) {
  const hypothesesCount = plan.hypotheses.length
  const hasBlankHypothesisStub = plan.hypotheses.some(
    item => !item.text.trim() && !item.method.trim() && !item.criterion.trim(),
  )
  const methodsCount = (plan.methods ?? []).filter(item => item.trim().length > 0).length
  const tasksCount = plan.tasks.filter(
    task => task.text.trim() || task.deadline.trim() || task.owner.trim(),
  ).length
  const hasOutcomes = plan.outcomes.trim().length > 0
  const extraNeedsFill = tasksCount === 0 || !hasOutcomes
  const extraSummary = `методов: ${methodsCount} · задач: ${tasksCount} · результаты: ${hasOutcomes ? 'есть' : 'нет'}`
  return {
    hypothesesCount,
    hasBlankHypothesisStub,
    methodsCount,
    tasksCount,
    hasOutcomes,
    extraNeedsFill,
    extraSummary,
  }
}

function addItem() {
  return { id: crypto.randomUUID(), text: '' }
}

function replaceItem<T extends ResearchItem>(rows: T[], id: string, change: Partial<Omit<T, 'id'>>) {
  return rows.map(row => row.id === id ? { ...row, ...change } : row)
}

function ResearchList({ title, label, rows, onChange, onFocus, searchField }: {
  title: string
  label: string
  rows: ResearchItem[]
  onChange: (rows: ResearchItem[]) => void
  onFocus: () => void
  searchField?: string
}) {
  const pendingIndex = useRef<number | null>(null)
  return (
    <section className="research-section" data-search-field={searchField} tabIndex={searchField ? -1 : undefined}>
      <header><h2>{title}</h2><button type="button" className="research-flow-ghost" disabled={rows.length >= 50} onClick={() => {
        if (rows.length >= 50) return
        const row = addItem()
        pendingIndex.current = rows.length
        onChange([...rows, row])
      }}>Добавить {label === 'Цель' ? 'цель' : label.toLowerCase()}</button></header>
      <ol className="research-list">
        {rows.map((row, index) => (
          <li key={row.id}>
            <span aria-hidden="true">{index + 1}</span>
            <input aria-label={`${label} ${index + 1}`} placeholder={`Введите: ${label.toLowerCase()}`}
              ref={element => {
                if (element && pendingIndex.current === index) {
                  pendingIndex.current = null
                  element.focus()
                }
              }}
              maxLength={500}
              value={row.text}
              onFocus={onFocus}
              onChange={event => onChange(replaceItem(rows, row.id, { text: event.target.value }))} />
            <IconButton icon="research-remove" label={`Удалить: ${label} ${index + 1}`}
              onClick={() => onChange(rows.filter(item => item.id !== row.id))} />
          </li>
        ))}
      </ol>
    </section>
  )
}

const taskColumns = [
  ['text', 'Действие'], ['deadline', 'Срок'], ['owner', 'Ответственный'],
] as const

export function Research({
  plan,
  onChange,
  error,
  saveStatus,
  activeTab = 'plan',
  onTabChange,
  materials = [],
  materialEditor,
  setMaterialEditor,
  onSaveMaterial,
  analysis,
  onChangeAnalysis,
  analysisError,
  analysisSaveStatus,
  onFieldFocus,
  onAnalyzeMaterial,
  onOpenMaterial,
  focusedMaterialId,
  decisionTrail,
  impactMap,
}: {
  plan: ResearchPlan
  onChange: (plan: ResearchPlan) => void
  error: string
  saveStatus?: SaveStatus
  activeTab?: ResearchSubtab
  onTabChange?: (tab: ResearchSubtab) => void
  materials?: MaterialOut[]
  materialEditor: MaterialEditorState
  setMaterialEditor: MaterialEditorDispatch
  onSaveMaterial?: (id: string | null, payload: MaterialCreate & MaterialUpdate) => Promise<MaterialOut | undefined>
  analysis?: ResearchAnalysisData
  onChangeAnalysis?: (next: ResearchAnalysisData) => void
  analysisError?: string
  analysisSaveStatus?: SaveStatus
  onFieldFocus?: (field: string) => void
  onAnalyzeMaterial?: (code: string) => void
  onOpenMaterial?: (materialId: string) => void
  focusedMaterialId?: string | null
  decisionTrail?: ReactNode
  impactMap?: ReactNode
}) {
  const pendingResearchFocus = useRef<string | null>(null)
  const planStatus = formatArtifactSaveStatus(saveStatus, error)
  const analysisStatus = formatArtifactSaveStatus(analysisSaveStatus, analysisError)
  const nextStep = resolveResearchNextStep(plan, materials.length)
  const collapsed = summarizeResearchCollapsedSections(plan)
  function changeTab(tab: ResearchSubtab) {
    if (tab !== activeTab) onTabChange?.(tab)
  }

  function editHypothesis(id: string, change: Partial<Hypothesis>) {
    onChange({ ...plan, hypotheses: replaceItem(plan.hypotheses, id, change) })
  }

  function editTask(id: string, change: Partial<ResearchTask>) {
    onChange({ ...plan, tasks: replaceItem(plan.tasks, id, change) })
  }

  return (
    <div className="artifact research">
      <div className="research-top">
        <h1>
          {activeTab === 'materials'
            ? 'Материалы исследований'
            : activeTab === 'analysis'
              ? 'Анализ исследований'
              : 'План продуктового исследования'}
        </h1>
        {onTabChange && (
          <div className="research-subtabs" role="tablist" aria-label="Разделы исследования">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'plan'}
              className={activeTab === 'plan' ? 'research-subtab research-subtab--active' : 'research-subtab'}
              onClick={() => changeTab('plan')}
            >
              План
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'materials'}
              className={activeTab === 'materials' ? 'research-subtab research-subtab--active' : 'research-subtab'}
              onClick={() => changeTab('materials')}
            >
              Материалы ({materials.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'analysis'}
              className={activeTab === 'analysis' ? 'research-subtab research-subtab--active' : 'research-subtab'}
              onClick={() => changeTab('analysis')}
            >
              Анализ
            </button>
          </div>
        )}
      </div>

      {activeTab !== 'materials' && decisionTrail}

      {activeTab === 'materials' && onSaveMaterial ? (
        <ResearchMaterialsView
          materials={materials}
          editor={materialEditor}
          setEditor={setMaterialEditor}
          onSave={onSaveMaterial}
          focusedMaterialId={focusedMaterialId}
          onAnalyze={onTabChange && onAnalyzeMaterial ? code => {
            onTabChange('analysis')
            onAnalyzeMaterial(code)
          } : undefined}
        />
      ) : activeTab === 'analysis' && analysis && onChangeAnalysis ? (
        <>
          <div className="research-plan-status-bar">
            <span className="research-next-step-text">Разбирайте проведённые материалы с дословными цитатами и решениями команды.</span>
            <span className={`artifact-save-status artifact-save-status--${analysisStatus.tone}`} role="status" aria-live="polite">
              {analysisStatus.label}
            </span>
          </div>
          <ResearchAnalysisView
            analysis={analysis}
            materials={materials}
            planHypotheses={plan.hypotheses}
            onChange={onChangeAnalysis}
            error={analysisError}
            onFieldFocus={onFieldFocus}
            onOpenSource={onOpenMaterial ?? (onTabChange ? id => {
              changeTab('materials')
              requestAnimationFrame(() => document.getElementById(`search-item-${id}`)?.focus())
            } : undefined)}
            impactMap={impactMap}
          />
        </>
      ) : (
        <>
      <div className="research-plan-status-bar">
        <div className="research-next-step">
          <span className="research-next-step-text">{nextStep.text}</span>
          {nextStep.targetTab && nextStep.actionLabel && onTabChange && (
            <button type="button" className="research-flow-ghost" onClick={() => changeTab(nextStep.targetTab!)}>
              {nextStep.actionLabel}
            </button>
          )}
        </div>
        <span className={`artifact-save-status artifact-save-status--${planStatus.tone}`} role="status" aria-live="polite">
          {planStatus.label}
        </span>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <ResearchList title="Цели исследования" label="Цель" rows={plan.goals}
        searchField="research_plan:goals"
        onFocus={() => onFieldFocus?.('goals')}
        onChange={goals => onChange({ ...plan, goals })} />
      <ResearchList title="Исследовательские вопросы" label="Вопрос" rows={plan.questions}
        searchField="research_plan:research_questions"
        onFocus={() => onFieldFocus?.('research_questions')}
        onChange={questions => onChange({ ...plan, questions })} />
      <section className="research-section" data-search-field="research_plan:target_audience" tabIndex={-1}>
        <div className="research-section-meta">
          <h2><label htmlFor="research-audience">Целевая аудитория</label></h2>
          <span className={`artifact-save-status artifact-save-status--${planStatus.tone}`}>
            {planStatus.label}
          </span>
        </div>
        <textarea className="artifact-textarea" id="research-audience" rows={2} maxLength={4000} value={typeof plan.audience === 'string' ? plan.audience : JSON.stringify(plan.audience, null, 2)}
          readOnly={typeof plan.audience !== 'string'}
          onFocus={() => onFieldFocus?.('target_audience')}
          onChange={event => onChange({ ...plan, audience: event.target.value })} />
      </section>
      <details className="research-collapsible research-hypotheses-details">
        <summary>
          <svg className="research-collapsible-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Гипотезы <small>необязательно</small></span>
          {collapsed.hasBlankHypothesisStub && (
            <span className="research-collapsible-required">нужно заполнить</span>
          )}
          <span className="research-collapsible-count">{collapsed.hypothesesCount}</span>
        </summary>
        <section className="research-section" data-search-field="research_plan:hypotheses" tabIndex={-1}>
          <header>
            <h2>Список гипотез</h2>
            <button type="button" className="research-flow-ghost" disabled={plan.hypotheses.length >= 50} onClick={() => {
              if (plan.hypotheses.length >= 50) return
              const row = addItem()
              pendingResearchFocus.current = row.id
              onChange({ ...plan, hypotheses: [...plan.hypotheses, { ...row, method: '', criterion: '' }], expanded: row.id })
            }}>Добавить гипотезу</button>
          </header>
          <div className="research-grid">
            <div className="research-hypothesis-heading"><span>№</span><span>Гипотеза</span></div>
            {plan.hypotheses.length === 0 ? (
              <p className="research-grid-empty">Гипотез пока нет — добавьте первую гипотезу.</p>
            ) : plan.hypotheses.map((row, index) => {
              const open = row.id === plan.expanded
              return (
                <div className="research-hypothesis" key={row.id} onFocus={() => onFieldFocus?.('hypotheses')}>
                  <div className="research-hypothesis-row">
                    <span aria-hidden="true">{index + 1}</span>
                    {open ? <textarea aria-label={`Гипотеза ${index + 1}`} placeholder="Сформулируйте гипотезу"
                      ref={element => {
                        if (element && pendingResearchFocus.current === row.id) {
                          pendingResearchFocus.current = null
                          element.focus()
                        }
                      }}
                      maxLength={1000} rows={1} value={row.text} onChange={event => editHypothesis(row.id, { text: event.target.value })} />
                      : <button type="button" className="research-hypothesis-summary"
                        onClick={() => onChange({ ...plan, expanded: row.id })}>{row.text || 'Сформулируйте гипотезу'}</button>}
                    <IconButton icon="research-chevron" label={open ? 'Свернуть гипотезу' : 'Раскрыть гипотезу'}
                      aria-expanded={open} aria-controls={`research-hypothesis-${row.id}`}
                      onClick={() => onChange({ ...plan, expanded: open ? null : row.id })} />
                  </div>
                  <div id={`research-hypothesis-${row.id}`} className="research-hypothesis-details" hidden={!open}>
                    <label>Способ проверки
                      <select value={row.method} onChange={event => editHypothesis(row.id, { method: event.target.value })}>
                        <option value="">Выберите способ</option>
                        {researchMethods.map(method => <option key={method}>{method}</option>)}
                      </select>
                    </label>
                    <label>Критерий проверки
                      <input value={row.criterion} placeholder="Укажите критерий" maxLength={1000}
                        onChange={event => editHypothesis(row.id, { criterion: event.target.value })} />
                    </label>
                    <IconButton className="workspace-icon-button research-delete-hypothesis"
                      icon="research-remove" label={`Удалить гипотезу ${index + 1}`}
                      onClick={() => onChange({ ...plan, hypotheses: plan.hypotheses.filter(item => item.id !== row.id), expanded: null })} />
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </details>
      <details className="research-more research-collapsible">
        <summary>
          <svg className="research-collapsible-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Методы, план проведения и ожидаемые результаты</span>
          {collapsed.extraNeedsFill && (
            <span className="research-collapsible-required">нужно заполнить</span>
          )}
          <span className="research-collapsible-meta">{collapsed.extraSummary}</span>
        </summary>
      <ResearchList title="Методы исследования" label="Метод"
        searchField="research_plan:methods"
        rows={(plan.methods ?? []).map((text, index) => ({ id: String(index), text }))}
        onFocus={() => onFieldFocus?.('methods')}
        onChange={rows => onChange({ ...plan, methods: rows.map(row => row.text) })} />
      <section className="research-section" data-search-field="research_plan:action_plan" tabIndex={-1}>
        <header><h2>План проведения</h2><button type="button" className="research-flow-ghost" disabled={plan.tasks.length >= 50}
          onClick={() => {
            if (plan.tasks.length >= 50) return
            const row = addItem()
            pendingResearchFocus.current = row.id
            onChange({ ...plan, tasks: [...plan.tasks, { ...row, deadline: '', owner: '' }] })
          }}>Добавить задачу</button></header>
        <div className="research-grid">
          <table>
            <thead><tr>{taskColumns.map(([key, title]) => <th key={key} scope="col">{title}</th>)}</tr></thead>
            <tbody>{plan.tasks.length === 0 ? (
              <tr className="research-table-empty-row">
                <td colSpan={3}>Добавьте задачу, чтобы запланировать интервью, опрос или эксперимент.</td>
              </tr>
            ) : plan.tasks.map((task, index) => (
              <tr key={task.id}>
                {taskColumns.map(([key, title]) => (
                  <td key={key} data-label={title}>
                    <input aria-label={`${title}, строка ${index + 1}`} value={task[key]}
                      ref={element => {
                        if (element && key === 'text' && pendingResearchFocus.current === task.id) {
                          pendingResearchFocus.current = null
                          element.focus()
                        }
                      }}
                      onFocus={() => onFieldFocus?.('action_plan')}
                      maxLength={key === 'text' ? 1000 : 200}
                      onChange={event => editTask(task.id, { [key]: event.target.value })} />
                    {key === 'owner' && <IconButton className="workspace-icon-button research-delete-task"
                      icon="research-remove" label={`Удалить задачу ${index + 1}`}
                      onClick={() => onChange({ ...plan, tasks: plan.tasks.filter(item => item.id !== task.id) })} />}
                  </td>
                ))}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      <section className="research-section" data-search-field="research_plan:expected_results" tabIndex={-1}>
        <h2><label htmlFor="research-outcomes">Ожидаемые результаты</label></h2>
        <textarea className="artifact-textarea" id="research-outcomes" rows={2} maxLength={4000} value={plan.outcomes}
          onFocus={() => onFieldFocus?.('expected_results')}
          onChange={event => onChange({ ...plan, outcomes: event.target.value })} />
      </section>
      </details>
        </>
      )}
    </div>
  )
}
