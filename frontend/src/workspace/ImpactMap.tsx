import { useEffect, useState } from 'react'
import { listArtifactVersions } from '../api/artifacts'
import {
  OVERVIEW_MODULE_TITLES,
  moduleKeyToToolId,
  type ProjectOverviewModuleKey,
} from '../api/projects'
import type {
  ArtifactVersionInfo,
  MaterialOut,
  ProjectOverviewOut,
  ResearchAnalysisData,
} from '../api/types'
import { cleanCitedSources } from './DecisionTrail'
import type { ToolId } from './panels'
import './impactMap.css'

export interface ImpactMapSource {
  code: string
  materialId: string | null
  title: string | null
}

export interface ImpactMapTarget {
  key: string
  title: string
  toolId: ToolId | null
  triggerTitle: string | null
  focusHint: string | null
}

export interface ImpactMapModel {
  sources: ImpactMapSource[]
  decisionSummary: string | null
  decisionRationale: string | null
  authorName: string | null
  version: number | null
  targets: ImpactMapTarget[]
}

const TARGET_FOCUS_HINTS: Partial<Record<ProjectOverviewModuleKey, string>> = {
  smarter: 'Критерии цели и измеримость',
  canvas: 'Проблема, ЦП и сегменты',
  story_map: 'Роли, цели и задачи',
  research_plan: 'Гипотезы и вопросы',
}

function truncateText(text: string | null | undefined, maxLength = 220): string | null {
  const cleaned = typeof text === 'string' ? text.trim() : ''
  if (!cleaned) return null
  if (cleaned.length <= maxLength) return cleaned
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`
}

/** Собирает компактную модель карты последствий только из существующих серверных данных. */
export function buildImpactMapModel({
  overview,
  latestAnalysisVersion,
  analysis,
  materials,
  onlyAnalysisTriggered = false,
}: {
  overview: ProjectOverviewOut
  latestAnalysisVersion: ArtifactVersionInfo | null
  analysis: ResearchAnalysisData | null
  materials: readonly MaterialOut[]
  onlyAnalysisTriggered?: boolean
}): ImpactMapModel {
  const reviewModules = overview.phases
    .flatMap(phase => phase.modules)
    .filter(mod => mod.needs_review && (!onlyAnalysisTriggered || mod.review_trigger === 'research_analysis'))

  if (reviewModules.length === 0) {
    return {
      sources: [],
      decisionSummary: null,
      decisionRationale: null,
      authorName: null,
      version: null,
      targets: [],
    }
  }

  const triggeredByAnalysis = reviewModules.some(mod => mod.review_trigger === 'research_analysis')
  const versionCodes = triggeredByAnalysis ? cleanCitedSources(latestAnalysisVersion?.cited_source_ids) : []
  const fallbackCodes = !triggeredByAnalysis
    ? []
    : versionCodes.length > 0
      ? versionCodes
      : cleanCitedSources(analysis?.findings.flatMap(item => item.cited_source_ids) ?? [])

  const materialsByCode = new Map<string, MaterialOut>()
  for (const item of materials) {
    materialsByCode.set(item.code.trim(), item)
  }

  const sources: ImpactMapSource[] = fallbackCodes.map(code => {
    const matched = materialsByCode.get(code)
    return {
      code,
      materialId: matched?.id ?? null,
      title: matched?.title ?? null,
    }
  })

  const decisionSummary = triggeredByAnalysis
    ? (truncateText(latestAnalysisVersion?.summary) ?? truncateText(analysis?.summary))
    : null
  const decisionRationale = triggeredByAnalysis
    ? truncateText(latestAnalysisVersion?.rationale, 240)
    : null
  const authorName = triggeredByAnalysis ? (latestAnalysisVersion?.author_name?.trim() || null) : null
  const version =
    triggeredByAnalysis &&
    typeof latestAnalysisVersion?.version === 'number' &&
    latestAnalysisVersion.version > 0
      ? latestAnalysisVersion.version
      : null

  const targets: ImpactMapTarget[] = reviewModules.map(mod => {
    const modKey = mod.key as ProjectOverviewModuleKey
    const title =
      mod.title.trim() ||
      (Object.hasOwn(OVERVIEW_MODULE_TITLES, mod.key)
        ? OVERVIEW_MODULE_TITLES[modKey]
        : mod.key)

    const rawTrigger = mod.review_trigger
    const triggerTitle =
      typeof rawTrigger === 'string' &&
      rawTrigger !== mod.key &&
      Object.hasOwn(OVERVIEW_MODULE_TITLES, rawTrigger)
        ? OVERVIEW_MODULE_TITLES[rawTrigger as ProjectOverviewModuleKey]
        : null

    return {
      key: mod.key,
      title,
      toolId: moduleKeyToToolId(mod.key),
      triggerTitle,
      focusHint: Object.hasOwn(TARGET_FOCUS_HINTS, mod.key)
        ? TARGET_FOCUS_HINTS[modKey] ?? null
        : null,
    }
  })

  return {
    sources,
    decisionSummary,
    decisionRationale,
    authorName,
    version,
    targets,
  }
}

/** Read-only карта последствий исследования: источник -> решение -> затронутые разделы. */
export function ImpactMap({
  model,
  onOpenMaterial,
  onOpenTool,
  onOpenAnalysis,
  variant = 'overview',
}: {
  model: ImpactMapModel
  onOpenMaterial?: (materialId: string) => void
  onOpenTool?: (toolId: ToolId) => void
  onOpenAnalysis?: () => void
  variant?: 'overview' | 'analysis'
}) {
  if (model.targets.length === 0) return null

  const fallbackTriggerTitle = model.targets[0]?.triggerTitle ?? null
  const hasDecision = Boolean(model.decisionSummary || model.decisionRationale)

  return (
    <aside
      className={`impact-map impact-map--${variant}`}
      aria-label="Карта последствий исследования"
    >
      <div className="impact-map-header">
        <strong className="impact-map-title">Карта последствий</strong>
        <div className="impact-map-header-actions">
          {model.version !== null && (
            <span className="impact-map-meta">
              Анализ v{model.version}
              {model.authorName ? ` · ${model.authorName}` : ''}
            </span>
          )}
          {variant === 'overview' && (onOpenAnalysis || onOpenTool) && (
            <button
              type="button"
              className="impact-map-more-link"
              onClick={() => (onOpenAnalysis ? onOpenAnalysis() : onOpenTool?.('research'))}
            >
              Подробнее в Анализе
            </button>
          )}
        </div>
      </div>

      <ol className="impact-map-steps">
        <li className="impact-map-step">
          <span className="impact-map-step-label">Источник</span>
          <div className="impact-map-chips">
            {model.sources.length > 0 ? (
              model.sources.map(src =>
                src.materialId && onOpenMaterial ? (
                  <button
                    key={src.code}
                    type="button"
                    className="impact-map-source-btn"
                    title={src.title ? `Открыть ${src.code}: ${src.title}` : `Открыть ${src.code}`}
                    onClick={() => onOpenMaterial(src.materialId!)}
                  >
                    {src.code}
                  </button>
                ) : (
                  <span
                    key={src.code}
                    className="impact-map-source-pill"
                    title={src.title ?? undefined}
                  >
                    {src.code}
                  </span>
                ),
              )
            ) : (
              <span className="impact-map-source-pill">
                {fallbackTriggerTitle ?? 'Обновлённый этап'}
              </span>
            )}
          </div>
        </li>

        {hasDecision && (
          <li className="impact-map-step">
            <span className="impact-map-step-label">Принятое решение</span>
            <div className="impact-map-decision">
              {model.decisionSummary && (
                <p className="impact-map-decision-summary">{model.decisionSummary}</p>
              )}
              {model.decisionRationale && (
                <p className="impact-map-decision-rationale">Причина: {model.decisionRationale}</p>
              )}
            </div>
          </li>
        )}

        <li className="impact-map-step">
          <span className="impact-map-step-label">Что пересмотреть</span>
          <div className="impact-map-targets">
            {model.targets.map(target =>
              target.toolId && onOpenTool ? (
                <button
                  key={target.key}
                  type="button"
                  className="impact-map-target-btn"
                  title={target.focusHint ?? undefined}
                  onClick={() => onOpenTool(target.toolId!)}
                >
                  <span className="impact-map-target-name">{target.title}</span>
                  {variant !== 'overview' && target.focusHint && (
                    <span className="impact-map-target-hint">{target.focusHint}</span>
                  )}
                  <span aria-hidden="true">→</span>
                </button>
              ) : (
                <span key={target.key} className="impact-map-target-pill">
                  {target.title}
                </span>
              ),
            )}
          </div>
        </li>
      </ol>
    </aside>
  )
}

/** Загружает последнюю подтверждённую версию анализа и рендерит ImpactMap при наличии устаревших разделов. */
export function ProjectImpactMap({
  projectId,
  overview,
  analysis,
  analysisVersion,
  materials,
  onOpenMaterial,
  onOpenTool,
  onOpenAnalysis,
  variant = 'overview',
}: {
  projectId: string
  overview: ProjectOverviewOut
  analysis: ResearchAnalysisData | null
  analysisVersion: number
  materials: readonly MaterialOut[]
  onOpenMaterial?: (materialId: string) => void
  onOpenTool?: (toolId: ToolId) => void
  onOpenAnalysis?: () => void
  variant?: 'overview' | 'analysis'
}) {
  const hasNeedsReview = overview.phases.some(phase => phase.modules.some(mod => mod.needs_review))
  const needsAnalysisTrace = overview.phases.some(phase =>
    phase.modules.some(mod => mod.needs_review && mod.review_trigger === 'research_analysis'),
  )
  const requestKey = `${projectId}:${analysisVersion}`
  const [loaded, setLoaded] = useState<{
    key: string
    entry: ArtifactVersionInfo | null
  } | null>(null)

  useEffect(() => {
    if (!needsAnalysisTrace || analysisVersion <= 0) return
    const controller = new AbortController()
    void listArtifactVersions(projectId, 'research_analysis', { signal: controller.signal })
      .then(items => {
        if (controller.signal.aborted) return
        setLoaded({ key: requestKey, entry: items[0] ?? null })
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoaded(current => (current?.key === requestKey ? current : { key: requestKey, entry: null }))
        }
      })
    return () => controller.abort()
  }, [needsAnalysisTrace, projectId, analysisVersion, requestKey])

  if (!hasNeedsReview) return null
  if (variant === 'analysis' && !needsAnalysisTrace) return null

  const latestVersion = loaded && loaded.key === requestKey ? loaded.entry : null
  const model = buildImpactMapModel({
    overview,
    latestAnalysisVersion: latestVersion,
    analysis,
    materials,
    onlyAnalysisTriggered: variant === 'analysis',
  })

  return (
    <ImpactMap
      model={model}
      onOpenMaterial={onOpenMaterial}
      onOpenTool={onOpenTool}
      onOpenAnalysis={onOpenAnalysis}
      variant={variant}
    />
  )
}
