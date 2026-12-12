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

function onboardingKey(projectId: string) {
  return `dreamforge.onboarding.v1:${projectId}`
}

export const onboardingApi = {
  readDraft(projectId: string): OnboardingDraft {
    try {
      const saved = JSON.parse(localStorage.getItem(onboardingKey(projectId)) ?? 'null')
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

  async saveDraft(projectId: string, draft: OnboardingDraft) {
    localStorage.setItem(onboardingKey(projectId), JSON.stringify(draft))
    return draft
  },
}
