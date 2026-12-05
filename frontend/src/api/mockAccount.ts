export type Profile = {
  name: string
  email: string
}

const profileKey = 'dreamforge.profile.v1'

export const accountApi = {
  readProfile(): Profile | null {
    try {
      const saved = localStorage.getItem(profileKey)
      if (!saved) return null

      const profile = JSON.parse(saved)
      if (typeof profile?.name !== 'string' || typeof profile?.email !== 'string') {
        return null
      }

      return { name: profile.name, email: profile.email }
    } catch {
      return null
    }
  },

  async register({ name, email }: Profile): Promise<Profile> {
    const profile = { name: name.trim(), email: email.trim() }
    localStorage.setItem(profileKey, JSON.stringify(profile))
    return profile
  },

  async login(email: string, password: string): Promise<Profile | null> {
    const profile = accountApi.readProfile()
    // The local mock stores a profile only. Password validation is limited to format.
    return profile && password.length >= 8 && profile.email.toLowerCase() === email.trim().toLowerCase()
      ? profile : null
  },
}
