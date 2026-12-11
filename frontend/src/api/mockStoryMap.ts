import type { StoryMapData, UsmGoal, UsmRole, UsmTask } from './types'

export const MAX_STORY_MAP_NODES = 500

/** Подсчитывает общее число узлов дерева USM (роли + цели + задачи). */
export function countStoryMapNodes(data: StoryMapData): number {
  let total = data.roles.length
  for (const role of data.roles) {
    total += role.goals.length
    for (const goal of role.goals) {
      total += goal.tasks.length
    }
  }
  return total
}

/** Проверяет, что добавление delta узлов не превысит лимит в 500 узлов. */
export function canAddStoryMapNodes(data: StoryMapData, delta = 1): boolean {
  return delta >= 0 && countStoryMapNodes(data) + delta <= MAX_STORY_MAP_NODES
}

function isUsmTask(value: unknown): value is UsmTask {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    typeof record.title === 'string' &&
    typeof record.short_description === 'string' &&
    typeof record.description === 'string' &&
    typeof record.expected_result === 'string'
  )
}

function isUsmGoal(value: unknown): value is UsmGoal {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    typeof record.title === 'string' &&
    Array.isArray(record.tasks) &&
    record.tasks.every(isUsmTask)
  )
}

function isUsmRole(value: unknown): value is UsmRole {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    typeof record.name === 'string' &&
    Array.isArray(record.goals) &&
    record.goals.every(isUsmGoal)
  )
}

/** Проверяет 3-уровневую структуру StoryMapData (roles -> goals -> tasks) и лимит узлов. */
export function isValidStoryMapData(value: unknown): value is StoryMapData {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (!Array.isArray(record.roles) || !record.roles.every(isUsmRole)) return false
  return countStoryMapNodes({ roles: record.roles }) <= MAX_STORY_MAP_NODES
}

export function createDemoStoryMap(): StoryMapData {
  return {
    roles: [
      {
        id: 'usm-role-1',
        name: 'Студент с подписками',
        goals: [
          {
            id: 'usm-goal-1',
            title: 'Цель 1. Собрать подписки',
            tasks: [
              {
                id: 'usm-task-1',
                title: 'Загрузить выписку',
                short_description: 'Импорт CSV или PDF выписки за последний месяц',
                description: 'Пользователь загружает файл выписки из банковского приложения, система парсит повторяющиеся списания.',
                expected_result: 'Список найденных регулярных списаний отображается за 30–60 секунд.',
              },
              {
                id: 'usm-task-2',
                title: 'Подтвердить сервисы',
                short_description: 'Отметить активные и ненужные подписки в списке',
                description: 'Пользователь просматривает распознанные сервисы, уточняет период списания и убирает разовые покупки.',
                expected_result: 'Сформирован точный реестр регулярных подписок и их месячная сумма.',
              },
            ],
          },
          {
            id: 'usm-goal-2',
            title: 'Цель 2. Отслеживать списания',
            tasks: [
              {
                id: 'usm-task-3',
                title: 'Настроить напоминания',
                short_description: 'Предупреждение за 3 дня до автопродления',
                description: 'Система заранее присылает уведомление перед датой очередного списания по отмеченным сервисам.',
                expected_result: 'Пользователь успевает отменить лишнюю подписку до списания средств.',
              },
            ],
          },
        ],
      },
    ],
  }
}

function storageKey(email: string): string {
  return `dreamforge.story_map.v1:${email.trim().toLowerCase()}`
}

export const storyMapApi = {
  read(email: string): StoryMapData {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(email)) ?? 'null') as unknown
      if (isValidStoryMapData(saved)) return saved
    } catch {
      // Возвращаем демо-карту, если localStorage недоступен или данные невалидны.
    }
    return createDemoStoryMap()
  },

  save(email: string, value: StoryMapData): void {
    localStorage.setItem(storageKey(email), JSON.stringify(value))
  },
}
