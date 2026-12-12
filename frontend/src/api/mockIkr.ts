import type { IkrData } from './types'
import { artifactApi } from './mockArtifact'
import { normalizeIkr } from './normalizers'

export type FunnelLevel = { id: string; text: string; order?: number }

export type Ikr = {
  levels: [string, string, string]
  funnel: FunnelLevel[]
}

export function ikrView(data: IkrData): Ikr {
  return {
    levels: [data.level_1_self_service, data.level_2_no_system, data.level_3_no_need],
    funnel: data.funnel_levels.map((row, index) => ({ id: 'level-' + index, text: row.text, order: row.order })),
  }
}

export function ikrDocument(value: Ikr): IkrData {
  return {
    level_1_self_service: value.levels[0], level_2_no_system: value.levels[1], level_3_no_need: value.levels[2],
    funnel_levels: value.funnel.map((row, index) => ({ order: row.order ?? index + 1, text: row.text })),
  }
}

export const ikrApi = artifactApi('ikr', 'ikr', raw => {
  const levels = Array.isArray(raw.levels) ? raw.levels : []
  return normalizeIkr({
    ...raw,
    level_1_self_service: levels[0], level_2_no_system: levels[1], level_3_no_need: levels[2],
  })
})
