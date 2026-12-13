import type { ArtifactModule } from '../api/types'

export const artifactLabels: Record<ArtifactModule, string> = {
  ikr: 'ИКР', research_plan: 'План исследования', research_analysis: 'Анализ материалов',
  smarter: 'Цели SMARTER', canvas: 'Lean Canvas', story_map: 'User Story Map',
}

const fieldLabels: Record<string, string> = {
  title: 'Название', text: 'Описание', summary: 'Итог', findings: 'Выводы',
  hypothesis_verdicts: 'Проверка гипотез', next_actions: 'Следующие действия', hypothesis: 'Гипотеза',
  verdict: 'Вердикт', evidence: 'Подтверждения', cited_source_ids: 'Источники',
  goal: 'Цель', goals: 'Цели', questions: 'Вопросы', hypotheses: 'Гипотезы', tasks: 'Задачи',
  problem: 'Проблема', solution: 'Решение', unique_value_proposition: 'Ценностное предложение',
  customer_segments: 'Сегменты', channels: 'Каналы', cost_structure: 'Расходы',
  revenue_streams: 'Доходы', key_metrics: 'Метрики', unfair_advantage: 'Преимущество',
  level_1_self_service: 'Самообслуживание', level_2_automation: 'Автоматизация',
  level_3_no_need: 'Устранение потребности', funnel_levels: 'Уровни воронки', activities: 'Действия',
  specific: 'Конкретность', measurable: 'Измеримость', achievable: 'Достижимость',
  relevant: 'Актуальность', time_bound: 'Срок', evaluated: 'Оценка', reviewed: 'Пересмотр',
  research_questions: 'Вопросы исследования', expected_results: 'Ожидаемые результаты',
  methods: 'Методы', roles: 'Роли', name: 'Название', status: 'Статус', description: 'Описание',
  stories: 'Пользовательские истории', success_criterion: 'Критерий успеха',
  verification_method: 'Способ проверки', statement: 'Формулировка',
  action: 'Действие', expected_outcome: 'Ожидаемый результат', priority: 'Приоритет',
}

const hiddenFields = new Set(['id', 'project_id', 'user_id', 'created_by', 'order', 'position'])
const enumLabels: Record<string, Record<string, string>> = {
  status: { draft: 'Черновик', active: 'Активен', completed: 'Завершён', todo: 'К выполнению', in_progress: 'В работе', done: 'Готово' },
  verdict: { confirmed: 'Подтверждена', refuted: 'Опровергнута', inconclusive: 'Недостаточно данных', unverified: 'Не проверена' },
  priority: { low: 'Низкий', medium: 'Средний', high: 'Высокий', critical: 'Критический' },
}

export function ProjectDocument({ value }: { value: unknown }) {
  if (value == null || value === '') return null
  if (Array.isArray(value)) {
    if (!value.length) return null
    return <ul>{value.map((item, index) => <li key={index}><ProjectDocument value={item} /></li>)}</ul>
  }
  if (typeof value !== 'object') return <span>{typeof value === 'boolean' ? value ? 'Да' : 'Нет' : String(value)}</span>
  const entries = Object.entries(value).filter(([key, item]) =>
    !hiddenFields.has(key) && item != null && item !== '' && (!Array.isArray(item) || item.length > 0),
  )
  return entries.length ? <dl>{entries.map(([key, item]) =>
    <div key={key}><dt>{fieldLabels[key] ?? key.replaceAll('_', ' ')}</dt>
      <dd><ProjectDocument value={typeof item === 'string' ? enumLabels[key]?.[item] ?? item : item} /></dd></div>,
  )}</dl> : null
}
