import { useState } from 'react'

export const PILOT_DOCUMENT_VERSION = 'pilot-2026-12'

export const legalDocuments = {
  terms: {
    title: 'Пользовательское соглашение',
    paragraphs: [
      'DreamForge помогает учебным командам планировать продукт, вести материалы и обсуждать работу с ИИ-тренером. Результаты генерации следует проверять перед применением.',
      'Используйте только материалы, которыми вправе делиться с командой и сервисом. Заменяйте имена, контакты и другие идентификаторы респондентов перед загрузкой интервью и опросов.',
      'Сохраняйте конфиденциальность материалов команды. Распространяйте общие проекты, интервью и результаты работы только с согласия их правообладателей и соблюдайте правила обработки персональных данных.',
      'Защищайте пароль и сообщайте организатору пилота о потере доступа. Временное ограничение доступа возможно при нарушении правил или для защиты аккаунта. Причина и срок сообщаются при входе.',
    ],
  },
  privacy: {
    title: 'Политика конфиденциальности',
    paragraphs: [
      'Сервис обрабатывает данные аккаунта, состав команды, содержание рабочих материалов и диалогов. Они используются для входа, совместной работы, ответов тренера и защиты сервиса.',
      'При работе с живым тренером запрос, нужный контекст проекта и прочитанные фрагменты материалов передаются GigaChat. Пароль, ключи доступа и контактные данные участников в запрос включать нельзя.',
      'При отправке кода подтверждения или восстановления почтовый сервис Resend получает адрес получателя и текст письма с одноразовым кодом.',
      'Условия хранения, основания обработки, реквизиты оператора и канал обращений утверждаются перед публичным запуском. Для запросов по учебному пилоту используйте контакт, предоставленный организатором.',
    ],
  },
  consent: {
    title: 'Согласие на обработку персональных данных',
    paragraphs: [
      'Для участия в учебном пилоте вы разрешаете обрабатывать имя, email, логин и добавленный вами аватар. Цели обработки — вход, управление аккаунтом и совместная работа в проектах.',
      'Обработка включает запись, хранение, обновление и удаление этих данных. Отозвать согласие можно через организатора пилота. Сведения о работе ИИ и данные в материалах описаны в политике конфиденциальности.',
    ],
  },
  cookies: {
    title: 'Файлы cookie и данные браузера',
    paragraphs: [
      'DreamForge использует функциональный cookie df_cookie_notice, чтобы запомнить, что вы прочитали уведомление. Срок хранения — 180 дней. Его можно удалить в настройках браузера.',
      'На этом сайте нет рекламных cookie. Токен доступа хранится в локальном хранилище браузера до выхода из аккаунта или сброса сессии. Рабочие материалы и настройки проекта хранятся на сервере.',
    ],
  },
} as const

export type LegalDocument = keyof typeof legalDocuments

export function LegalLinks() {
  return (
    <nav className="legal-links" aria-label="Правовые документы">
      <a href="/terms">Соглашение</a>
      <a href="/privacy">Конфиденциальность</a>
      <a href="/consent">Согласие</a>
      <a href="/cookies">Cookie</a>
      <a href="/faq">FAQ</a>
    </nav>
  )
}

export function LegalPage({ document }: { document: LegalDocument }) {
  const { title, paragraphs } = legalDocuments[document]
  const fromRegistration = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('from') === 'registration'
  return (
    <main id="main-content" className="project-main">
      <article className="project-card legal-document support-card">
        <h1>{title}</h1>
        {document !== 'cookies' && <div className="legal-document-meta">
          <p role="status">Проект документа для утверждения перед публичным запуском.</p>
          <p>Редакция {PILOT_DOCUMENT_VERSION}</p>
        </div>}
        {paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
        <LegalLinks />
        {fromRegistration && <p className="legal-return-hint">Вернитесь на вкладку регистрации, чтобы продолжить заполнение формы.</p>}
        <div className="legal-return"><a href="/login">Вернуться к входу</a><a href="/register">К регистрации</a></div>
      </article>
    </main>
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
