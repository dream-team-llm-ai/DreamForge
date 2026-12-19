import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { BACKLOG_TYPE_LABELS } from '../api/backlog'
import { TEAM_REVIEW_KIND_LABELS } from '../api/teamReviews'
import {
  TRAINER_MODE_LABELS,
  stagePrompt,
  starterPrompts,
  type Dialog,
  type DraftOperation,
  type Message,
} from '../api/trainer'
import type {
  BacklogDraftPatch,
  DraftArtifactType,
  DraftOut,
  DraftTargetKind,
  SprintDraftPatch,
  TeamReviewDraftPatch,
  TeamReviewOut,
  TrainerMode,
  TrainerStyle,
  MaterialOut,
} from '../api/types'
import { PrimaryButton } from '../ui'
import { formatStaleRevisions, type SendOverride, type StaleDraftInfo } from './hooks/useWorkspaceTrainer'
import { Icon, IconButton } from './Icon'
import { renderTrainerMarkdown } from './trainerMarkdown'
import './trainer.css'

const PROMPT_ICONS: Record<PromptId, string> = {
  idea: 'prompt-idea',
  route: 'prompt-route',
  search: 'prompt-search',
  method: 'prompt-method',
}
export type PromptId = typeof starterPrompts[number]['id']

const TARGET_KIND_LABELS: Record<DraftTargetKind, string> = {
  artifact: 'Артефакт',
  backlog: 'Бэклог',
  sprint: 'Спринт',
  team_review: 'Встреча',
}

const ARTIFACT_TYPE_LABELS: Record<DraftArtifactType, string> = {
  ikr: 'ИКР',
  research_plan: 'План исследования',
  research_analysis: 'Анализ исследований',
  smarter: 'SMARTER',
  canvas: 'Lean Canvas',
  story_map: 'User Story Map',
  backlog: 'Бэклог',
  sprint: 'Спринт',
  team_review: 'Встреча команды',
}

const TRAINER_ACTION_FORMS = [
  '(?:с?формиру|сформулиру)(?:й(?:те)?|ем|ешь|ете)|с?формировать|сформулировать',
  'состав(?:ь(?:те)?|ить|им|ишь|ите|ляй(?:те)?|лять)',
  'с?дела(?:й(?:те)?|ть|ем|ешь|ете)',
  'созда(?:й(?:те)?|ть|дим|шь|дите|вай(?:те)?|вать)',
  'заполн(?:и(?:те|ть|м|шь)?|яй(?:те)?|ять)',
  'подготов(?:ь(?:те)?|ить|им|ишь|ите)|подготавлива(?:й(?:те)?|ть)',
  'обнов(?:и(?:те|ть|м|шь)?|ляй(?:те)?|лять)',
  '(?:пере)?соб(?:ери(?:те)?|рать|ер[её]м|ер[её]шь|ер[её]те|ирай(?:те)?|ирать)',
  'напиш(?:и(?:те)?|ем|ешь|ете)|написать|пиши(?:те)?|писать',
  'предложи(?:те|ть|м|шь)?|предлаг(?:ай(?:те)?|ать)',
]
const TRAINER_ACTION = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(не\s+(?:(?:надо|нужно)\s+)?)?(?:${TRAINER_ACTION_FORMS.join('|')})(?![\p{L}\p{N}_])`,
  'giu',
)
const TRAINER_TARGET_NAMES = [
  ['smarter', String.raw`smarter|смартер[\p{L}\p{N}_]*`],
  ['ikr', String.raw`икр|идеальн[\p{L}\p{N}_]+\s+конечн[\p{L}\p{N}_]+\s+результат[\p{L}\p{N}_]*`],
  ['canvas', String.raw`(?:lean\s+)?canvas|(?:лин\s+)?канвас[\p{L}\p{N}_]*`],
  ['story_map', String.raw`user\s+story\s+map|usm|карт[\p{L}\p{N}_]*\s+историй`],
  ['research_plan', String.raw`план[\p{L}\p{N}_]*\s+исследовани[\p{L}\p{N}_]*`],
  ['research_analysis', String.raw`анализ[\p{L}\p{N}_]*\s+исследован[\p{L}\p{N}_]*`],
  ['backlog', String.raw`б[эе]клог[\p{L}\p{N}_]*`],
  ['sprint', String.raw`спринт[\p{L}\p{N}_]*`],
  ['team_review', String.raw`встреч(?:а|у|и|е|ей|ам|ами|ах)\s+(?:команд[\p{L}\p{N}_]*|демо|demo)|командн[\p{L}\p{N}_]+\s+встреч[\p{L}\p{N}_]*|ретро(?:спектив[\p{L}\p{N}_]*)?|(?<!запис[иью]\s)(?:демо|demo)|дейли`],
] as const
const TRAINER_TARGETS = TRAINER_TARGET_NAMES.map(([mode, names]) => ({
  mode,
  pattern: new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${names})(?![\p{L}\p{N}_])`, 'iu'),
}))
const TRAINER_SOURCE_MODIFIER =
  String.raw`(?:(?:сохран[её]нн|текущ|утвержд[её]нн|прошл|наш|проверк|уточнени` +
  String.raw`|обсуждени|результат|данн|основ|рамк|материал|итог)[\p{L}\p{N}_]*|этого|этой|этих|уточнить)`
const TRAINER_SOURCE_TARGET = String.raw`(?:${TRAINER_SOURCE_MODIFIER}\s+){0,2}` +
  String.raw`(?:[:«„“"'()]\s*)*(?<![\p{L}\p{N}_])(?:${TRAINER_TARGET_NAMES.map(([, names]) => names).join('|')})(?![\p{L}\p{N}_])(?:\s*[»”“"'()]+)?`
const TRAINER_SOURCE = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?:по|из|для|ради|чтобы|о|об|про|на\s+основе|с\s+уч[её]том` +
  String.raw`|используя|применяя|взяв|опираясь\s+на|исходя\s+из|с\s+помощью|учитывая)\s+` +
  String.raw`${TRAINER_SOURCE_TARGET}(?:(?:\s+и\s+|\s*,\s*)${TRAINER_SOURCE_TARGET})*`,
  'giu',
)

const TRAINER_ITEM_TITLE =
  /(?<![\p{L}\p{N}_])((?:задач|карточк|пункт|шаг|гипотез|вопрос|элемент|названи)[\p{L}\p{N}_]*)\s*(?::\s*)?(?:«[^»]{1,160}»|„[^“]{1,160}“|“[^”]{1,160}”|"[^"]{1,160}"|'[^']{1,160}')/giu
const TRAINER_NEGATED_OBJECT = /^\s*(?:(?:а|но)\s+)?не(?![\p{L}\p{N}_])/iu
const TRAINER_CHUNK_SPLIT = /\s+(?:и|или)\s+|\s*,\s*/iu

function collectActionTargets<T extends string>(
  text: string,
  options: {
    quotedTitle: RegExp
    action: RegExp
    context: RegExp
    chunkSplit: RegExp
    targets: ReadonlyArray<{ key: T; pattern: RegExp }>
  },
): T[] {
  const found = new Set<T>()
  for (const clause of text.replace(options.quotedTitle, '$1 ').split(/[.!?;…\n]/u)) {
    const actions = [...clause.matchAll(options.action)]
    for (const [index, actionMatch] of actions.entries()) {
      if (actionMatch[1]) continue
      const object = clause
        .slice(actionMatch.index + actionMatch[0].length, actions[index + 1]?.index)
        .replace(options.context, ' ')
      for (const chunk of object.split(options.chunkSplit)) {
        if (TRAINER_NEGATED_OBJECT.test(chunk)) continue
        let firstKey: T | undefined
        let firstIndex = chunk.length
        for (const { key, pattern } of options.targets) {
          const match = pattern.exec(chunk)
          if (match && match.index < firstIndex) {
            firstKey = key
            firstIndex = match.index
          }
        }
        if (firstKey) found.add(firstKey)
      }
    }
  }
  return [...found]
}

const TRAINER_MODE_TARGETS = TRAINER_TARGETS.map(({ mode, pattern }) => ({ key: mode, pattern }))

/** Собирает цели действий в порядке упоминания, исключая ссылки на источники. */
export function detectTrainerMultiTargets(text: string, currentMode: TrainerMode): TrainerMode[] {
  if (currentMode === 'general') return []
  return collectActionTargets(text, {
    quotedTitle: TRAINER_ITEM_TITLE,
    action: TRAINER_ACTION,
    context: TRAINER_SOURCE,
    chunkSplit: TRAINER_CHUNK_SPLIT,
    targets: TRAINER_MODE_TARGETS,
  })
}

function singleTrainerModeConflict(targets: TrainerMode[], currentMode: TrainerMode): TrainerMode | null {
  return targets.length === 1 && targets[0] !== currentMode
    ? targets[0]
    : null
}

export function detectTrainerModeConflict(text: string, currentMode: TrainerMode): TrainerMode | null {
  return singleTrainerModeConflict(detectTrainerMultiTargets(text, currentMode), currentMode)
}

const SMARTER_FIELD_ACTION_FORMS = [
  ...TRAINER_ACTION_FORMS,
  '(?:по|из|за|под)?мен(?:я(?:й(?:те)?|ть|ем|ешь|ете)|и(?:те|ть|м|шь)?)|меня(?:й(?:те)?|ть)',
  '(?:ис|по)прав(?:ь(?:те)?|ить|им|ишь|ите|ляй(?:те)?|лять)',
  'перенес(?:и(?:те)?|ти|[её]м|[её]шь|[её]те)|перенос(?:и(?:те)?|ить)',
  'сдвин(?:ь(?:те)?|уть|ем|ешь|ете)|сдвига(?:й(?:те)?|ть)',
  'уточн(?:и(?:те|ть|м|шь)?|яй(?:те)?|ять)',
  '(?:пере|до)пиш(?:и(?:те)?|ем|ешь|ете)|(?:пере|до)писать',
  '(?:от)?редактиру(?:й(?:те)?|ем|ешь|ете)|(?:от)?редактировать',
  '(?:с)?корректиру(?:й(?:те)?|ем|ешь|ете)|(?:с)?корректировать',
  'передела(?:й(?:те)?|ть|ем|ешь|ете)',
  'добав(?:ь(?:те)?|ить|им|ишь|ите|ляй(?:те)?|лять)',
  'укаж(?:и(?:те)?|ем|ешь|ете)|указать|указыва(?:й(?:те)?|ть)',
  'постав(?:ь(?:те)?|ить|им|ишь|ите)',
  'зада(?:й(?:те)?|ть|дим|шь|дите|вай(?:те)?|вать)',
  'пересмотр(?:и(?:те|ть|м|шь)?|еть)',
]
const SMARTER_FIELD_ACTION = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(не\s+(?:(?:надо|нужно|стоит)\s+)?)?(?:${SMARTER_FIELD_ACTION_FORMS.join('|')})(?![\p{L}\p{N}_])`,
  'giu',
)
const SMARTER_FIELD_NAMES = [
  ['specific', String.raw`specific|конкретност[\p{L}\p{N}_]*|конкретик[\p{L}\p{N}_]*|специфичност[\p{L}\p{N}_]*|суть\s+цели|(?:блок|пол[ея]|критери[йяю]|пункт)\s+s|s\s*[—–-]\s*конкретност[\p{L}\p{N}_]*`],
  ['measurable', String.raw`measurable|измеримост[\p{L}\p{N}_]*|метрик[\p{L}\p{N}_]*|целев[\p{L}\p{N}_]+\s+показател[\p{L}\p{N}_]*|порог[\p{L}\p{N}_]*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+m|m\s*[—–-]\s*измеримост[\p{L}\p{N}_]*`],
  ['achievable', String.raw`achievable|достижимост[\p{L}\p{N}_]*|реализуемост[\p{L}\p{N}_]*|реалистичност[\p{L}\p{N}_]*|ресурс[\p{L}\p{N}_]*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+a|a\s*[—–-]\s*достижимост[\p{L}\p{N}_]*`],
  ['relevant', String.raw`relevant|значимост[\p{L}\p{N}_]*|релевантност[\p{L}\p{N}_]*|актуальност[\p{L}\p{N}_]*|ценност[\p{L}\p{N}_]*\s+(?:цели|для\s+проекта)|r\s*[—–-]\s*(?:значимост|релевантност|актуальност)[\p{L}\p{N}_]*`],
  ['time_bound', String.raw`time_bound|time[\s-]*bound|срок[\p{L}\p{N}_]*|дедлайн[\p{L}\p{N}_]*|дат[ауые](?!\s+(?:следующ[\p{L}\p{N}_]*\s+)?пересмотр[\p{L}\p{N}_]*)|ограниченност[\p{L}\p{N}_]*\s+(?:во\s+)?времен[\p{L}\p{N}_]*|временн[\p{L}\p{N}_]+\s+рамк[\p{L}\p{N}_]*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+t|t\s*[—–-]\s*срок[\p{L}\p{N}_]*`],
  ['evaluate', String.raw`evaluate|оценк[\p{L}\p{N}_]*|оценивани[\p{L}\p{N}_]*|оценива[\p{L}\p{N}_]*|(?:критери[йяю]|способ|регламент)\s+оценк[\p{L}\p{N}_]*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+e|e\s*[—–-]\s*оценк[\p{L}\p{N}_]*`],
  ['reevaluate', String.raw`reevaluate|re-evaluate|re\s+evaluate|пересмотр(?:а|у|ом|е|ы|ов|ам|ами|ах)?|регулярн[\p{L}\p{N}_]+\s+пересмотр[\p{L}\p{N}_]*|корректировк[\p{L}\p{N}_]*\s+цел[\p{L}\p{N}_]*|переоценк[\p{L}\p{N}_]*|r\s*[—–-]\s*пересмотр[\p{L}\p{N}_]*`],
] as const
const SMARTER_FIELD_TARGETS = SMARTER_FIELD_NAMES.map(([key, names]) => ({
  key,
  pattern: new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${names})(?![\p{L}\p{N}_])`, 'iu'),
}))
const SMARTER_FIELD_KEYS = new Set<string>(SMARTER_FIELD_NAMES.map(([key]) => key))
const SMARTER_CONTEXT_MODIFIER =
  String.raw`(?:${TRAINER_SOURCE_MODIFIER}|нов[\p{L}\p{N}_]*|указанн[\p{L}\p{N}_]*|выбранн[\p{L}\p{N}_]*|заданн[\p{L}\p{N}_]*|общ[\p{L}\p{N}_]*|блок[\p{L}\p{N}_]*|пол[\p{L}\p{N}_]*|критери[\p{L}\p{N}_]*|это[йм]|эт[иу]|сво[ейю]|так[\p{L}\p{N}_]*)`
const SMARTER_FIELD_CONTEXT_TARGET =
  String.raw`(?:${SMARTER_CONTEXT_MODIFIER}\s+){0,2}(?:[:«„“"'()]\s*)*` +
  String.raw`(?<![\p{L}\p{N}_])(?:${SMARTER_FIELD_NAMES.map(([, names]) => names).join('|')})(?![\p{L}\p{N}_])(?:\s*[»”“"'()]+)?`
const SMARTER_TARGET_MARKER =
  String.raw`(?<![\p{L}\p{N}_])(?:только|именно|черновик|вариант|формулировк[\p{L}\p{N}_]*|правк[\p{L}\p{N}_]*|обновлен[\p{L}\p{N}_]*|изменен[\p{L}\p{N}_]*|текст)\s+`
const SMARTER_FIELD_CONTEXT = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?:в|во|к|ко|до|по|из|на\s+основе|с\s+уч[её]том|без|кроме|(?<!${SMARTER_TARGET_MARKER})для|о|об|про|при|ради|исходя\s+из|опираясь\s+на|учитывая)\s+${SMARTER_FIELD_CONTEXT_TARGET}` +
  String.raw`(?:(?:\s+и\s+|\s*,\s*)${SMARTER_FIELD_CONTEXT_TARGET})*`,
  'giu',
)
const SMARTER_QUOTED_TITLE =
  /(?<![\p{L}\p{N}_])((?:задач|карточк|пункт|шаг|гипотез|вопрос|элемент|названи|текст|формулировк|пример|фраз|описани|цитат)[\p{L}\p{N}_]*)\s*(?:«[^»]{1,160}»|„[^“]{1,160}“|“[^”]{1,160}”|"[^"]{1,160}"|'[^']{1,160}')/giu
const SMARTER_CHUNK_SPLIT = /\s+(?:и|или)\s+|\s*,\s*|\s+(?=(?:а|но)\s+не(?![\p{L}\p{N}_]))/iu

/** Определяет явный запрос на правку другого критерия SMARTER при открытом активном поле. */
export function detectTrainerFieldConflict(
  text: string,
  mode: TrainerMode,
  activeField: string | null,
): string | null {
  if (mode !== 'smarter' || !activeField || !SMARTER_FIELD_KEYS.has(activeField)) return null
  const targets = collectActionTargets(text, {
    quotedTitle: SMARTER_QUOTED_TITLE,
    action: SMARTER_FIELD_ACTION,
    context: SMARTER_FIELD_CONTEXT,
    chunkSplit: SMARTER_CHUNK_SPLIT,
    targets: SMARTER_FIELD_TARGETS,
  })
  return targets.length === 1 && targets[0] !== activeField ? targets[0] : null
}

export const TRAINER_STYLES: ReadonlyArray<{
  id: TrainerStyle
  label: string
  description: string
}> = [
  {
    id: 'autonomous',
    label: 'Авто',
    description: 'Сам заполняет артефакт, вопросы — только при необходимости',
  },
  {
    id: 'coach',
    label: 'Тренер',
    description: 'Ведёт по шагам, задаёт вопросы и предлагает черновики',
  },
  {
    id: 'consultant',
    label: 'Консультант',
    description: 'Только консультирует и задаёт вопросы, сам не заполняет',
  },
] as const

type TrainerProps = {
  dialog?: Dialog
  draft: string
  draftMode?: TrainerMode
  materials: MaterialOut[]
  materialIds: string[]
  draftErrors: Record<string, string>
  staleDrafts?: Record<string, StaleDraftInfo>
  draftOperations: ReadonlyMap<string, DraftOperation>
  busy: boolean
  statusNotice?: string
  mode: TrainerMode
  style?: TrainerStyle
  activeField?: string | null
  reviewTargetId?: string | null
  reviews?: TeamReviewOut[]
  needsIdeaHelp?: boolean
  onOpenOverview?: () => void
  onClearField?: () => void
  onStyleChange?: (next: TrainerStyle) => void
  onSwitchMode?: (targetMode: TrainerMode) => void
  onSwitchField?: (field: string) => void
  onDraft: (value: string) => void
  onMaterialIds: (ids: string[]) => void
  onSend: (
    text: string,
    topic?: PromptId,
    quickReplySourceIds?: string[],
    useOriginalSources?: boolean,
    override?: SendOverride,
  ) => void
  onApplyDraft: (dialogId: string, draft: DraftOut, rationale?: string) => Promise<void>
  onDismissDraft: (dialogId: string, draft: DraftOut) => Promise<void>
  onRebuildDraft?: (draft: DraftOut) => Promise<void> | void
  onManualFinding: () => void
}

export const PATCH_FIELD_LABELS: Record<string, string> = {
  level_1_self_service: 'Уровень 1 (система сама решает задачу)',
  level_2_no_system: 'Уровень 2 (результат без системы)',
  level_3_no_need: 'Уровень 3 (функция не нужна)',
  funnel_levels: 'Уровни воронки ИКР',
  goals: 'Цели исследования',
  research_questions: 'Исследовательские вопросы',
  hypotheses: 'Гипотезы',
  target_audience: 'Целевая аудитория',
  methods: 'Методы исследования',
  action_plan: 'План действий',
  expected_results: 'Ожидаемые результаты',
  summary: 'Итог',
  findings: 'Ключевые выводы',
  hypothesis_verdicts: 'Вердикты по гипотезам',
  next_actions: 'Следующие шаги',
  specific: 'S — Конкретность',
  measurable: 'M — Измеримость',
  achievable: 'A — Достижимость',
  relevant: 'R — Значимость',
  time_bound: 'T — Сроки',
  evaluate: 'E — Оценка',
  reevaluate: 'R — Пересмотр',
  problem: 'Проблемы',
  solution: 'Решения',
  key_metrics: 'Ключевые метрики',
  uvp: 'Уникальная ценность',
  unfair_advantage: 'Скрытое преимущество',
  channels: 'Каналы',
  customer_segments: 'Сегменты клиентов',
  cost_structure: 'Структура затрат',
  revenue_streams: 'Источники доходов',
  roles: 'Роли и задачи карты',
}

function reviewTargetLabel(id: string | null | undefined, reviews: TeamReviewOut[]) {
  if (!id) return 'Новая встреча'
  const review = reviews.find(item => item.id === id)
  return review ? `Изменение встречи · ${TEAM_REVIEW_KIND_LABELS[review.kind]} · ${review.review_date}` : 'Изменение существующей встречи'
}

/** Возвращает точное описание раздела и поля назначения черновика до подтверждения. */
export function resolveDraftDestination(draft: DraftOut, reviews: TeamReviewOut[]): string {
  const sectionLabel = ARTIFACT_TYPE_LABELS[draft.artifact_type]
  if (draft.target_kind === 'backlog') {
    return 'Бэклог · список задач'
  }
  if (draft.target_kind === 'sprint') {
    const rawPatch = (draft.patch ?? {}) as Record<string, unknown>
    const patchTitle = typeof rawPatch.sprint_title === 'string'
      ? rawPatch.sprint_title.trim()
      : ''
    return patchTitle ? `Спринт · ${patchTitle}` : (draft.target_label?.trim() || sectionLabel)
  }
  if (draft.target_kind === 'team_review') {
    return `Встреча · ${reviewTargetLabel(draft.target_id, reviews)}`
  }
  const patchKeys = Object.entries(draft.patch ?? {})
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key]) => PATCH_FIELD_LABELS[key] ?? key)
  if (patchKeys.length > 0) {
    const visible = patchKeys.slice(0, 3).join(', ')
    const extra = patchKeys.length > 3 ? ` и ещё ${patchKeys.length - 3}` : ''
    return `${sectionLabel} · ${visible}${extra}`
  }
  if (draft.target_field) {
    return `${sectionLabel} · ${PATCH_FIELD_LABELS[draft.target_field] ?? draft.target_field}`
  }
  const extraLabel = draft.target_label?.trim()
  return extraLabel && extraLabel !== sectionLabel ? `${sectionLabel} · ${extraLabel}` : sectionLabel
}

export function quickReplySourceIds(
  messages: Message[], index: number, mode: TrainerMode, materials: MaterialOut[],
): string[] | undefined {
  const message = messages[index]
  if (message?.role !== 'trainer' || message.mode !== mode ||
      messages.slice(index + 1).some(item => item.role === 'trainer')) return undefined

  const previousUser = messages.slice(0, index).reverse().find(item => item.role === 'user')
  const candidates = [
    ...(message.cited_source_ids ?? []),
    ...(message.agent_steps?.flatMap(step => step.source_codes ?? []) ?? []),
    ...(previousUser?.mode === mode ? previousUser.material_ids ?? [] : []),
  ]
  const eligibleCodes = new Set(materials
    .filter(item => mode !== 'research_analysis' || item.status === 'conducted')
    .map(item => item.code))
  return [...new Set(candidates)].filter(code => eligibleCodes.has(code))
}

export function formatEvidenceQuote(rawQuote: string): string {
  const text = rawQuote.trim()
  if (!text) return ''
  const withoutTrailingPunct = text.replace(/[.!?…,;]+$/u, '')
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ['«', '»'],
    ['"', '"'],
    ['„', '“'],
    ['“', '”'],
  ]
  for (const [open, close] of pairs) {
    if (
      text.length >= 2 &&
      text.startsWith(open) &&
      (text.endsWith(close) ||
        (withoutTrailingPunct.length >= 2 && withoutTrailingPunct.endsWith(close)) ||
        (open !== close && text.slice(open.length).includes(close)))
    ) {
      return text
    }
  }
  if (text.startsWith('«')) return text
  return `«${text}»`
}

export function failedAnalysisRequest(messages: Message[], index: number): Message | undefined {
  const answer = messages[index]
  const request = messages[index - 1]
  if (answer?.role !== 'trainer' || answer.mode !== 'research_analysis' || answer.draft ||
      request?.role !== 'user' || request.mode !== 'research_analysis') return undefined
  if (/без\s+черновика|не\s+(?:созда|состав|дела|нужен)/iu.test(request.text)) return undefined
  return /проанализир|(?:провед|сдела|состав|подготов|сформир|собер)[\p{L}]*\s+(?:[\p{L}]+\s+){0,3}(?:анализ|вывод|итог)/iu.test(request.text)
    ? request : undefined
}

export function latestResearchAnalysisFallback(
  messages: Message[],
  index: number,
): { request?: Message } | undefined {
  const answer = messages[index]
  if (answer?.role !== 'trainer' || answer.mode !== 'research_analysis' || answer.draft) return undefined
  if (messages.slice(index + 1).some(item => item.role === 'trainer')) return undefined
  const previous = messages.slice(0, index)
  const direct = messages[index - 1]?.role === 'user' ? messages[index - 1] : undefined
  const request =
    direct ??
    [...previous].reverse().find(item => item.role === 'user' && item.mode === 'research_analysis') ??
    [...previous].reverse().find(item => item.role === 'user')
  if (request) {
    const targets = detectTrainerMultiTargets(request.text, 'research_analysis')
    if (targets.length > 1 || singleTrainerModeConflict(targets, 'research_analysis')) return undefined
  }
  return { request }
}

function formatIsoDateRu(value: string | null | undefined): string {
  if (typeof value !== 'string') return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!match) return ''
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return ''
  return `${match[3]}.${match[2]}.${match[1]}`
}

function formatSprintDateRange(startDate: string | null | undefined, endDate: string | null | undefined): string {
  const start = formatIsoDateRu(startDate)
  const end = formatIsoDateRu(endDate)
  if (start && end) return `Даты: ${start} – ${end}`
  if (start) return `Начало: ${start}`
  if (end) return `Окончание: ${end}`
  return 'Даты: не указаны'
}

function renderPatchSummary(draft: DraftOut, reviews: TeamReviewOut[]) {
  const patch = draft.patch as Record<string, unknown>

  if (draft.target_kind === 'backlog' && Array.isArray(patch.items)) {
    const warnings = patch.operation === 'upsert_items' && Array.isArray(patch.duplicate_warnings)
      ? patch.duplicate_warnings as BacklogDraftPatch['duplicate_warnings'] : []
    const validItems = (patch.items as unknown[]).filter(
      (item): item is BacklogDraftPatch['items'][number] =>
        Boolean(item) && typeof item === 'object' && typeof (item as { title?: unknown }).title === 'string',
    )
    return (
      <div className="trainer-proposal-preview">
        <div>Элементов к добавлению/обновлению: {validItems.length}</div>
        <ul>
          {validItems.slice(0, 5).map((item, idx) => (
            <li key={idx}>
              <strong>{item.title}</strong> (
              {BACKLOG_TYPE_LABELS[item.item_type ?? 'story']},{' '}
              {item.executor === 'agent' ? 'ИИ-агент' : 'Человек'})
            </li>
          ))}
        </ul>
        {warnings.length > 0 && (
          <div>
            <strong>Возможные дубликаты</strong>
            <ul>{warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}</ul>
          </div>
        )}
      </div>
    )
  }

  if (draft.target_kind === 'sprint' && typeof patch.sprint_title === 'string') {
    const sprintPatch = patch as unknown as SprintDraftPatch
    const members = Array.isArray(sprintPatch.team_availability?.members) ? sprintPatch.team_availability.members : []
    const rawHours = members.reduce((sum, entry) => sum + (typeof entry.hours === 'number' ? entry.hours : 0), 0)
    const reserve = typeof sprintPatch.team_availability?.reserve_hours === 'number' ? sprintPatch.team_availability.reserve_hours : 0
    const availableHours = Math.max(0, Number((rawHours - reserve).toFixed(2)))
    const displayCapacity = draft.target_id && sprintPatch.capacity_limit === null && members.length === 0
      ? 'По доступности текущего спринта'
      : `${sprintPatch.capacity_limit ?? availableHours} ${sprintPatch.capacity_unit === 'sp' ? 'SP' : 'ч'}`
    const backlogCount = Array.isArray(sprintPatch.backlog_item_ids) ? sprintPatch.backlog_item_ids.length : 0
    const planSteps = Array.isArray(sprintPatch.implementation_plan) ? sprintPatch.implementation_plan.length : 0
    return (
      <div className="trainer-proposal-preview">
        <div>
          <strong>{sprintPatch.sprint_title}</strong> — {sprintPatch.goal || 'без цели'}
        </div>
        <div>{formatSprintDateRange(sprintPatch.start_date, sprintPatch.end_date)}</div>
        <div>
          Ёмкость: {displayCapacity} · Резерв: {reserve} ч · Задач: {backlogCount} · Шагов плана: {planSteps}
        </div>
        {members.length === 0 && (
          <div>Часы по участникам ещё не распределены</div>
        )}
      </div>
    )
  }

  if (draft.target_kind === 'team_review' && typeof patch.kind === 'string') {
    const reviewPatch = patch as unknown as TeamReviewDraftPatch
    return (
      <div className="trainer-proposal-preview">
        <div>{reviewTargetLabel(draft.target_id, reviews)}</div>
        <div>
          Формат: <strong>{reviewPatch.kind.toUpperCase()}</strong>
          {reviewPatch.review_date ? ` · ${reviewPatch.review_date}` : ''}
        </div>
        {reviewPatch.summary && <div>{reviewPatch.summary}</div>}
      </div>
    )
  }

  const lines = Object.entries(patch)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => {
      const label = PATCH_FIELD_LABELS[key] ?? key
      if (typeof value === 'string') return `${label}: ${value}`
      if (Array.isArray(value)) return `${label}: ${value.length} эл.`
      return `${label}: обновлено`
    })

  if (!lines.length) return null
  return (
    <div className="trainer-proposal-preview">
      <ul>
        {lines.slice(0, 5).map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    </div>
  )
}

function buildCopyPayload(draft: DraftOut): string {
  const header = `${draft.target_label ?? ARTIFACT_TYPE_LABELS[draft.artifact_type]}\n${draft.summary}`
  const patchLines = Object.entries(draft.patch)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join('\n')
  return `${header}\n\n${patchLines}`
}

const PROPOSAL_STATUS_LABELS: ReadonlyMap<string, string> = new Map([
  ['applied', 'Применено'],
  ['applying', 'Применяется…'],
  ['dismissed', 'Отклонено'],
  ['dismissing', 'Отклоняется…'],
])

function ProposalCard({
  dialogId,
  draft,
  operation,
  appliedRationale,
  error,
  staleInfo,
  busy,
  reviews,
  onApply,
  onDismiss,
  onRebuild,
}: {
  dialogId: string
  draft: DraftOut
  reviews: TeamReviewOut[]
  operation?: DraftOperation
  appliedRationale?: string | null
  error?: string
  staleInfo?: StaleDraftInfo
  busy?: boolean
  onApply: (dialogId: string, draft: DraftOut, rationale?: string) => Promise<void>
  onDismiss: (dialogId: string, draft: DraftOut) => Promise<void>
  onRebuild?: (draft: DraftOut) => Promise<void> | void
}) {
  const [rationaleOpen, setRationaleOpen] = useState(false)
  const [rationale, setRationale] = useState('')
  const [copyStatus, setCopyStatus] = useState('')

  const status = operation ?? draft.status
  const isStale = Boolean(staleInfo) && status === 'pending'
  const statusLabel = isStale ? 'Устарел' : PROPOSAL_STATUS_LABELS.get(status)
  const statusModifier = isStale ? 'stale' : status
  const destinationLabel = resolveDraftDestination(draft, reviews)

  async function copy() {
    try {
      await navigator.clipboard.writeText(buildCopyPayload(draft))
      setCopyStatus('Скопировано')
    } catch {
      setCopyStatus('Не удалось скопировать')
    }
  }

  const targetLabel = TARGET_KIND_LABELS[draft.target_kind]
  const resolvedLabel = draft.target_label ?? ARTIFACT_TYPE_LABELS[draft.artifact_type]
  const showDetailLabel = resolvedLabel && resolvedLabel !== targetLabel

  return (
    <div className="trainer-proposal">
      <div className="trainer-proposal-header">
        <div className="trainer-proposal-tags">
          <span className="trainer-proposal-target">{targetLabel}</span>
          {showDetailLabel && <span className="trainer-proposal-label">{resolvedLabel}</span>}
        </div>
        {statusLabel && (
          <span className={`trainer-proposal-state trainer-proposal-state--${statusModifier}`}>
            {statusLabel}
          </span>
        )}
      </div>

      <p className="trainer-proposal-destination">
        Куда применится: <strong>{destinationLabel}</strong>
      </p>
      <p className="trainer-proposal-summary">{draft.summary}</p>
      {renderPatchSummary(draft, reviews)}

      {status === 'applied' && appliedRationale && (
        <p className="trainer-rationale-note">Комментарий: {appliedRationale}</p>
      )}

      {status === 'pending' && !isStale && rationaleOpen && (
        <label className="trainer-rationale-field">
          Причина / комментарий к решению (необязательно)
          <input
            maxLength={2000}
            placeholder="Например: учли ограничения по срокам до 14.12"
            value={rationale}
            onChange={event => setRationale(event.target.value)}
          />
        </label>
      )}

      {isStale && staleInfo && (
        <div className="trainer-proposal-stale" role="alert">
          <p className="trainer-proposal-stale-title">{staleInfo.message}</p>
          <p className="trainer-proposal-stale-versions">{formatStaleRevisions(staleInfo)}</p>
          {onRebuild && (
            <button
              type="button"
              className="trainer-rebuild-btn"
              disabled={busy}
              onClick={() => { void onRebuild(draft) }}
            >
              Пересобрать по последней версии
            </button>
          )}
        </div>
      )}

      <div className="trainer-proposal-actions">
        {(status === 'pending' || status === 'applying' || status === 'dismissing') && (
          <>
            <PrimaryButton
              type="button"
              disabled={status !== 'pending' || isStale}
              onClick={() => { void onApply(dialogId, draft, rationale.trim() || undefined) }}
            >
              <Icon name="proposal-apply" />
              {status === 'applying' ? 'Применяется…' : 'Применить'}
            </PrimaryButton>
            <button
              type="button"
              className="trainer-dismiss"
              disabled={status !== 'pending'}
              onClick={() => { void onDismiss(dialogId, draft) }}
            >
              {status === 'dismissing' ? 'Отклоняется…' : 'Отклонить'}
            </button>
            <button
              type="button"
              className="trainer-copy"
              disabled={status !== 'pending' || isStale}
              onClick={() => setRationaleOpen(open => !open)}
            >
              {rationaleOpen ? 'Скрыть комментарий' : '+ Причина'}
            </button>
          </>
        )}

        <button type="button" className="trainer-copy" onClick={copy}>
          <Icon name="proposal-copy" />
          Копировать
        </button>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      {copyStatus && (
        <p className="trainer-copy-status" role="status">
          {copyStatus}
        </p>
      )}
    </div>
  )
}

export type TrainerComposerKeyEvent = Pick<
  KeyboardEvent<HTMLTextAreaElement>,
  'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'repeat'
> & {
  isComposing?: boolean
  keyCode?: number
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
}

/** Возвращает true, если нажатие в поле ввода должно отправить сообщение (голый Enter вне IME). */
export function shouldSubmitTrainerComposerKey(event: TrainerComposerKeyEvent): boolean {
  if (event.key !== 'Enter') return false
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return false
  if (event.isComposing || event.nativeEvent?.isComposing) return false
  if (event.keyCode === 229 || event.nativeEvent?.keyCode === 229) return false
  return true
}

/** Проверяет, отличается ли next от previous ровно одним вставленным символом '\n'. */
export function isSingleInsertedLineBreak(previous: string, next: string): boolean {
  if (next.length !== previous.length + 1) return false
  let i = 0
  while (i < previous.length && previous[i] === next[i]) i += 1
  return next[i] === '\n' && next.slice(i + 1) === previous.slice(i)
}

export function Trainer({
  dialog,
  draft,
  draftMode,
  materials,
  materialIds,
  draftErrors,
  staleDrafts = {},
  draftOperations,
  busy,
  statusNotice,
  mode,
  style = 'coach',
  activeField,
  reviewTargetId,
  reviews = [],
  needsIdeaHelp = false,
  onOpenOverview,
  onClearField,
  onStyleChange,
  onSwitchMode,
  onSwitchField,
  onDraft,
  onMaterialIds,
  onSend,
  onApplyDraft,
  onDismissDraft,
  onRebuildDraft,
  onManualFinding,
}: TrainerProps) {
  const stage = stagePrompt(mode)
  const valid = draft.trim().length > 0 && draft.trim().length <= 4000
  const canSend = !busy && valid && (!draftMode || draftMode === mode)
  const availableMaterials = materials.filter(item => !materialIds.includes(item.code))
  const modeLabel = TRAINER_MODE_LABELS[mode]
  const multiTargets = detectTrainerMultiTargets(draft, mode)
  const conflictMode = singleTrainerModeConflict(multiTargets, mode)
  const conflictField =
    conflictMode === null && multiTargets.length <= 1
      ? detectTrainerFieldConflict(draft, mode, activeField ?? null)
      : null
  const activeStyle = TRAINER_STYLES.find(item => item.id === style) ?? TRAINER_STYLES[1]
  const styleRefs = useRef<Array<HTMLButtonElement | null>>([])
  const end = useRef<HTMLDivElement>(null)
  const suppressNextLineBreakRef = useRef(false)
  const suppressTimerRef = useRef<number | undefined>(undefined)
  const orderedPrompts = needsIdeaHelp
    ? [
        ...starterPrompts.filter(prompt => prompt.id === 'search'),
        ...starterPrompts.filter(prompt => prompt.id !== 'search'),
      ]
    : starterPrompts

  function sendQuickReply(text: string, index: number) {
    onSend(
      text,
      undefined,
      quickReplySourceIds(dialog?.messages ?? [], index, mode, materials),
      true,
      { preserveComposer: true },
    )
  }

  function handleStyleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const count = TRAINER_STYLES.length
    let nextIndex: number
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        nextIndex = (index - 1 + count) % count
        break
      case 'ArrowRight':
      case 'ArrowDown':
        nextIndex = (index + 1) % count
        break
      case 'Home':
        nextIndex = 0
        break
      case 'End':
        nextIndex = count - 1
        break
      default:
        return
    }
    event.preventDefault()
    const nextStyle = TRAINER_STYLES[nextIndex]
    onStyleChange?.(nextStyle.id)
    styleRefs.current[nextIndex]?.focus()
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!shouldSubmitTrainerComposerKey(event)) return
    event.preventDefault()
    suppressNextLineBreakRef.current = true
    if (suppressTimerRef.current !== undefined) window.clearTimeout(suppressTimerRef.current)
    suppressTimerRef.current = window.setTimeout(() => {
      suppressNextLineBreakRef.current = false
      suppressTimerRef.current = undefined
    }, 0)
    if (canSend) onSend(draft)
  }

  function handleComposerBeforeInput(event: FormEvent<HTMLTextAreaElement>) {
    if (!suppressNextLineBreakRef.current) return
    const native = event.nativeEvent as InputEvent | undefined
    if (native?.inputType === 'insertLineBreak') {
      event.preventDefault()
      suppressNextLineBreakRef.current = false
    }
  }

  useEffect(() => {
    return () => {
      if (suppressTimerRef.current !== undefined) window.clearTimeout(suppressTimerRef.current)
    }
  }, [])

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [dialog, busy])

  return (
    <div className={mode !== 'general' ? 'trainer trainer--context' : 'trainer'}>
      <div className="trainer-conversation-bar" role="status">
        {dialog?.messages.length ? (
          <span className="trainer-conversation-active">
            <span className="trainer-conversation-dot" aria-hidden="true" />
            <span>Диалог: {dialog.title}</span>
          </span>
        ) : (
          <>
            <span className="trainer-new-dialog-pill">Новый диалог</span>
            <span className="trainer-conversation-hint">Сохранится после отправки</span>
          </>
        )}
      </div>
      <div className="trainer-style-bar">
        <div
          className="trainer-style-group"
          role="radiogroup"
          aria-label="Режим работы ИИ-тренера"
        >
          {TRAINER_STYLES.map((item, index) => {
            const selected = item.id === activeStyle.id
            return (
              <button
                key={item.id}
                ref={el => {
                  styleRefs.current[index] = el
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                className="trainer-style-option"
                title={item.description}
                onClick={() => onStyleChange?.(item.id)}
                onKeyDown={event => handleStyleKeyDown(event, index)}
              >
                {item.label}
              </button>
            )
          })}
        </div>
        <p className="trainer-style-hint">{activeStyle.description}</p>
      </div>
      {dialog?.messages.length ? (
        <div className="trainer-messages" role="log" aria-label="Диалог с ИИ-тренером">
          {dialog.messages.map((message, index) => (
            <div className={`trainer-message trainer-message--${message.role}`} key={`${dialog.id}-${message.id}-${index}`}>
              {message.role === 'trainer' && (
                <span className="trainer-avatar" aria-hidden="true">
                  <Icon name="trainer" />
                </span>
              )}
              <div className="trainer-message-body">
                {message.role === 'user' && message.author_name && (
                  <span className="trainer-author">{message.author_name}</span>
                )}
                {message.role === 'trainer' && message.mode && message.mode !== 'general' && (
                  <span className="trainer-mode-pill">{TRAINER_MODE_LABELS[message.mode]}</span>
                )}

                {message.role === 'trainer' ? (
                  renderTrainerMarkdown(message.text)
                ) : (
                  <p className="trainer-message-text">{message.text}</p>
                )}
                {message.material_ids?.length ? <small>{message.material_ids.join(', ')}</small> : message.attachment && <small>{message.attachment}</small>}
                {message.role === 'user' && message.run_status === 'failed' && (
                  <small className="field-error" role="status">
                    ИИ-тренер не смог завершить ответ на это сообщение. Попробуйте отправить снова.
                  </small>
                )}

                {message.role === 'trainer' &&
                  (Boolean(message.cited_source_ids?.length) ||
                    Boolean(message.evidence_quotes?.length)) && (
                    <div className="trainer-citations">
                      {Boolean(message.cited_source_ids?.length) && (
                        <div className="trainer-citation-pills">
                          <span>Источники:</span>
                          {message.cited_source_ids?.map(code => (
                            <span key={code} className="trainer-source-pill">
                              {code}
                            </span>
                          ))}
                        </div>
                      )}
                      {Boolean(message.evidence_quotes?.length) && (
                        <ul className="trainer-quotes-list">
                          {message.evidence_quotes?.map((quote, idx) => (
                            <li key={idx} className="trainer-quote-item">
                              <strong>[{quote.source_id}]</strong> {formatEvidenceQuote(quote.quote)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                {message.role === 'trainer' && message.draft && (
                  <ProposalCard
                    dialogId={dialog.id}
                    draft={message.draft}
                    operation={draftOperations.get(message.draft.id)}
                    error={draftErrors[message.draft.id]}
                    staleInfo={staleDrafts[message.draft.id]}
                    busy={busy}
                    reviews={reviews}
                    appliedRationale={message.applied_rationale}
                    onApply={onApplyDraft}
                    onDismiss={onDismissDraft}
                    onRebuild={onRebuildDraft}
                  />
                )}

                {(() => {
                  if (mode !== 'research_analysis' || multiTargets.length > 1) return null
                  const fallback = latestResearchAnalysisFallback(dialog.messages, index)
                  if (!fallback) return null
                  const { request } = fallback
                  return <div className="trainer-recovery">
                    <p>Черновик вывода не сформирован. Можно повторить анализ или ввести вывод вручную.</p>
                    <div className="project-action-row">
                      {request && (
                        <button type="button" className="text-button" disabled={busy}
                          onClick={() => onSend(request.text, undefined, request.material_ids ?? [], true)}>
                          Повторить анализ
                        </button>
                      )}
                      <button type="button" className="text-button" onClick={onManualFinding}>Ввести вывод вручную</button>
                    </div>
                  </div>
                })()}

                {message.role === 'trainer' && Boolean(message.agent_steps?.length) && (
                  <details className="trainer-steps">
                    <summary>
                      <svg className="trainer-steps-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M4 6L8 10L12 6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span>Технические шаги агента ({message.agent_steps?.length})</span>
                    </summary>
                    <ul className="trainer-steps-list">
                      {message.agent_steps?.map(step => (
                        <li key={`${step.seq}-${step.type}`} className="trainer-step-item">
                          <span>{step.label_ru ?? step.tool_name ?? step.type}</span>
                          {step.tool_name && <code className="trainer-step-tool">{step.tool_name}</code>}
                          {step.source_codes?.map(code => (
                            <span key={code} className="trainer-source-pill">
                              {code}
                            </span>
                          ))}
                          {step.status && <span className="trainer-step-status">{step.status}</span>}
                          {typeof step.duration_ms === 'number' && (
                            <span className="trainer-step-duration">{step.duration_ms} мс</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {message.role === 'trainer' && Boolean(message.questions?.length) && (
                  <div className="trainer-questions">
                    <strong>Вопросы тренера</strong>
                    <ol>
                      {message.questions?.map((question, qIndex) => (
                        <li key={qIndex}>{question}</li>
                      ))}
                    </ol>
                  </div>
                )}

                {message.role === 'trainer' && Boolean(message.quick_replies?.length) && (
                  <div className="trainer-context-prompts">
                    {message.quick_replies?.map(replyText => (
                      <button
                        type="button"
                        key={replyText}
                        disabled={busy}
                        onClick={() => sendQuickReply(replyText, index)}
                      >
                        {replyText}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && (
            <p className="trainer-thinking" role="status" aria-live="polite">
              {statusNotice || 'ИИ-тренер готовит ответ…'}
            </p>
          )}
          <div ref={end} />
        </div>
      ) : stage ? (
        <div className="trainer-messages">
          <div className="trainer-message trainer-message--trainer">
            <span className="trainer-avatar" aria-hidden="true">
              <Icon name="trainer" />
            </span>
            <div className="trainer-message-body">
              <span className="trainer-mode-pill">{TRAINER_MODE_LABELS[mode]}</span>
              <p className="trainer-message-text">{stage.greeting}</p>
              <div className="trainer-context-prompts">
                {stage.prompts.map(prompt => (
                  <button
                    type="button"
                    key={prompt}
                    disabled={busy}
                    onClick={() => onSend(prompt, undefined, undefined, false, { preserveComposer: true })}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="trainer-center">
          <div className="trainer-start">
            <h1>Начнём работу над проектом</h1>
            <p>Я помогу пройти путь от идеи до планирования разработки.</p>
            <p className="trainer-question">С чего хотите начать?</p>
            <div className="trainer-prompts">
              {orderedPrompts.map(prompt => {
                const featured = needsIdeaHelp && prompt.id === 'search'
                return (
                  <button
                    type="button"
                    key={prompt.id}
                    className={featured ? 'trainer-prompt--featured' : undefined}
                    onClick={() => onSend(prompt.title, prompt.id)}
                    disabled={busy}
                  >
                    <span className="trainer-prompt-icon">
                      <Icon name={PROMPT_ICONS[prompt.id]} />
                    </span>
                    <span>
                      {featured && <span className="trainer-prompt-badge">Рекомендуемый шаг</span>}
                      <strong>{prompt.title}</strong>
                      <small>{prompt.description}</small>
                    </span>
                  </button>
                )
              })}
            </div>
            {needsIdeaHelp && onOpenOverview && (
              <button
                type="button"
                className="trainer-overview-btn"
                onClick={onOpenOverview}
              >
                Перейти к обзору проекта
              </button>
            )}
          </div>
        </div>
      )}

      <form
        className="trainer-form"
        onSubmit={event => {
          event.preventDefault()
          if (canSend) onSend(draft)
        }}
      >
        {draft.trim() && draftMode && draftMode !== mode && <div className="trainer-attachments">
          <span className="trainer-mode-pill">Черновик: {TRAINER_MODE_LABELS[draftMode]}</span>
          <button type="button" className="text-button" onClick={() => onDraft(draft)}>Использовать в текущем режиме</button>
        </div>}
        <div className="trainer-attachments" aria-label="Контекст запроса">
          {activeField ? (
            <div className="trainer-attachment">
              <span>{modeLabel} · {PATCH_FIELD_LABELS[activeField] ?? activeField}</span>
              <IconButton icon="close" label="Сбросить выбранное поле" onClick={onClearField} />
            </div>
          ) : <span className="trainer-mode-pill">{modeLabel}</span>}
          {mode === 'team_review' && <span className="trainer-mode-pill">{reviewTargetLabel(reviewTargetId, reviews)}</span>}
        </div>
        {materialIds.length > 0 && (
          <div className="trainer-attachments">
            {materialIds.map(code => (
              <div className="trainer-attachment" key={code}>
                <span>{code} · {materials.find(item => item.code === code)?.title ?? 'Источник не найден'}</span>
                <IconButton icon="close" label={'Открепить ' + code}
                  onClick={() => onMaterialIds(materialIds.filter(id => id !== code))} />
              </div>
            ))}
          </div>
        )}
        {materialIds.length === 20 && <small className="trainer-character-count">Можно прикрепить до 20 материалов.</small>}
        {multiTargets.length > 1 && (
          <div className="trainer-context-conflict" role="status">
            В запросе указаны несколько разделов: {multiTargets.map(target => `«${TRAINER_MODE_LABELS[target]}»`).join(', ')}.
            {' '}Отправьте правку для каждого раздела отдельным сообщением.
          </div>
        )}
        {conflictMode !== null && (
          <div className="trainer-context-conflict" role="status">
            <span>Запрос про «{TRAINER_MODE_LABELS[conflictMode]}», а сейчас открыт контекст «{modeLabel}».</span>
            {onSwitchMode && (
              <button type="button" className="text-button trainer-context-conflict-btn" onClick={() => onSwitchMode(conflictMode)}>
                Переключить на {TRAINER_MODE_LABELS[conflictMode]}
              </button>
            )}
          </div>
        )}
        {conflictMode === null && multiTargets.length <= 1 && conflictField !== null && activeField && (
          <div className="trainer-context-conflict" role="status">
            <span>
              Запрос про «{PATCH_FIELD_LABELS[conflictField] ?? conflictField}», а сейчас открыто поле «{PATCH_FIELD_LABELS[activeField] ?? activeField}».
            </span>
            {onSwitchField && (
              <button type="button" className="text-button trainer-context-conflict-btn" onClick={() => onSwitchField(conflictField)}>
                Переключить на {PATCH_FIELD_LABELS[conflictField] ?? conflictField}
              </button>
            )}
          </div>
        )}
        <div className="trainer-composer">
          {availableMaterials.length > 0 && materialIds.length < 20 && (
            <select className="trainer-material-select" aria-label="Прикрепить материал проекта" value=""
              onChange={event => {
                if (event.target.value) onMaterialIds([...materialIds, event.target.value])
              }}>
              <option value="">Материалы</option>
              {availableMaterials.map(item => (
                <option key={item.id} value={item.code} disabled={mode === 'research_analysis' && item.status === 'planned'}>
                  {item.code} · {item.title}{item.status === 'planned' && ' (запланирован)'}
                </option>
              ))}
            </select>
          )}
          <textarea
            className="trainer-input"
            aria-label="Сообщение"
            aria-describedby={draft.length >= 3600 ? 'trainer-character-count' : undefined}
            enterKeyHint="send"
            rows={2}
            maxLength={4000}
            placeholder="Задайте вопрос или попросите помочь…"
            value={draft}
            onBeforeInput={handleComposerBeforeInput}
            onChange={event => {
              const nextValue = event.target.value
              if (suppressNextLineBreakRef.current && isSingleInsertedLineBreak(draft, nextValue)) {
                suppressNextLineBreakRef.current = false
                event.target.value = draft
                return
              }
              suppressNextLineBreakRef.current = false
              onDraft(nextValue)
            }}
            onKeyDown={handleComposerKeyDown}
          />
          <IconButton
            icon="send"
            label="Отправить сообщение"
            title="Отправить сообщение (Enter)"
            aria-keyshortcuts="Enter"
            type="submit"
            disabled={!canSend}
          />
        </div>
        {draft.length >= 3600 && <small id="trainer-character-count" className="trainer-character-count">{draft.length} / 4000</small>}
      </form>
    </div>
  )
}
