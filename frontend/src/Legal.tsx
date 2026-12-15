import { useState } from 'react'
import { BackLink, SupportPageLayout, type HeaderAccountProps } from './ui'

export const PILOT_DOCUMENT_VERSION = 'pilot-2026-12'
export const DEFAULT_OPERATOR_NAME = 'Команда учебного проекта DreamForge (УрФУ, ИРИТ-РТФ)'
export const DEFAULT_OPERATOR_CONTACT =
  'через куратора учебного пилота УрФУ (справка по сервису — /faq)'

export type PilotOperator = {
  name: string
  contact: string
}

export function resolvePilotOperator(
  env: { VITE_OPERATOR_NAME?: string; VITE_OPERATOR_CONTACT?: string } = import.meta.env ?? {},
): PilotOperator {
  const name = env.VITE_OPERATOR_NAME?.trim() || DEFAULT_OPERATOR_NAME
  const contact = env.VITE_OPERATOR_CONTACT?.trim() || DEFAULT_OPERATOR_CONTACT
  return { name, contact }
}

export type LegalSection = {
  id: string
  heading: string
  text: string
}

export function buildLegalDocuments(operator: PilotOperator = resolvePilotOperator()) {
  const termsSections = [
    {
      id: 'terms-service',
      heading: 'Назначение учебного сервиса',
      text: 'DreamForge — учебный сервис для команд УрФУ (ИРИТ-РТФ): он помогает планировать продукт, вести материалы и обсуждать работу с ИИ-тренером. Результаты генерации следует проверять перед применением.',
    },
    {
      id: 'terms-materials',
      heading: 'Материалы и обезличивание данных',
      text: 'Используйте только материалы, которыми вправе делиться с командой и сервисом. Обезличивайте имена, телефоны, почту и другие персональные данные респондентов перед загрузкой интервью и опросов.',
    },
    {
      id: 'terms-confidentiality',
      heading: 'Конфиденциальность команды и 152-ФЗ',
      text: 'Сохраняйте конфиденциальность учебных материалов команды. Распространяйте общие проекты, интервью и результаты работы только с согласия их участников и соблюдайте требования 152-ФЗ при работе с чужими данными.',
    },
    {
      id: 'terms-access',
      heading: 'Доступ к аккаунту и поддержка',
      text: `Защищайте пароль и обращайтесь за поддержкой ${operator.contact}. Временное ограничение доступа возможно при нарушении правил пилота или для защиты аккаунта; причина и срок показываются при входе.`,
    },
  ] as const

  const privacySections = [
    {
      id: 'privacy-operator',
      heading: 'Организатор и контакты',
      text: `Организатор учебного пилота: ${operator.name}. Контакт для обращений по данным и отзыву согласия: ${operator.contact}.`,
    },
    {
      id: 'privacy-data',
      heading: 'Обрабатываемые данные',
      text: 'Сервис обрабатывает данные аккаунта (имя, email, логин, при желании — аватар), состав команды, рабочие материалы и диалоги. Они используются для входа, совместной работы в проектах, ответов ИИ-тренера и защиты от злоупотреблений.',
    },
    {
      id: 'privacy-ai',
      heading: 'Передача контекста в GigaChat API',
      text: 'При обращении к живому ИИ-тренеру формулировка запроса, обезличенный контекст проекта и текст прочитанных фрагментов материалов передаются в GigaChat API как загружены (поэтому ПДн респондентов необходимо удалить до загрузки). Логины, email, пароли, ключи доступа и иные ПДн аккаунтов участников в инструменты модели не передаются.',
    },
    {
      id: 'privacy-account',
      heading: 'Почтовые коды и удаление аккаунта',
      text: 'При подтверждении почты или восстановлении пароля почтовый сервис Resend получает только адрес получателя и письмо с одноразовым кодом. Удалить аккаунт можно самостоятельно в настройках профиля или через контакт учебного пилота.',
    },
  ] as const

  const consentSections = [
    {
      id: 'consent-scope',
      heading: 'Состав данных и цель обработки',
      text: `Для участия в учебном пилоте УрФУ (ИРИТ-РТФ) вы разрешаете организатору пилота (${operator.name}) обрабатывать указанные вами имя, email, логин и загруженный аватар в целях входа, управления аккаунтом и командной работы в проектах.`,
    },
    {
      id: 'consent-term',
      heading: 'Действия, срок и отзыв согласия',
      text: `Обработка включает запись, хранение, обновление, обезличивание и удаление этих данных на срок проведения учебного пилота до удаления аккаунта или отзыва согласия (${operator.contact}). Подробности работы с ИИ-моделью и материалами указаны в политике конфиденциальности.`,
    },
  ] as const

  return {
    terms: {
      title: 'Пользовательское соглашение',
      sections: termsSections,
      paragraphs: termsSections.map(section => section.text),
    },
    privacy: {
      title: 'Политика конфиденциальности',
      sections: privacySections,
      paragraphs: privacySections.map(section => section.text),
    },
    consent: {
      title: 'Согласие на обработку персональных данных',
      sections: consentSections,
      paragraphs: consentSections.map(section => section.text),
    },
    cookies: {
      title: 'Файлы cookie и данные браузера',
      sections: [] as readonly LegalSection[],
      paragraphs: [
        'DreamForge использует только функциональный cookie df_cookie_notice, чтобы запомнить, что вы прочитали уведомление. Срок хранения — 180 дней, флаг SameSite=Lax (и Secure по HTTPS). Его можно удалить в настройках браузера.',
        'На сайте нет рекламных, аналитических и сторонних трекинговых cookie. Токен доступа хранится в локальном хранилище браузера до выхода из аккаунта или сброса сессии. Рабочие материалы и настройки проекта хранятся на сервере.',
      ],
    },
  } as const
}

export const legalDocuments = buildLegalDocuments()

export type LegalDocument = keyof typeof legalDocuments

export function LegalLinks({ active }: { active?: LegalDocument | 'faq' } = {}) {
  return (
    <nav className="legal-links" aria-label="Правовые документы">
      <div className="legal-links-row">
        <a href="/terms" aria-current={active === 'terms' ? 'page' : undefined}>Соглашение</a>
        <a href="/privacy" aria-current={active === 'privacy' ? 'page' : undefined}>Конфиденциальность</a>
      </div>
      <div className="legal-links-row">
        <a href="/consent" aria-current={active === 'consent' ? 'page' : undefined}>Согласие</a>
        <a href="/cookies" aria-current={active === 'cookies' ? 'page' : undefined}>Cookie</a>
        <a href="/faq" aria-current={active === 'faq' ? 'page' : undefined}>FAQ</a>
      </div>
    </nav>
  )
}

export function LegalReturnActions({
  profile,
  showTopLink = false,
}: {
  profile?: HeaderAccountProps['profile']
  showTopLink?: boolean
}) {
  return (
    <div className="legal-return">
      {profile ? (
        <a className="support-secondary-link" href="/projects">К проектам</a>
      ) : (
        <>
          <a className="support-secondary-link" href="/login">Вернуться к входу</a>
          <a className="support-secondary-link" href="/register">К регистрации</a>
        </>
      )}
      {showTopLink && (
        <a className="support-secondary-link" href="#document-top">Наверх</a>
      )}
    </div>
  )
}

export function LegalPage({
  document,
  operator,
  profile,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
}: HeaderAccountProps & {
  document: LegalDocument
  operator?: PilotOperator
}) {
  const activeOperator = operator ?? resolvePilotOperator()
  const docs = operator ? buildLegalDocuments(activeOperator) : legalDocuments
  const { title, sections, paragraphs } = docs[document]
  const fromRegistration = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('from') === 'registration'
  return (
    <SupportPageLayout
      profile={profile}
      onProjects={onProjects}
      onLogout={onLogout}
      onProfileChange={onProfileChange}
      onAccountDeleted={onAccountDeleted}
      publicAction={!profile ? <a className="header-action header-action--link" href="/login">Войти</a> : undefined}
    >
      <article id="document-top" className="project-card legal-document support-card">
        <BackLink href={profile ? '/projects' : '/login'} label={profile ? 'К проектам' : 'Ко входу'} />
        <h1>{title}</h1>
        {document !== 'cookies' && <div className="legal-document-meta">
          <p role="status">Редакция учебного пилота УрФУ (ИРИТ-РТФ).</p>
          <p>Редакция {PILOT_DOCUMENT_VERSION} · Оператор: {activeOperator.name}</p>
        </div>}
        {sections.length > 0 && (
          <nav className="legal-toc" aria-label="Содержание документа">
            <p className="legal-toc-title">Содержание</p>
            <ol className="legal-toc-list">
              {sections.map(section => (
                <li key={section.id}>
                  <a href={`#${section.id}`}>{section.heading}</a>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="legal-document-body">
          {sections.length > 0
            ? sections.map(section => (
                <section key={section.id} id={section.id} className="legal-section">
                  <h2>{section.heading}</h2>
                  <p>{section.text}</p>
                </section>
              ))
            : paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
        </div>
        <LegalLinks active={document} />
        {fromRegistration && <p className="legal-return-hint">Вернитесь на вкладку регистрации, чтобы продолжить заполнение формы.</p>}
        <LegalReturnActions profile={profile} showTopLink={sections.length > 0} />
      </article>
    </SupportPageLayout>
  )
}

const noticeCookie = 'df_cookie_notice=1'

export function CookieNotice() {
  const [visible, setVisible] = useState(() => typeof document !== 'undefined' &&
    !document.cookie.split(';').some(value => value.trim() === noticeCookie))

  function acknowledge() {
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${noticeCookie}; Path=/; Max-Age=15552000; SameSite=Lax${secure}`
    setVisible(false)
  }

  return visible ? (
    <aside className="cookie-notice" aria-label="Уведомление о cookie">
      <p>Функциональный cookie запоминает, что вы прочитали это уведомление. <a href="/cookies">Подробнее</a></p>
      <button type="button" className="primary-button" onClick={acknowledge}>Понятно</button>
    </aside>
  ) : null
}
