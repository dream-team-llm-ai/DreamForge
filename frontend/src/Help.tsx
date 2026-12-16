import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import { LegalLinks, LegalReturnActions, resolvePilotOperator, type PilotOperator } from './Legal'
import { syncFaqJsonLd } from './seo'
import { BackLink, SupportPageLayout, type HeaderAccountProps } from './ui'

type FaqItem = {
  id: string
  question: string
  answer: string
}

/** Вычисляет индекс следующего элемента FAQ при клавиатурной навигации стрелками/Home/End. */
export function nextFaqSummaryIndex(currentIndex: number, total: number, key: string): number | null {
  if (total <= 0) return null
  if (key === 'ArrowDown') return (currentIndex + 1) % total
  if (key === 'ArrowUp') return (currentIndex - 1 + total) % total
  if (key === 'Home') return 0
  if (key === 'End') return total - 1
  return null
}

export function buildFaqItems(operator: PilotOperator): readonly FaqItem[] {
  return [
    {
      id: 'faq-team',
      question: 'Как войти в проект и какая роль у участников команды?',
      answer:
        'Войдите по почте или логину. В обзоре проекта откройте «Участники»: владелец проекта может пригласить участника по адресу его аккаунта или создать отзывную ссылку на 7 дней (рекомендуемый состав — 5–7 человек). Приглашённый участник сразу работает с артефактами, материалами, бэклогом и тренером, а управление доступом и удаление проекта остаётся у владельца.',
    },
    {
      id: 'faq-materials',
      question: 'Как загрузить материалы исследования без персональных данных?',
      answer:
        'Откройте «Исследование» → «Материалы», добавьте интервью, заметку или опрос и отметьте проведённые источники (коды R01, M01). Перед загрузкой обязательно удалите из текста имена, телефоны, почту и другие персональные данные респондентов.',
    },
    {
      id: 'faq-drafts',
      question: 'Как работает черновик ИИ-тренера и кнопка «Применить»?',
      answer:
        'ИИ-тренер не перезаписывает артефакты автоматически: он формирует черновик предложения. Проверьте предложенный текст и цитаты, при необходимости добавьте причину правки и нажмите «Применить». Если кто-то из команды уже изменил артефакт, обновите данные и запросите новый черновик.',
    },
    {
      id: 'faq-access',
      question: 'Как восстановить доступ к аккаунту?',
      answer:
        `На экране входа нажмите «Забыли пароль?» и введите подтверждённый адрес почты. Код из письма действует 10 минут. Если почта ещё не подтверждена и войти не получается, обратитесь к организатору пилота — ${operator.contact}.`,
    },
    {
      id: 'faq-quotes',
      question: 'Как проверить цитату в выводе ИИ-тренера?',
      answer:
        'Сверьте дословную цитату в карточке предложения с исходным материалом по коду источника (например, R01 или M01). В анализ попадают только проведённые материалы; если вывод не подтверждается цитатой, попросите тренера уточнить ответ или внесите вывод вручную.',
    },
    {
      id: 'faq-handoff',
      question: 'Зачем в экспорте карточки решения упражнение «Передай решение»?',
      answer:
        'Упражнение «Передай решение» помогает проверить, понимает ли команда смысл правки без автора: отметьте чекбокс в «Истории изменений», сохраните .md и попросите напарника своими словами объяснить, что изменится в продукте и какое новое свидетельство заставит решение пересмотреть.',
    },
  ]
}

export function Help(props: HeaderAccountProps & { operator?: PilotOperator } = {}) {
  const { profile, operator, ...headerProps } = props
  const { name: operatorName, contact: operatorContact } = operator ?? resolvePilotOperator()
  const items = useMemo(
    () => buildFaqItems({ name: operatorName, contact: operatorContact }),
    [operatorName, operatorContact],
  )
  const summaryRefs = useRef<Array<HTMLElement | null>>([])

  useEffect(() => syncFaqJsonLd(items), [items])

  function handleSummaryKeyDown(index: number, event: KeyboardEvent<HTMLElement>) {
    const nextIndex = nextFaqSummaryIndex(index, items.length, event.key)
    if (nextIndex === null) return
    event.preventDefault()
    summaryRefs.current[nextIndex]?.focus()
  }

  return (
    <SupportPageLayout
      profile={profile}
      {...headerProps}
      publicAction={!profile ? <a className="header-action header-action--link" href="/login">Войти</a> : undefined}
    >
      <article id="document-top" className="project-card legal-document support-card faq-card">
        <BackLink href={profile ? '/projects' : '/login'} label={profile ? 'К проектам' : 'Ко входу'} />
        <h1>Частые вопросы</h1>
        <p className="support-lead">
          Практические ответы по входу в команду, загрузке материалов без персональных данных, работе с черновиками ИИ-тренера и восстановлению доступа.
        </p>
        {items.map((item, index) => (
          <details key={item.id} id={item.id}>
            <summary
              ref={el => { summaryRefs.current[index] = el }}
              onKeyDown={event => handleSummaryKeyDown(index, event)}
            >
              <span>{item.question}</span>
              <svg className="faq-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </summary>
            <p>{item.answer}</p>
          </details>
        ))}
        <LegalLinks active="faq" />
        <LegalReturnActions profile={profile} />
      </article>
    </SupportPageLayout>
  )
}
