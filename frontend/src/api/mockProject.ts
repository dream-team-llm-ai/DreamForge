export type Project = {
  name: string
  description: string
}

export const projectDescriptionLimit = 500

function projectKey(email: string) {
  return `dreamforge.project.v1:${email.trim().toLowerCase()}`
}

export const projectApi = {
  readProject(email: string): Project | null {
    try {
      const saved = localStorage.getItem(projectKey(email))
      if (!saved) return null

      const project = JSON.parse(saved)
      if (typeof project?.name !== 'string' || typeof project?.description !== 'string') {
        return null
      }

      return { name: project.name, description: project.description }
    } catch {
      return null
    }
  },

  async saveProject(email: string, project: Project): Promise<Project> {
    const saved = { name: project.name.trim(), description: project.description }
    localStorage.setItem(projectKey(email), JSON.stringify(saved))
    return saved
  },
}
