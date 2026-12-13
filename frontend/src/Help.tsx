import { LegalLinks } from './Legal'
import { BackLink, SupportPageLayout, type HeaderAccountProps } from './ui'

const answers = [
  ['Как восстановить доступ?', 'На экране входа нажмите «Забыли пароль?» и введите подтверждённый адрес. Код из письма действует 10 минут. Если адрес ещё не подтверждён и войти не получается, обратитесь к организатору пилота.'],
  ['Как пригласить участника?', 'Выберите «Участники» в обзоре проекта. Владелец может добавить человека по адресу его аккаунта или создать отзывную ссылку на семь дней. Рекомендуемый состав — 5–7 человек.'],
  ['Как передать материалы тренеру?', 'Откройте «Исследование» → «Материалы». Добавьте заметку, интервью или опрос и отметьте проведённые материалы. Уберите из текста имена и контакты респондентов.'],
  ['Как проверить цитату?', 'Сверьте цитату в ответе ИИ с материалом по коду, например R01. Для анализа используйте проведённые материалы. Если вывод не подтверждается цитатой, попросите тренера уточнить ответ.'],
  ['Когда изменения от тренера сохраняются?', 'Тренер предлагает черновик. Просмотрите его и нажмите «Применить». Если участник уже изменил исходный артефакт, обновите данные и запросите новый черновик.'],
] as const

export function Help(props: HeaderAccountProps = {}) {
  const { profile } = props
  return (
    <SupportPageLayout
      {...props}
      publicAction={!profile ? <a className="header-action header-action--link" href="/login">Войти</a> : undefined}
    >
      <article className="project-card legal-document support-card faq-card">
        <BackLink href={profile ? '/projects' : '/login'} label={profile ? 'К проектам' : 'Ко входу'} />
        <h1>Частые вопросы</h1>
        <p className="support-lead">Ответы по доступу, командной работе и взаимодействию с ИИ-тренером.</p>
        {answers.map(([question, answer]) => (
          <details key={question}>
            <summary>
              <span>{question}</span>
              <svg className="faq-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </summary>
            <p>{answer}</p>
          </details>
        ))}
        <LegalLinks active="faq" />
      </article>
    </SupportPageLayout>
  )
}
