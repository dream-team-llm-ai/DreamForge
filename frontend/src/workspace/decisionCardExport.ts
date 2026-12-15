import { CANVAS_BLOCK_META, smarterCriteria } from '../api/artifacts'
import type { ArtifactModule, ArtifactVersionDetail, JsonObject } from '../api/types'
import { cleanCitedSources, VERSION_SOURCE_LABELS } from './DecisionTrail'
import { artifactLabels, enumLabels, fieldLabels, hiddenFields } from './ProjectDocument'

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi

export interface DecisionCardExportInput {
  projectTitle?: string | null
  module: ArtifactModule
  moduleLabel?: string
  version: ArtifactVersionDetail
  previousVersion?: ArtifactVersionDetail | null
  includeAuthorName?: boolean
  includeHandoffExercise?: boolean
  needsReview?: boolean
  reviewTrigger?: string | null
}

/** Возвращает имя файла для экспорта карточки решения в Markdown. */
export function decisionCardFilename(module: ArtifactModule, version: number): string {
  return `decision-${module}-v${version}.md`
}

/** Маскирует email-адреса в экспортируемых строках, чтобы ПДн не попадали в карточку. */
export function stripEmails(value: string): string {
  return value.replace(EMAIL_PATTERN, '[email скрыт]')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyValue(value: unknown): boolean {
  if (value == null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.some(isNonEmptyValue)
  if (isRecord(value)) {
    return Object.entries(value).some(([k, v]) => !hiddenFields.has(k) && isNonEmptyValue(v))
  }
  return false
}

function formatDateRu(iso: string): string {
  const trimmed = iso.trim()
  if (!trimmed) return '—'
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (dateOnlyMatch) return `${dateOnlyMatch[3]}.${dateOnlyMatch[2]}.${dateOnlyMatch[1]}`
  const parsed = new Date(trimmed)
  if (!Number.isNaN(parsed.getTime())) {
    const day = String(parsed.getDate()).padStart(2, '0')
    const month = String(parsed.getMonth() + 1).padStart(2, '0')
    return `${day}.${month}.${parsed.getFullYear()}`
  }
  return stripEmails(trimmed)
}

function formatLabel(key: string): string {
  return fieldLabels[key] ?? key.replaceAll('_', ' ')
}

function formatScalar(value: unknown, key?: string): string | null {
  if (value == null) return null
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const mapped = key ? enumLabels[key]?.[trimmed] ?? trimmed : trimmed
  return stripEmails(mapped)
}

function formatTextWithSources(record: Record<string, unknown>, visibleKeys: string[]): string | null {
  if (!visibleKeys.includes('text')) return null
  const onlyTextAndSources = visibleKeys.every(k => k === 'text' || k === 'cited_source_ids')
  if (!onlyTextAndSources) return null
  const text = formatScalar(record.text, 'text')
  if (!text) return null
  const cited = cleanCitedSources(
    Array.isArray(record.cited_source_ids) ? (record.cited_source_ids as string[]) : undefined,
  )
  if (!cited.length) return text
  const safeCodes = cited.map(code => `\`${stripEmails(code)}\``).join(', ')
  return `${text} (источники: ${safeCodes})`
}

function formatValueLines(value: unknown, indent: string, key?: string): string[] {
  const scalar = formatScalar(value, key)
  if (scalar !== null) return [`${indent}${scalar}`]

  if (Array.isArray(value)) {
    const lines: string[] = []
    for (const item of value) {
      if (!isNonEmptyValue(item)) continue
      const itemScalar = formatScalar(item)
      if (itemScalar !== null) {
        lines.push(`${indent}- ${itemScalar}`)
        continue
      }
      if (isRecord(item)) {
        const subLines = formatRecordInlineOrNested(item, indent)
        lines.push(...subLines)
      }
    }
    return lines
  }

  if (isRecord(value)) {
    return formatRecordFields(value, indent)
  }

  return []
}

function visibleRecordEntries(record: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(record).filter(([k, v]) => !hiddenFields.has(k) && isNonEmptyValue(v))
}

function formatRecordInlineOrNested(record: Record<string, unknown>, indent: string): string[] {
  const entries = visibleRecordEntries(record)
  if (!entries.length) return []

  const textShortcut = formatTextWithSources(
    record,
    entries.map(([k]) => k),
  )
  if (textShortcut !== null) return [`${indent}- ${textShortcut}`]

  const allScalars = entries.every(([k, v]) => formatScalar(v, k) !== null)
  if (allScalars) {
    const parts = entries
      .map(([k, v]) => {
        const formatted = formatScalar(v, k)
        return formatted ? `**${formatLabel(k)}:** ${formatted}` : null
      })
      .filter((part): part is string => part !== null)
    return parts.length ? [`${indent}- ${parts.join('; ')}`] : []
  }

  const lines: string[] = []
  entries.forEach(([k, v], idx) => {
    const prefix = idx === 0 ? `${indent}- ` : `${indent}  `
    const scalar = formatScalar(v, k)
    if (scalar !== null) {
      lines.push(`${prefix}**${formatLabel(k)}:** ${scalar}`)
    } else {
      lines.push(`${prefix}**${formatLabel(k)}:**`)
      lines.push(...formatValueLines(v, `${indent}  `, k))
    }
  })
  return lines
}

function formatRecordFields(record: Record<string, unknown>, indent: string): string[] {
  const entries = visibleRecordEntries(record)
  if (!entries.length) return []
  const textShortcut = formatTextWithSources(
    record,
    entries.map(([k]) => k),
  )
  if (textShortcut !== null) return [`${indent}${textShortcut}`]

  const lines: string[] = []
  for (const [k, v] of entries) {
    lines.push(...formatKeyedField(k, v, indent))
  }
  return lines
}

function formatKeyedField(key: string, value: unknown, indent: string, emptyFallback?: string): string[] {
  const label = formatLabel(key)
  if (!isNonEmptyValue(value)) {
    return emptyFallback ? [`${indent}- **${label}:** ${emptyFallback}`] : []
  }

  const scalar = formatScalar(value, key)
  if (scalar !== null) {
    return [`${indent}- **${label}:** ${scalar}`]
  }

  if (Array.isArray(value)) {
    const itemLines = formatValueLines(value, `${indent}  `, key)
    if (!itemLines.length) {
      return emptyFallback ? [`${indent}- **${label}:** ${emptyFallback}`] : []
    }
    return [`${indent}- **${label}:**`, ...itemLines]
  }

  if (isRecord(value)) {
    const nested = formatRecordFields(value, `${indent}  `)
    if (!nested.length) {
      return emptyFallback ? [`${indent}- **${label}:** ${emptyFallback}`] : []
    }
    return [`${indent}- **${label}:**`, ...nested]
  }

  return []
}

function collectExportCitedSources(version: ArtifactVersionDetail): string[] {
  const collected: string[] = [...(version.cited_source_ids ?? [])]
  const findings = version.data?.findings
  if (Array.isArray(findings)) {
    for (const item of findings) {
      if (isRecord(item) && Array.isArray(item.cited_source_ids)) {
        for (const code of item.cited_source_ids) {
          if (typeof code === 'string') collected.push(code)
        }
      }
    }
  }
  return cleanCitedSources(collected).map(code => stripEmails(code))
}

function collectChangedKeys(prev: JsonObject, curr: JsonObject): string[] {
  const keys = new Set([...Object.keys(prev), ...Object.keys(curr)])
  const changed: string[] = []
  for (const key of keys) {
    if (hiddenFields.has(key)) continue
    if (JSON.stringify(prev[key]) !== JSON.stringify(curr[key])) {
      changed.push(key)
    }
  }
  return changed
}

/** Очищает имя автора от email и возвращает null, если после маскирования имени не осталось. */
export function sanitizeAuthorName(name: string | null | undefined): string | null {
  const trimmed = name?.trim()
  if (!trimmed) return null
  const sanitized = stripEmails(trimmed).trim()
  if (!sanitized || sanitized === '[email скрыт]') return null
  return sanitized
}

function buildPendingChecks(
  module: ArtifactModule,
  data: JsonObject,
  needsReview?: boolean,
  reviewTrigger?: string | null,
): string[] {
  const checks: string[] = []

  if (needsReview) {
    const triggerKey = reviewTrigger?.trim()
    const triggerLabel = triggerKey
      ? (artifactLabels as Record<string, string>)[triggerKey] ?? triggerKey
      : null
    const triggerNote = triggerLabel ? ` (обновился раздел «${stripEmails(triggerLabel)}»)` : ''
    checks.push(`- [ ] Раздел отмечен «Нужно пересмотреть»${triggerNote}`)
  }

  if (module === 'research_analysis') {
    const nextActions = Array.isArray(data.next_actions) ? data.next_actions : []
    for (const action of nextActions) {
      const text = formatScalar(action)
      if (text) checks.push(`- [ ] Следующий шаг: ${text}`)
    }
    const verdicts = Array.isArray(data.hypothesis_verdicts) ? data.hypothesis_verdicts : []
    for (const item of verdicts) {
      if (!isRecord(item)) continue
      const verdict = typeof item.verdict === 'string' ? item.verdict : ''
      if (verdict === 'inconclusive' || verdict === 'unverified') {
        const statement = formatScalar(item.hypothesis) ?? 'Гипотеза без формулировки'
        const verdictLabel = enumLabels.verdict?.[verdict] ?? verdict
        checks.push(`- [ ] Проверить гипотезу (${verdictLabel}): ${statement}`)
      }
    }
  } else if (module === 'research_plan') {
    const hypotheses = Array.isArray(data.hypotheses) ? data.hypotheses : []
    for (const item of hypotheses) {
      if (!isRecord(item)) continue
      const status = typeof item.status === 'string' ? item.status : 'unverified'
      if (status === 'unverified') {
        const statement = formatScalar(item.statement)
        if (statement) checks.push(`- [ ] Проверить гипотезу: ${statement}`)
      }
    }
  } else if (module === 'smarter') {
    for (const criterion of smarterCriteria) {
      if (!isNonEmptyValue(data[criterion.id])) {
        checks.push(`- [ ] Заполнить критерий ${criterion.letter} (${criterion.label})`)
      }
    }
  } else if (module === 'canvas') {
    for (const block of CANVAS_BLOCK_META) {
      if (!isNonEmptyValue(data[block.key])) {
        checks.push(`- [ ] Заполнить блок Lean Canvas «${block.title}»`)
      }
    }
  }

  if (!checks.length) {
    checks.push('- [ ] Проверить актуальность решения после следующих интервью или спринта команды.')
  }

  return checks
}

/**
 * Формирует приватную Markdown-карточку подтверждённой версии решения («Память решений»)
 * из 5 смысловых секций (и опционального 6-го блока упражнения «Передай решение»)
 * без email, токенов и сырых текстов интервью.
 */
export function buildDecisionCardMarkdown(input: DecisionCardExportInput): string {
  const {
    projectTitle,
    module,
    moduleLabel,
    version,
    previousVersion = null,
    includeAuthorName = false,
    includeHandoffExercise = false,
    needsReview = false,
    reviewTrigger = null,
  } = input

  const resolvedModuleLabel = stripEmails((moduleLabel?.trim() || artifactLabels[module] || module))
  const resolvedProjectTitle = projectTitle?.trim()
    ? stripEmails(projectTitle.trim())
    : 'Проект DreamForge'
  const sourceLabel = VERSION_SOURCE_LABELS[version.source] ?? version.source
  const dateLabel = formatDateRu(version.created_at)
  const authorName = includeAuthorName ? sanitizeAuthorName(version.author_name) : null

  const metaLines = [
    `- **Проект:** ${resolvedProjectTitle}`,
    `- **Раздел:** ${resolvedModuleLabel}`,
    `- **Версия:** v${version.version}`,
    `- **Тип правки:** ${sourceLabel}`,
    `- **Дата:** ${dateLabel}`,
  ]
  if (authorName) {
    metaLines.push(`- **Подтвердил(а):** ${authorName}`)
  }

  const changedKeys = previousVersion ? collectChangedKeys(previousVersion.data, version.data) : null

  // 1. Что предполагали
  const section1Lines: string[] = []
  if (previousVersion) {
    if (!changedKeys || changedKeys.length === 0) {
      section1Lines.push(`Содержимое совпадает с версией v${previousVersion.version}.`)
    } else {
      const prevFieldLines: string[] = []
      for (const key of changedKeys) {
        prevFieldLines.push(...formatKeyedField(key, previousVersion.data[key], ''))
      }
      if (prevFieldLines.length > 0) {
        section1Lines.push(...prevFieldLines)
      } else {
        section1Lines.push(`В версии v${previousVersion.version} эти поля ещё не были заполнены.`)
      }
    }
  } else if (version.version <= 1) {
    section1Lines.push('Первая зафиксированная версия раздела.')
  } else {
    section1Lines.push('Предыдущая версия для сравнения недоступна.')
  }

  // 2. На какой материал опирались
  const citedSources = collectExportCitedSources(version)
  const section2Lines = citedSources.length > 0
    ? [`- Обезличенные коды источников: ${citedSources.map(code => `\`${code}\``).join(', ')}`]
    : ['Обезличенные коды источников не привязаны к этой версии.']

  // 3. Что изменили
  const section3Lines: string[] = []
  const cleanSummary = version.summary?.trim() ? stripEmails(version.summary.trim()) : null
  if (cleanSummary) {
    section3Lines.push(`- **Кратко:** ${cleanSummary}`)
  }
  if (previousVersion) {
    if (changedKeys && changedKeys.length > 0) {
      for (const key of changedKeys) {
        section3Lines.push(...formatKeyedField(key, version.data[key], '', '(очищено)'))
      }
    } else if (!cleanSummary) {
      section3Lines.push('Изменений полей относительно предыдущей версии не зафиксировано.')
    }
  } else {
    const visibleEntries = visibleRecordEntries(version.data)
    for (const [key, value] of visibleEntries) {
      section3Lines.push(...formatKeyedField(key, value, ''))
    }
    if (!visibleEntries.length && !cleanSummary) {
      section3Lines.push('Заполненные поля отсутствуют.')
    }
  }

  // 4. Почему согласились
  const cleanRationale = version.rationale?.trim() ? stripEmails(version.rationale.trim()) : null
  const section4Lines = [cleanRationale ?? 'Причина не указана.']

  // 5. Что ещё требует проверки
  const section5Lines = buildPendingChecks(module, version.data, needsReview, reviewTrigger)

  // 6. Бонус «Передай решение» (по явному флагу)
  const section6Lines = includeHandoffExercise
    ? [
        '',
        '## 6. Упражнение «Передай решение» (для напарника)',
        '- [ ] **Что меняется в продукте после этого решения?** Опишите своими словами в 1–2 предложениях.',
        '- [ ] **Какое новое свидетельство из интервью или метрик заставило бы пересмотреть это решение?**',
      ]
    : []

  return [
    `# Карточка решения: ${resolvedModuleLabel} (v${version.version})`,
    '',
    ...metaLines,
    '',
    '## 1. Что предполагали',
    ...section1Lines,
    '',
    '## 2. На какой материал опирались',
    ...section2Lines,
    '',
    '## 3. Что изменили',
    ...section3Lines,
    '',
    '## 4. Почему согласились',
    ...section4Lines,
    '',
    '## 5. Что ещё требует проверки',
    ...section5Lines,
    ...section6Lines,
    '',
  ].join('\n')
}
