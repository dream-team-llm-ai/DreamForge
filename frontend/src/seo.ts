import type { LegalDocument } from './Legal'
import { routePath, type Route } from './router'

export type RouteSeoMeta = {
  title: string
  description: string
  robots: 'index, follow' | 'noindex, nofollow'
  canonicalPath: string | null
}

export const PUBLIC_SITEMAP_PATHS = [
  '/login',
  '/register',
  '/faq',
  '/terms',
  '/privacy',
  '/consent',
  '/cookies',
] as const

const DEFAULT_DESCRIPTION =
  'DreamForge — ИИ-тренер продуктовой разработки для студенческих команд УрФУ: ИКР, исследования, SMARTER, Lean Canvas, User Story Map, бэклог и спринты.'

const legalSeo: Record<LegalDocument, { title: string; description: string }> = {
  terms: {
    title: 'Пользовательское соглашение учебного пилота · DreamForge',
    description:
      'Условия участия студенческих команд УрФУ (ИРИТ-РТФ) в учебном пилоте DreamForge: работа с материалами, конфиденциальность и проверка ответов ИИ.',
  },
  privacy: {
    title: 'Политика конфиденциальности учебного пилота · DreamForge',
    description:
      'Как учебный сервис DreamForge (УрФУ, ИРИТ-РТФ) обрабатывает данные аккаунта, материалы команды, обращения к GigaChat API и одноразовые коды почты.',
  },
  consent: {
    title: 'Согласие на обработку персональных данных · DreamForge',
    description:
      'Согласие участника учебного пилота УрФУ (ИРИТ-РТФ) на обработку имени, email, логина и аватара для работы команд в DreamForge.',
  },
  cookies: {
    title: 'Файлы cookie и данные браузера · DreamForge',
    description:
      'Сведения об использовании функционального cookie df_cookie_notice и отсутствии рекламных или сторонних трекеров в DreamForge.',
  },
}

const privateDescriptions: Record<
  'projects' | 'project-new' | 'onboarding' | 'export' | 'workspace' | 'admin' | 'search' | 'notifications' | 'invite',
  { title: string; description: string }
> = {
  projects: {
    title: 'Проекты · DreamForge',
    description: 'Список учебных продуктовых проектов команды и переход к демопроекту в DreamForge.',
  },
  'project-new': {
    title: 'Создание проекта · DreamForge',
    description: 'Запуск нового командного проекта в рабочей среде DreamForge.',
  },
  onboarding: {
    title: 'Онбординг · DreamForge',
    description: 'Начальная настройка проектного пространства и разбор идеи команды с ИИ-тренером DreamForge.',
  },
  export: {
    title: 'Экспорт проекта · DreamForge',
    description: 'Печатная и файловая сводка артефактов проекта команды в DreamForge.',
  },
  workspace: {
    title: 'ИИ-тренер · DreamForge',
    description: 'Рабочее пространство DreamForge: артефакты PDLC, материалы исследований, бэклог, спринты и ИИ-тренер.',
  },
  admin: {
    title: 'Администрирование · DreamForge',
    description: 'Служебная панель модерации аккаунтов и контроля использования GigaChat в DreamForge.',
  },
  search: {
    title: 'Поиск · DreamForge',
    description: 'Поиск по проектам, исследовательским материалам, артефактам и задачам бэклога DreamForge.',
  },
  notifications: {
    title: 'Уведомления · DreamForge',
    description: 'Объявления учебного пилота и уведомления команды в DreamForge.',
  },
  invite: {
    title: 'Приглашение в команду · DreamForge',
    description: 'Присоединение участника к проектной команде по пригласительной ссылке DreamForge.',
  },
}

/** Определяет заголовок, описание, директиву индексации и чистый canonical-путь для маршрута SPA. */
export function resolveRouteSeo(
  route: Route,
  options?: { projectError?: 'not-found' | 'error' },
): RouteSeoMeta {
  if (options?.projectError === 'not-found') {
    return {
      title: 'Проект не найден · DreamForge',
      description: DEFAULT_DESCRIPTION,
      robots: 'noindex, nofollow',
      canonicalPath: null,
    }
  }
  if (options?.projectError === 'error') {
    return {
      title: 'Ошибка загрузки · DreamForge',
      description: DEFAULT_DESCRIPTION,
      robots: 'noindex, nofollow',
      canonicalPath: null,
    }
  }

  switch (route.name) {
    case 'home':
      return {
        title: 'DreamForge — ИИ-тренер продуктовой разработки',
        description: DEFAULT_DESCRIPTION,
        robots: 'index, follow',
        canonicalPath: '/login',
      }
    case 'login':
      return {
        title: 'Вход в DreamForge — ИИ-тренер продуктовой разработки',
        description:
          'Войдите в рабочий кабинет DreamForge для команд УрФУ: ИКР, интервью, SMARTER, Lean Canvas, User Story Map, бэклог и спринты с ИИ-тренером.',
        robots: 'index, follow',
        canonicalPath: '/login',
      }
    case 'register':
      return {
        title: 'Регистрация в DreamForge — ИИ-тренер для команд',
        description:
          'Создайте аккаунт участника учебного пилота УрФУ в DreamForge: доступ по почте, командные проекты до 7 человек и пошаговый ИИ-тренер.',
        robots: 'index, follow',
        canonicalPath: '/register',
      }
    case 'help':
      return {
        title: 'Частые вопросы о доступе и ИИ-тренере · DreamForge',
        description:
          'Ответы по работе с DreamForge: восстановление пароля, приглашение участников, загрузка обезличенных материалов и проверка цитат ИИ-тренера.',
        robots: 'index, follow',
        canonicalPath: '/faq',
      }
    case 'legal':
      return {
        ...legalSeo[route.document],
        robots: 'index, follow',
        canonicalPath: `/${route.document}`,
      }
    case 'invite':
      return {
        ...privateDescriptions.invite,
        robots: 'noindex, nofollow',
        canonicalPath: null,
      }
    case 'unknown':
      return {
        title: 'Страница не найдена · DreamForge',
        description: DEFAULT_DESCRIPTION,
        robots: 'noindex, nofollow',
        canonicalPath: null,
      }
    default:
      return {
        ...privateDescriptions[route.name],
        robots: 'noindex, nofollow',
        canonicalPath: routePath(route),
      }
  }
}

function upsertMeta(doc: Document, attrName: 'name' | 'property', attrValue: string, content: string): void {
  let tag = doc.head.querySelector(`meta[${attrName}="${attrValue}"]`)
  if (!tag) {
    tag = doc.createElement('meta')
    tag.setAttribute(attrName, attrValue)
    doc.head.appendChild(tag)
  }
  tag.setAttribute('content', content)
}

function upsertCanonical(doc: Document, href: string | null): void {
  const existing = doc.head.querySelector('link[rel="canonical"]')
  if (!href) {
    existing?.remove()
    return
  }
  const link = existing ?? doc.createElement('link')
  if (!existing) {
    link.setAttribute('rel', 'canonical')
    doc.head.appendChild(link)
  }
  link.setAttribute('href', href)
}

function removeMeta(doc: Document, attrName: 'name' | 'property', attrValue: string): void {
  doc.head.querySelector(`meta[${attrName}="${attrValue}"]`)?.remove()
}

export const FAQ_JSONLD_SCRIPT_ID = 'dreamforge-faq-jsonld'

export type FaqJsonLdItem = {
  question: string
  answer: string
}

/** Сериализует JSON-LD с безопасным экранированием HTML-тегов и разделителей строк JS. */
export function serializeJsonLd(payload: unknown): string {
  return (JSON.stringify(payload) ?? 'null')
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
}

/** Строит объект структурированных данных schema.org FAQPage по видимым вопросам /faq. */
export function buildFaqPageJsonLd(items: readonly FaqJsonLdItem[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map(item => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  }
}

/** Синхронизирует JSON-LD FAQPage в DOM и удаляет тег при уходе со страницы или при null. */
export function syncFaqJsonLd(
  items: readonly FaqJsonLdItem[] | null,
  doc?: Document,
): () => void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!targetDoc) return () => {}

  const selector = `script#${FAQ_JSONLD_SCRIPT_ID}`
  const removeTag = () => {
    targetDoc.head.querySelector(selector)?.remove()
  }

  if (!items || items.length === 0) {
    removeTag()
    return removeTag
  }

  const existing = targetDoc.head.querySelector(selector)
  const script = existing ?? targetDoc.createElement('script')
  script.setAttribute('type', 'application/ld+json')
  if (!existing) {
    script.setAttribute('id', FAQ_JSONLD_SCRIPT_ID)
    targetDoc.head.appendChild(script)
  }
  script.textContent = serializeJsonLd(buildFaqPageJsonLd(items))

  return removeTag
}

/** Синхронизирует title, description, robots, OpenGraph/Twitter и canonical в DOM при навигации. */
export function applyDocumentSeo(meta: RouteSeoMeta, doc?: Document, origin?: string): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!targetDoc) return

  const resolvedOrigin =
    origin ??
    (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : '')

  targetDoc.title = meta.title
  upsertMeta(targetDoc, 'name', 'description', meta.description)
  upsertMeta(targetDoc, 'name', 'robots', meta.robots)
  upsertMeta(targetDoc, 'property', 'og:title', meta.title)
  upsertMeta(targetDoc, 'property', 'og:description', meta.description)
  upsertMeta(targetDoc, 'name', 'twitter:title', meta.title)
  upsertMeta(targetDoc, 'name', 'twitter:description', meta.description)

  if (resolvedOrigin) {
    for (const [attrName, attrValue] of [
      ['property', 'og:image'],
      ['name', 'twitter:image'],
    ] as const) {
      const existing = targetDoc.head.querySelector(`meta[${attrName}="${attrValue}"]`)?.getAttribute('content') ?? '/og-cover.png'
      if (existing.startsWith('/')) {
        upsertMeta(targetDoc, attrName, attrValue, `${resolvedOrigin}/og-cover.png`)
      }
    }
  }

  if (meta.canonicalPath) {
    const href = resolvedOrigin ? `${resolvedOrigin}${meta.canonicalPath}` : meta.canonicalPath
    upsertCanonical(targetDoc, href)
    upsertMeta(targetDoc, 'property', 'og:url', href)
  } else {
    upsertCanonical(targetDoc, null)
    removeMeta(targetDoc, 'property', 'og:url')
  }
}
