export type OnboardingStep = 0 | 1 | 2

export type OnboardingDraft = {
  step: OnboardingStep
  idea_summary: string
  needs_idea_help: boolean
  team_info: string
  experience_level: string
  completed: boolean
}

const initialDraft: OnboardingDraft = {
  step: 0,
  idea_summary: '',
  needs_idea_help: false,
  team_info: '',
  experience_level: '',
  completed: false,
}

function onboardingKey(email: string) {
  return `dreamforge.onboarding.v1:${email.trim().toLowerCase()}`
}

export const onboardingApi = {
  readDraft(email: string): OnboardingDraft {
    try {
      const saved = JSON.parse(localStorage.getItem(onboardingKey(email)) ?? 'null')
      if (!saved) return { ...initialDraft }

      return {
        step: saved.step === 1 || saved.step === 2 ? saved.step : 0,
        idea_summary: typeof saved.idea_summary === 'string' ? saved.idea_summary : '',
        needs_idea_help: saved.needs_idea_help === true,
        team_info: typeof saved.team_info === 'string' ? saved.team_info : '',
        experience_level: typeof saved.experience_level === 'string' ? saved.experience_level : '',
        completed: saved.completed === true,
      }
    } catch {
      return { ...initialDraft }
    }
  },

  saveDraft(email: string, draft: OnboardingDraft) {
    localStorage.setItem(onboardingKey(email), JSON.stringify(draft))
  },
}
