import { useState, type FormEvent } from 'react'
import type { Profile } from './api/account'
import { ApiError, errorMessage } from './api/client'
import { projectApi } from './api/projects'
import type { AuthTokenResponse, OnboardingOut, ProjectOut } from './api/types'
import { AppHeader, BackButton, PrimaryButton, SkipLink } from './ui'
import './projectActions.css'

const steps = [
  {
    label: 'Идея',
    title: 'Какая у вас идея проекта?',
    description: 'Это поможет подобрать маршрут. Ответ можно изменить позже.',
    placeholder: 'Расскажите, какой продукт вы хотите создать и какую проблему он будет решать',
    field: 'idea_summary',
  },
  {
    label: 'Команда',
    title: 'С кем вы работаете над проектом?',
    description: 'Расскажите о команде или укажите, что работаете самостоятельно.',
    placeholder: 'Укажите участников команды и их роли в проекте',
    field: 'team_info',
  },
  {
    label: 'Опыт',
    title: 'Какой у вас опыт в разработке продуктов?',
    description: 'Это поможет подобрать подходящие задания и материалы.',
    placeholder: 'Расскажите, над какими проектами вы уже работали',
    field: 'experience_level',
  },
] as const

export function Onboarding({
  profile,
  project,
  initialStep = 0,
  onBack,
  onComplete,
  onProjects,
  onLogout,
  onProfileChange,
  onAccountDeleted,
  onUnauthorized,
}: {
  profile: Profile
  project: ProjectOut
  initialStep?: 0 | 1 | 2
  onBack: () => void
  onComplete: (project: ProjectOut) => void
  onProjects?: () => void
  onLogout?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
  onUnauthorized?: () => void
}) {
  const [stepIndex, setStepIndex] = useState<0 | 1 | 2>(initialStep)
  const [answers, setAnswers] = useState<OnboardingOut>(() => ({
    idea_summary: project.onboarding.idea_summary || project.description.slice(0, 2000),
    needs_idea_help: project.onboarding.needs_idea_help,
    team_info: project.onboarding.team_info,
    experience_level: project.onboarding.experience_level,
  }))
  const [saving, setSaving] = useState(false)
  const [ideaError, setIdeaError] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const step = steps[stepIndex]

  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSubmitError('')

    if (stepIndex === 0 && !answers.needs_idea_help && !answers.idea_summary.trim()) {
      setIdeaError(true)
      document.getElementById('onboarding-answer')?.focus()
      return
    }

    if (stepIndex < 2) {
      setStepIndex(stepIndex === 0 ? 1 : 2)
      return
    }

    if (answers.experience_level.length > 1000) {
      setSubmitError('Уровень опыта не должен превышать 1000 символов.')
      document.getElementById('onboarding-answer')?.focus()
      return
    }

    setSaving(true)
    try {
      const updatedProject = await projectApi.completeOnboarding(project.id, answers)
      onComplete(updatedProject)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onUnauthorized?.()
      } else {
        setSubmitError(errorMessage(error, 'Не удалось сохранить ответы онбординга. Попробуйте ещё раз.'))
      }
    } finally {
      setSaving(false)
    }
  }

  function back() {
    if (saving) return
    setIdeaError(false)
    setSubmitError('')
    if (stepIndex === 0) {
      onBack()
    } else {
      setStepIndex(stepIndex === 2 ? 1 : 0)
    }
  }

  return (
    <div className="project-page">
      <SkipLink />
      <AppHeader
        profile={profile}
        onProjects={onProjects}
        onLogout={onLogout}
        onProfileChange={onProfileChange}
        onAccountDeleted={onAccountDeleted}
      />
      <main className="onboarding-main" id="main-content" tabIndex={-1}>
        <div className="onboarding-layout">
          <div className="onboarding-progress" aria-label="Прогресс онбординга">
            <p className="onboarding-step-pill" aria-live="polite">Шаг {stepIndex + 1} из {steps.length}</p>
            <ol>
              {steps.map(({ label }, index) => (
                <li
                  key={label}
                  aria-current={index === stepIndex ? 'step' : undefined}
                  className={index <= stepIndex ? 'onboarding-step-reached' : undefined}
                >
                  {index + 1}. {label}
                </li>
              ))}
            </ol>
          </div>
          <form className="onboarding-card" onSubmit={next} aria-labelledby="onboarding-title">
            <h1 id="onboarding-title">{step.title}</h1>
            <p className="onboarding-description" id="onboarding-description">{step.description}</p>
            {stepIndex === 0 && <p className="onboarding-description">После трёх коротких шагов откроется рабочая область проекта.</p>}
            <div className={stepIndex === 0 && answers.needs_idea_help ? 'onboarding-fields onboarding-idea-optional' : 'onboarding-fields'}>
              <textarea
                id="onboarding-answer"
                aria-labelledby="onboarding-title"
                aria-describedby={[
                  'onboarding-description',
                  stepIndex === 1 ? 'onboarding-team-note' : undefined,
                  ideaError ? 'onboarding-error' : undefined,
                ].filter(Boolean).join(' ')}
                aria-invalid={ideaError}
                disabled={saving}
                maxLength={[2000, 500, 1000][stepIndex]}
                placeholder={step.placeholder}
                value={answers[step.field]}
                onChange={event => {
                  setIdeaError(false)
                  setSubmitError('')
                  const value = event.target.value
                  setAnswers(current => ({ ...current, [step.field]: value }))
                }}
              />
              {stepIndex === 1 && (
                <p className="onboarding-team-note" id="onboarding-team-note" role="note">
                  Текст о составе команды помогает ИИ-тренеру учитывать ваши роли, но сам по себе не добавляет участников в проект.
                  Пригласить коллег можно сразу после создания проекта в разделе «Команда проекта» → «Участники».
                </p>
              )}
              {stepIndex === 0 && (
                <label className="onboarding-checkbox">
                  <input
                    type="checkbox"
                    disabled={saving}
                    checked={answers.needs_idea_help}
                    onChange={event => {
                      setIdeaError(false)
                      setSubmitError('')
                      const checked = event.target.checked
                      setAnswers(current => ({ ...current, needs_idea_help: checked }))
                    }}
                  />
                  У меня пока нет идеи, нужна помощь с её поиском
                </label>
              )}
              {stepIndex === 0 && answers.needs_idea_help && (
                <p className="onboarding-helper-banner" role="status">
                  Отлично: на старте выделим главный шаг «Разобрать идею» с ИИ-тренером. Поле выше можно оставить пустым.
                </p>
              )}
              {ideaError && (
                <p className="field-error" id="onboarding-error" role="alert">
                  Опишите идею или отметьте, что нужна помощь.
                </p>
              )}
            </div>
            {stepIndex === 2 && (
              <section className="onboarding-finish-card" aria-label="Следующий шаг после онбординга">
                {answers.needs_idea_help ? (
                  <>
                    <h2>Следующий шаг: разбор идеи с ИИ-тренером</h2>
                    <p>
                      Вы отметили, что нужна помощь с поиском идеи — поэтому сначала откроется диалог с ИИ-тренером,
                      где можно сформулировать проблему и ценность продукта.
                    </p>
                    <p className="onboarding-finish-nav">
                      Вернуться на «Обзор проекта» можно в любой момент через пункт «Обзор проекта» в левой панели навигации —
                      там виден весь маршрут, команда и прогресс по этапам.
                    </p>
                  </>
                ) : (
                  <>
                    <h2>Следующий шаг: старт в ИИ-тренере</h2>
                    <p>
                      Сразу после настройки откроется ИИ-тренер с контекстом вашей идеи, команды и опыта —
                      так проще проверить формулировку и перейти к первому этапу ИКР.
                    </p>
                    <p className="onboarding-finish-nav">
                      Вернуться на «Обзор проекта» можно в любой момент через пункт «Обзор проекта» в левой панели навигации —
                      оттуда открываются все этапы маршрута и участники.
                    </p>
                  </>
                )}
              </section>
            )}
            <div className="onboarding-actions">
              <BackButton onClick={back} />
              <PrimaryButton type="submit" disabled={saving} aria-busy={saving}>
                {saving
                  ? 'Сохраняем…'
                  : stepIndex === 2
                    ? answers.needs_idea_help
                      ? 'Перейти к разбору идеи'
                      : 'Завершить'
                    : 'Далее'}
              </PrimaryButton>
            </div>
            {submitError && (
              <p className="onboarding-notice field-error" role="alert">
                {submitError}
              </p>
            )}
          </form>
        </div>
      </main>
    </div>
  )
}
