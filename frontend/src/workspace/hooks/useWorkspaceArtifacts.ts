import { useCallback, useEffect, useRef, useState } from 'react'
import {
  canvasApi,
  getArtifact,
  ikrApi,
  ikrDocument,
  ikrView,
  materialsApi,
  putArtifact,
  researchAnalysisApi,
  researchApi,
  researchDocument,
  researchView,
  smarterApi,
  storyMapApi,
  type Ikr as IkrValue,
  type NormalizedArtifactOut,
  type ResearchPlan,
  type SmarterDraft,
} from '../../api/artifacts'
import { normalizeSmarter } from '../../api/normalizers'
import type {
  ArtifactDataMap,
  ArtifactModule,
  ArtifactPutRequest,
  CanvasData,
  MaterialCreate,
  MaterialOut,
  MaterialUpdate,
  ResearchAnalysisData,
  StoryMapData,
} from '../../api/types'
import type { ResearchSubtab } from '../Research'
import { useVersionedEditor } from '../useSaveQueue'
import type { WorkspaceInitialData } from './useWorkspaceData'

type EnqueueFn = <T>(key: string, save: () => Promise<T>) => Promise<T>

function useArtifact<M extends ArtifactModule, View>(params: {
  projectId: string
  module: M
  initialArtifact: NormalizedArtifactOut<M>
  saveArtifact?: (projectId: string, payload: ArtifactPutRequest<M>) => Promise<NormalizedArtifactOut<M>>
  toView: (data: ArtifactDataMap[M], previous?: View) => View
  toDocument: (value: View) => ArtifactDataMap[M]
  onSaved?: () => void
  onUnauthorized?: () => void
}) {
  const {
    projectId,
    module,
    initialArtifact,
    saveArtifact,
    toView,
    toDocument,
    onSaved,
    onUnauthorized,
  } = params
  type Snapshot = { artifact: NormalizedArtifactOut<M>; view: View }
  const [version, setVersion] = useState(initialArtifact.version)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const editor = useVersionedEditor<View, Snapshot>({
    initial: { artifact: initialArtifact, view: toView(initialArtifact.data) },
    load: async signal => {
      const artifact = await getArtifact(projectId, module, signal)
      if (!signal?.aborted && mountedRef.current) setVersion(artifact.version)
      return { artifact, view: toView(artifact.data) }
    },
    toView: (saved, previous) => toView(saved.artifact.data, previous),
    persist: async (confirmed, next) => {
      const data = toDocument(next)
      if (JSON.stringify(data) === JSON.stringify(confirmed.artifact.data)) {
        return {
          artifact: confirmed.artifact,
          view: toView(confirmed.artifact.data, next),
        }
      }
      const saveFn =
        saveArtifact ?? ((id: string, payload: ArtifactPutRequest<M>) => putArtifact(id, module, payload))
      const artifact = await saveFn(projectId, {
        expected_version: confirmed.artifact.version,
        data,
      })
      if (mountedRef.current) {
        setVersion(artifact.version)
        onSaved?.()
      }
      return {
        artifact,
        view: toView(artifact.data, next),
      }
    },
    debounceMs: 450,
    onUnauthorized,
  })

  async function confirmCurrent(): Promise<void> {
    await editor.flush()
    await editor.serialize(async () => {
      const current = editor.confirmed.current
      const data = toDocument(current.view)
      const saveFn =
        saveArtifact ?? ((id: string, payload: ArtifactPutRequest<M>) => putArtifact(id, module, payload))
      const artifact = await saveFn(projectId, {
        expected_version: current.artifact.version,
        data,
      })
      if (!mountedRef.current) return
      setVersion(artifact.version)
      editor.syncFromServer({
        artifact,
        view: toView(artifact.data, current.view),
      })
      onSaved?.()
    })
  }

  return { ...editor, version, confirmCurrent }
}

/** Инкапсулирует состояние и сохранение 6 артефактов и материалов исследования проекта. */
export function useWorkspaceArtifacts(params: {
  projectId: string
  initialData: WorkspaceInitialData
  enqueue: EnqueueFn
  onSaved: () => void
  onUnauthorized?: () => void
}) {
  const { projectId, initialData, enqueue, onSaved, onUnauthorized } = params

  const ikrEditor = useArtifact({
    projectId,
    module: 'ikr',
    initialArtifact: initialData.ikr,
    saveArtifact: ikrApi.save,
    toView: (data, previous?: IkrValue) => {
      const next = ikrView(data)
      if (previous) {
        next.funnel = next.funnel.map((row, index) => ({ ...row, id: previous.funnel[index]?.id ?? row.id }))
      }
      return next
    },
    toDocument: ikrDocument,
    onSaved,
    onUnauthorized,
  })

  const smarterEditor = useArtifact({
    projectId,
    module: 'smarter',
    initialArtifact: initialData.smarter,
    saveArtifact: smarterApi.save,
    toView: (criteria, previous?: SmarterDraft): SmarterDraft => ({
      criteria,
      expanded: previous ? previous.expanded : 'measurable',
    }),
    toDocument: view => normalizeSmarter(view.criteria as unknown as Record<string, unknown>),
    onSaved,
    onUnauthorized,
  })

  const researchEditor = useArtifact({
    projectId,
    module: 'research_plan',
    initialArtifact: initialData.researchPlan,
    saveArtifact: researchApi.save,
    toView: (data, previous?: ResearchPlan) => {
      const next = researchView(data)
      if (!previous) return next
      return {
        ...next,
        expanded: previous.expanded,
        goals: next.goals.map((row, i) => ({ ...row, id: previous.goals[i]?.id ?? row.id })),
        questions: next.questions.map((row, i) => ({ ...row, id: previous.questions[i]?.id ?? row.id })),
        hypotheses: next.hypotheses.map((row, i) => ({ ...row, id: previous.hypotheses[i]?.id ?? row.id })),
        tasks: next.tasks.map((row, i) => ({ ...row, id: previous.tasks[i]?.id ?? row.id })),
      }
    },
    toDocument: researchDocument,
    onSaved,
    onUnauthorized,
  })

  const analysisEditor = useArtifact({
    projectId,
    module: 'research_analysis',
    initialArtifact: initialData.researchAnalysis,
    saveArtifact: researchAnalysisApi.save,
    toView: (data): ResearchAnalysisData => data,
    toDocument: data => data,
    onSaved,
    onUnauthorized,
  })

  const canvasEditor = useArtifact({
    projectId,
    module: 'canvas',
    initialArtifact: initialData.canvas,
    saveArtifact: canvasApi.save,
    toView: (data): CanvasData => data,
    toDocument: data => data,
    onSaved,
    onUnauthorized,
  })

  const storyMapEditor = useArtifact({
    projectId,
    module: 'story_map',
    initialArtifact: initialData.storyMap,
    saveArtifact: storyMapApi.save,
    toView: (data): StoryMapData => data,
    toDocument: data => data,
    onSaved,
    onUnauthorized,
  })

  const [materials, setMaterials] = useState<MaterialOut[]>(initialData.materials)
  const [researchTab, setResearchTab] = useState<ResearchSubtab>('plan')
  const materialsMountedRef = useRef(true)
  useEffect(() => {
    materialsMountedRef.current = true
    return () => {
      materialsMountedRef.current = false
    }
  }, [])

  const saveMaterial = useCallback(
    async (id: string | null, payload: MaterialCreate & MaterialUpdate) => {
      if (id && Object.keys(payload).length === 0) return
      return enqueue('materials', async () => {
        const saved = id
          ? await materialsApi.updateMaterial(projectId, id, payload)
          : await materialsApi.createMaterial(projectId, payload)
        if (!materialsMountedRef.current) return saved
        setMaterials(current => (id ? current.map(item => (item.id === id ? saved : item)) : [...current, saved]))
        onSaved()
        return saved
      })
    },
    [enqueue, onSaved, projectId],
  )

  const editors = [ikrEditor, smarterEditor, researchEditor, analysisEditor, canvasEditor, storyMapEditor]
  async function flushArtifacts() {
    const results = await Promise.allSettled(editors.map(editor => editor.flush()))
    const failed = results.find(result => result.status === 'rejected')
    if (failed) throw failed.reason
  }
  const hasUnsavedArtifacts = () => editors.some(editor => editor.hasUnsaved())

  const flushArtifact = useCallback(
    async (artifactType: ArtifactModule) => {
      switch (artifactType) {
        case 'ikr':
          await ikrEditor.flush()
          return
        case 'smarter':
          await smarterEditor.flush()
          return
        case 'research_plan':
          await researchEditor.flush()
          return
        case 'research_analysis':
          await analysisEditor.flush()
          return
        case 'canvas':
          await canvasEditor.flush()
          return
        case 'story_map':
          await storyMapEditor.flush()
          return
      }
    },
    [analysisEditor, canvasEditor, ikrEditor, researchEditor, smarterEditor, storyMapEditor],
  )

  const reloadArtifact = useCallback(
    async (artifactType: ArtifactModule) => {
      switch (artifactType) {
        case 'ikr':
          await ikrEditor.reloadFromLatest()
          return
        case 'smarter':
          await smarterEditor.reloadFromLatest()
          return
        case 'research_plan':
          await researchEditor.reloadFromLatest()
          return
        case 'research_analysis':
          await analysisEditor.reloadFromLatest()
          setResearchTab('analysis')
          return
        case 'canvas':
          await canvasEditor.reloadFromLatest()
          return
        case 'story_map':
          await storyMapEditor.reloadFromLatest()
          return
      }
    },
    [analysisEditor, canvasEditor, ikrEditor, researchEditor, smarterEditor, storyMapEditor],
  )

  return {
    ikrEditor,
    smarterEditor,
    researchEditor,
    analysisEditor,
    canvasEditor,
    storyMapEditor,
    materials,
    saveMaterial,
    researchTab,
    setResearchTab,
    flushArtifact,
    flushArtifacts,
    hasUnsavedArtifacts,
    reloadArtifact,
  }
}
