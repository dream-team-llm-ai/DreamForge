import { useState, type FormEvent } from 'react'
import type { Profile } from './api/mockAccount'
import { onboardingApi, type OnboardingDraft } from './api/mockOnboarding'
import { projectApi } from './api/mockProject'
import { MockApiError } from './api/mockStorage'
import type { AuthTokenResponse, ProjectOut } from './api/types'
import { AppHeader, BackButton, PrimaryButton, SkipLink } from './ui'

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

export function Onboarding({ profile, project, onBack, onComplete, onProjects, onLogout, onProfileChange, onAccountDeleted, onUnauthorized }: {
  profile: Profile
  project: ProjectOut
  onBack: () => void
  onComplete: () => void
  onProjects?: () => void
  onLogout?: () => void
  onProfileChange?: (next: AuthTokenResponse) => void
  onAccountDeleted?: () => void
  onUnauthorized?: () => void
}) {
  const [draft, setDraft] = useState(() => onboardingApi.readDraft(project.id))
  const [saving, setSaving] = useState(false)
  const [ideaError, setIdeaError] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const step = steps[draft.step]

  async function save(next: OnboardingDraft) {
    setDraft(next)
    try {
      await onboardingApi.saveDraft(project.id, next)
      setStorageError(false)
      return true
    } catch {
      setStorageError(true)
      return false
    }
  }

  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    if (draft.step === 0 && !draft.needs_idea_help && !draft.idea_summary.trim()) {
      setIdeaError(true)
      document.getElementById('onboarding-answer')?.focus()
      return
    }

    setSaving(true)
    try {
      if (draft.step < 2) {
        await save({ ...draft, step: draft.step === 0 ? 1 : 2 })
        return
      }
      const { step: currentStep, completed, ...answers } = draft
      await projectApi.completeOnboarding(profile.id, project.id, answers)
      onComplete()
    } catch (error) {
      if (error instanceof MockApiError && error.status === 401) (onUnauthorized ?? onLogout)?.()
      else setStorageError(true)
    } finally {
      setSaving(false)
    }
  }

  async function back() {
    setIdeaError(false)
    if (draft.step === 0) {
      if (await save(draft)) onBack()
    } else {
      await save({ ...draft, step: draft.step === 2 ? 1 : 0 })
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
            <p aria-live="polite">Шаг {draft.step + 1} из {steps.length}</p>
            <ol>
              {steps.map(({ label }, index) => (
                <li key={label} aria-current={index === draft.step ? 'step' : undefined}
                  className={index <= draft.step ? 'onboarding-step-reached' : undefined}>
                  {label}
                </li>
              ))}
            </ol>
          </div>
          <form className="onboarding-card" onSubmit={next} aria-labelledby="onboarding-title">
            <h1 id="onboarding-title">{step.title}</h1>
            <p className="onboarding-description" id="onboarding-description">{step.description}</p>
            <div className="onboarding-fields">
              <textarea id="onboarding-answer" aria-labelledby="onboarding-title"
                aria-describedby={ideaError ? 'onboarding-description onboarding-error' : 'onboarding-description'}
                aria-invalid={ideaError} disabled={saving} maxLength={[2000, 500, 1000][draft.step]} placeholder={step.placeholder} value={draft[step.field]}
                onChange={event => {
                  setIdeaError(false)
                  save({ ...draft, [step.field]: event.target.value, completed: false })
                }} />
              {draft.step === 0 && (
                <label className="onboarding-checkbox">
                  <input type="checkbox" disabled={saving} checked={draft.needs_idea_help} onChange={event => {
                    setIdeaError(false)
                    save({ ...draft, needs_idea_help: event.target.checked, completed: false })
                  }} />
                  У меня пока нет идеи, нужна помощь с её поиском
                </label>
              )}
              {ideaError && <p className="field-error" id="onboarding-error" role="alert">Опишите идею или отметьте, что нужна помощь.</p>}
            </div>
            <div className="onboarding-actions">
              <BackButton onClick={back} />
              <PrimaryButton type="submit" disabled={saving}>{draft.step === 2 ? 'Завершить' : 'Далее'}</PrimaryButton>
            </div>
            {storageError && <p className="onboarding-notice field-error" role="alert">Не удалось сохранить ответы в этом браузере.</p>}
          </form>
        </div>
      </main>
    </div>
  )
}
