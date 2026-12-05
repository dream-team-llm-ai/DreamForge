export type FunnelLevel = { id: string; text: string }

export type Ikr = {
  levels: [string, string, string]
  funnel: FunnelLevel[]
}

function key(email: string) {
  return `dreamforge.ikr.v1:${email.trim().toLowerCase()}`
}

export const ikrApi = {
  read(email: string): Ikr {
    try {
      const saved = JSON.parse(localStorage.getItem(key(email)) ?? 'null')
      if (saved && Array.isArray(saved.funnel) && Array.isArray(saved.levels) && saved.levels.length === 3) return saved
    } catch {
      // Start with the default form when local storage is unavailable.
    }
    return {
      levels: ['', '', ''],
      funnel: Array.from({ length: 4 }, (_, index) => ({ id: `initial-${index}`, text: '' })),
    }
  },

  save(email: string, value: Ikr) {
    localStorage.setItem(key(email), JSON.stringify(value))
  },
}
