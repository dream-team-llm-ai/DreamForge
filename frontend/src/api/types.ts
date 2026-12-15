/** Строгие DTO-типы под замороженный контракт contracts/openapi.json (46 операций /api/v1). */

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[]
export type JsonObject = { [key: string]: JsonValue }

export type ErrorCode =
  | 'AUTH_INVALID_CREDENTIALS'
  | 'AUTH_TOKEN_EXPIRED'
  | 'AUTH_BUSY'
  | 'AUTH_RATE_LIMITED'
  | 'RATE_LIMITED'
  | 'REGISTRATION_INVITE_REQUIRED'
  | 'REGISTRATION_DOMAIN_NOT_ALLOWED'
  | 'EMAIL_ALREADY_EXISTS'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'
  | 'PAYLOAD_TOO_LARGE'
  | 'VALIDATION_ERROR'
  | 'PROJECT_MEMBER_LIMIT_EXCEEDED'
  | 'OWNER_CANNOT_LEAVE'
  | 'QUOTA_EXCEEDED'
  | 'WORKSPACE_VERSION_CONFLICT'
  | 'DIALOG_ALREADY_EXISTS'
  | 'GENERATION_IN_PROGRESS'
  | 'CLIENT_MESSAGE_ID_CONFLICT'
  | 'DRAFT_STALE'
  | 'DRAFT_DISMISSED'
  | 'ARTIFACT_VERSION_CONFLICT'
  | 'BACKLOG_VERSION_CONFLICT'
  | 'SPRINT_CAPACITY_EXCEEDED'
  | 'SPRINT_VERSION_CONFLICT'
  | 'SPRINT_INVALID_STATE'
  | 'ACTIVE_SPRINT_EXISTS'
  | 'REVIEW_VERSION_CONFLICT'
  | 'LLM_BUSY'
  | 'LLM_BUDGET_EXCEEDED'
  | 'LLM_REFUSED'
  | 'LLM_CONTEXT_TOO_LARGE'
  | 'SOURCE_NOT_IN_PROJECT'
  | 'LLM_TIMEOUT'
  | 'LLM_PROVIDER_ERROR'
  | 'LLM_INVALID_JSON'
  | 'INTERNAL_ERROR'

export interface ErrorDetail {
  code: ErrorCode | (string & {})
  message: string
  details?: JsonObject | null
}

export interface ErrorResponse {
  error: ErrorDetail
}

// --- Auth ---

export interface RegisterRequest {
  name: string
  email: string
  password: string
  invite_code?: string | null
  terms_version?: 'pilot-2026-12'
  privacy_version?: 'pilot-2026-12'
}

export type LoginRequest = ({ email: string } | { username: string }) & { password: string }

export interface UserOut {
  id: string
  name: string
  email: string
  created_at: string
  username?: string | null
  avatar_url?: string | null
  is_admin?: boolean
  email_verified?: boolean
  email_codes_enabled?: boolean
}

export interface AuthTokenResponse {
  access_token: string
  token_type: 'bearer'
  user: UserOut
}

// --- Projects, Onboarding & Overview ---

export interface OnboardingOut {
  idea_summary: string
  needs_idea_help: boolean
  team_info: string
  experience_level: string
}

export type OnboardingPayload = Partial<OnboardingOut>

export interface ProjectCreate {
  title: string
  description?: string
}

export interface ProjectUpdate {
  title?: string
  description?: string
}

export interface ProjectOut {
  id: string
  title: string
  description: string
  onboarding_completed: boolean
  onboarding: OnboardingOut
  backlog_version: number
  created_at: string
  updated_at: string
}

export type OverviewModuleStatus = 'not_started' | 'in_progress' | 'done'
export type ProjectStatus = 'not_started' | 'in_progress' | 'completed'

export interface OverviewModuleOut {
  key: string
  title: string
  status: OverviewModuleStatus
  needs_review: boolean
  review_trigger?: string | null
}

export interface OverviewPhaseOut {
  key: string
  title: string
  done: number
  total: number
  modules: OverviewModuleOut[]
}

export interface BacklogCycleTimeOut {
  median_hours: number | null
  sample_size: number
}

export interface ProjectOverviewOut {
  project_id: string
  title: string
  onboarding_completed: boolean
  recommended_step: string
  current_stage: string | null
  project_status: ProjectStatus
  phases: OverviewPhaseOut[]
  cycle_time?: BacklogCycleTimeOut
}

export type RecapActionKind = 'backlog' | 'retro_improvement'
export type RecapTargetTool = 'backlog' | 'team_reviews'

export interface RecapDecisionOut {
  module: string
  version: number
  author_user_id: string
  author_name: string | null
  source: string
  summary: string | null
  rationale: string | null
  cited_source_ids: string[]
  created_at: string
}

export interface RecapActionItemOut {
  kind: RecapActionKind
  id: string
  title: string
  target_tool: RecapTargetTool
  status: string
  priority: string | null
  due_date: string | null
  review_id: string | null
}

export interface RecapFirstStepOut {
  target_tool: RecapTargetTool
  item_kind: RecapActionKind
  item_id: string
  item_title: string
  label: string
}

export interface ProjectRecapOut {
  project_id: string
  has_personal_updates: boolean
  recent_team_decisions: RecapDecisionOut[]
  my_action_items: RecapActionItemOut[]
  first_step: RecapFirstStepOut | null
}

// --- Members (5–7 человек) ---

export type ProjectMemberRole = 'owner' | 'member'

export interface ProjectMemberAddRequest {
  email: string
}

export interface ProjectMemberOut {
  user_id: string
  name: string
  email: string
  role: ProjectMemberRole
  joined_at: string
}

// --- Workspace (320:3) & User Preferences ---

export type WorkspaceTabKind = 'overview' | 'tool' | 'theory' | 'trainer' | 'materials'

export interface WorkspaceTab {
  id: string
  kind: WorkspaceTabKind
  module_key?: string | null
  title?: string | null
}

export interface WorkspacePanel {
  id: string
  width_ratio: number
  active_tab_id: string | null
  tabs: WorkspaceTab[]
}

export interface TheoryPosition {
  section_id: string | null
  scroll_y: number
}

export interface MaterialDraftState {
  id: string | null
  title: string
  kind: MaterialKind
  status: MaterialStatus
  conducted_at: string
  plan_action_ref: string
  content: string
  updated_at?: string | null
}

export interface WorkspaceState {
  panels: WorkspacePanel[]
  active_panel_id: string | null
  maximized_panel_id: string | null
  sidebar_collapsed: boolean
  active_dialog_id: string | null
  trainer_style?: TrainerStyle
  trainer_draft?: string | null
  trainer_draft_mode?: TrainerMode | null
  material_draft?: { draft: MaterialDraftState; initial: MaterialDraftState | null } | null
  theory_positions: Record<string, TheoryPosition>
  trainer_seen_tools: string[]
}

export interface WorkspacePutRequest {
  expected_revision: number
  schema_version?: number
  state: WorkspaceState
}

export interface WorkspaceOut {
  project_id: string
  schema_version: number
  revision: number
  state: WorkspaceState
  updated_at: string | null
}

export interface UserPreferencesPutRequest {
  theory_seen_tools: string[]
}

export interface UserPreferencesOut {
  theory_seen_tools: string[]
  updated_at: string | null
}

// --- Artifacts (6 модулей PDLC) ---

export type ArtifactModule =
  | 'ikr'
  | 'research_plan'
  | 'research_analysis'
  | 'smarter'
  | 'canvas'
  | 'story_map'

export interface IkrFunnelItem {
  order: number
  text: string
}

export interface IkrData {
  level_1_self_service: string
  level_2_no_system: string
  level_3_no_need: string
  funnel_levels: IkrFunnelItem[]
}

export type HypothesisStatus = 'unverified' | 'confirmed' | 'refuted'

export interface HypothesisItem {
  statement: string
  verification_method: string
  success_criterion: string
  status?: HypothesisStatus | null
}

export type ActionPlanStatus = 'plan' | 'in_progress' | 'done'

export interface ActionPlanItem {
  action: string
  deadline: string
  owner: string
  method?: string | null
  status?: ActionPlanStatus | null
}

export interface ResearchPlanData {
  goals: string[]
  research_questions: string[]
  hypotheses: HypothesisItem[]
  target_audience: string | JsonObject
  action_plan: ActionPlanItem[]
  expected_results: string
  methods?: string[] | null
}

export interface ResearchFindingItem {
  id: string
  text: string
  cited_source_ids: string[]
}

export type HypothesisVerdict = 'confirmed' | 'refuted' | 'inconclusive' | 'unverified'

export interface HypothesisVerdictItem {
  hypothesis: string
  verdict: HypothesisVerdict
  evidence: string
}

export interface ResearchAnalysisData {
  summary: string
  findings: ResearchFindingItem[]
  hypothesis_verdicts: HypothesisVerdictItem[]
  next_actions: string[]
}

export interface SmarterData {
  specific: string
  measurable: string
  achievable: string
  relevant: string
  time_bound: string
  evaluate: string
  reevaluate: string
  final_statement?: string | null
}

export interface CanvasItem {
  id: string
  text: string
}

export type CanvasBlockKey =
  | 'problem'
  | 'solution'
  | 'key_metrics'
  | 'uvp'
  | 'unfair_advantage'
  | 'channels'
  | 'customer_segments'
  | 'cost_structure'
  | 'revenue_streams'

export type CanvasData = Record<CanvasBlockKey, CanvasItem[]>

export interface UsmTask {
  id: string
  title: string
  short_description: string
  description: string
  expected_result: string
}

export interface UsmGoal {
  id: string
  title: string
  tasks: UsmTask[]
}

export interface UsmRole {
  id: string
  name: string
  goals: UsmGoal[]
}

export interface StoryMapData {
  roles: UsmRole[]
}

export interface ArtifactDataMap {
  ikr: IkrData
  research_plan: ResearchPlanData
  research_analysis: ResearchAnalysisData
  smarter: SmarterData
  canvas: CanvasData
  story_map: StoryMapData
}

export interface ArtifactPutRequest<M extends ArtifactModule = ArtifactModule> {
  expected_version: number
  data: ArtifactDataMap[M]
}

export interface ArtifactOut<M extends ArtifactModule = ArtifactModule> {
  id: string | null
  module_type: M
  status: OverviewModuleStatus | (string & {})
  version: number
  data: ArtifactDataMap[M] | Record<string, never>
  needs_review?: boolean
}

export type ArtifactVersionSource = 'manual' | 'ai_draft' | 'restore' | (string & {})

export interface ArtifactVersionInfo {
  version: number
  author_user_id?: string | null
  author_name: string | null
  source: ArtifactVersionSource
  created_at: string
  rationale?: string | null
  summary?: string | null
  cited_source_ids?: string[]
}

export interface ArtifactVersionDetail extends ArtifactVersionInfo {
  data: JsonObject
}

// --- Materials ---

export type MaterialKind = 'note' | 'interview' | 'survey'
export type MaterialStatus = 'planned' | 'conducted'

export interface MaterialCreate {
  title: string
  kind?: MaterialKind
  status?: MaterialStatus
  content?: string
  conducted_at?: string | null
  plan_action_ref?: string | null
}

export interface MaterialUpdate {
  expected_updated_at?: string
  title?: string
  kind?: MaterialKind
  status?: MaterialStatus
  content?: string
  conducted_at?: string | null
  plan_action_ref?: string | null
}

export interface MaterialOut {
  id: string
  project_id: string
  code: string
  title: string
  kind: MaterialKind
  status: MaterialStatus
  conducted_at: string | null
  plan_action_ref: string | null
  created_by: string | null
  content: string
  created_at: string
  updated_at?: string
}

// --- Backlog (92:842) ---

export type BacklogItemType = 'story' | 'task' | 'bug' | 'improvement'
export type BacklogPriority = 'low' | 'medium' | 'high' | 'critical'
export type BacklogStatus = 'todo' | 'in_progress' | 'done'
export type BacklogExecutor = 'human' | 'agent'

export interface BacklogItemCreate {
  title: string
  item_type?: BacklogItemType
  priority?: BacklogPriority
  status?: BacklogStatus
  epic?: string
  assignee_user_id?: string | null
  executor?: BacklogExecutor
  executor_reason?: string
  estimate_hours?: number | null
  story_points?: number | null
  acceptance_criteria?: string[]
  result_url?: string | null
}

export interface BacklogItemUpdate {
  expected_version: number
  title?: string
  item_type?: BacklogItemType
  priority?: BacklogPriority
  status?: BacklogStatus
  epic?: string
  assignee_user_id?: string | null
  executor?: BacklogExecutor
  executor_reason?: string
  estimate_hours?: number | null
  story_points?: number | null
  acceptance_criteria?: string[]
  result_url?: string | null
}

export interface BacklogReorderRequest {
  item_id: string
  after_item_id?: string | null
  backlog_version: number
}

export interface BacklogItemOut {
  id: string
  project_id: string
  title: string
  item_type: BacklogItemType
  priority: BacklogPriority
  status: BacklogStatus
  epic: string
  assignee_user_id: string | null
  executor: BacklogExecutor
  executor_reason: string
  estimate_hours: number | null
  story_points: number | null
  acceptance_criteria: string[]
  result_url?: string | null
  started_at?: string | null
  completed_at?: string | null
  position: number
  version: number
  created_at: string
  updated_at: string
}

export interface BacklogListResponse {
  backlog_version: number
  items: BacklogItemOut[]
  cycle_time?: BacklogCycleTimeOut
}

export interface AgentBriefOut {
  item_id: string
  executor: BacklogExecutor
  title: string
  brief_markdown: string
  acceptance_criteria: string[]
  context_summary: string
  result_url?: string | null
}

export interface BacklogDraftItem {
  id?: string | null
  title: string
  item_type?: BacklogItemType
  priority?: BacklogPriority
  status?: BacklogStatus
  epic?: string
  assignee_user_id?: string | null
  executor?: BacklogExecutor
  executor_reason?: string
  estimate_hours?: number | null
  story_points?: number | null
  acceptance_criteria?: string[]
}

export interface BacklogDuplicateWarning {
  title: string
  existing_item_id: string
  message: string
}

export interface BacklogDraftPatch {
  operation: 'upsert_items'
  base_item_versions: Record<string, number>
  items: BacklogDraftItem[]
  duplicate_warnings: BacklogDuplicateWarning[]
}

// --- Sprints (92:1052) ---

export type SprintStatus = 'draft' | 'active' | 'completed'
export type CapacityUnit = 'hours' | 'sp'

export interface TeamMemberAvailability {
  user_id: string
  hours: number
}

export interface TeamAvailability {
  members: TeamMemberAvailability[]
  reserve_hours: number
  notes: string
}

export type TeamAvailabilityInput = Partial<TeamAvailability>

export interface ImplementationPlanItem {
  action: string
  executor: BacklogExecutor
  assignee_user_id?: string | null
  deadline?: string | null
}

export interface SprintCapacitySummary {
  capacity_unit: CapacityUnit
  capacity_limit: number
  raw_member_hours: number
  available_hours: number
  reserve_hours: number
  planned_total: number
  remaining_capacity: number
  over_capacity: boolean
  unestimated_item_ids: string[]
  unestimated_count: number
}

export interface SprintCreate {
  title: string
  goal?: string
  start_date?: string | null
  end_date?: string | null
  team_availability?: TeamAvailabilityInput
  capacity_unit?: CapacityUnit
  capacity_limit?: number | null
  implementation_plan?: ImplementationPlanItem[]
  definition_of_done?: string
  backlog_item_ids?: string[]
}

export interface SprintUpdate {
  expected_version: number
  title?: string
  goal?: string
  start_date?: string | null
  end_date?: string | null
  team_availability?: TeamAvailabilityInput
  capacity_unit?: CapacityUnit
  capacity_limit?: number | null
  implementation_plan?: ImplementationPlanItem[]
  definition_of_done?: string
}

export interface SprintItemsReplaceRequest {
  expected_version: number
  backlog_item_ids?: string[]
}

export interface SprintOut {
  id: string
  project_id: string
  number: number
  title: string
  status: SprintStatus
  goal: string
  start_date: string | null
  end_date: string | null
  team_availability: TeamAvailability
  capacity_unit: CapacityUnit
  capacity_limit: number
  implementation_plan: ImplementationPlanItem[]
  definition_of_done: string
  version: number
  capacity_summary: SprintCapacitySummary
  created_at: string
  updated_at: string
}

export interface SprintDetailOut extends SprintOut {
  items: BacklogItemOut[]
}

export interface SprintDraftPatch {
  sprint_title: string
  goal: string
  start_date: string | null
  end_date: string | null
  team_availability: TeamAvailability
  capacity_unit: CapacityUnit
  capacity_limit: number | null
  backlog_item_ids: string[]
  implementation_plan: ImplementationPlanItem[]
  definition_of_done: string
}

// --- Team Reviews (Daily / Demo / Retro) ---

export type TeamReviewKind = 'daily' | 'demo' | 'retro'
export type ImprovementStatus = 'open' | 'done'

export interface ReviewImprovementItem {
  action: string
  owner_user_id?: string | null
  due_date?: string | null
  status?: ImprovementStatus
  outcome_note?: string | null
  verified_in_review_id?: string | null
  verified_at?: string | null
}

export interface TeamReviewItemsData {
  completed: string[]
  planned: string[]
  blockers: string[]
  demonstrated: string[]
  feedback: string[]
  improvements: ReviewImprovementItem[]
}

export interface TeamReviewCreate {
  kind: TeamReviewKind
  sprint_id?: string | null
  review_date?: string | null
  summary?: string
  items?: Partial<TeamReviewItemsData>
}

export interface TeamReviewUpdate {
  expected_version: number
  kind?: TeamReviewKind
  sprint_id?: string | null
  review_date?: string
  summary?: string
  items?: TeamReviewItemsData
}

export interface TeamReviewOut {
  id: string
  project_id: string
  sprint_id: string | null
  kind: TeamReviewKind
  review_date: string
  author_user_id: string | null
  version: number
  summary: string
  items: TeamReviewItemsData
  created_at: string
  updated_at: string
}

export interface TeamReviewDraftPatch {
  kind: TeamReviewKind
  sprint_id: string | null
  review_date: string | null
  summary: string
  items: TeamReviewItemsData
}

// --- Dialogs & AI Drafts ---

export type TrainerMode =
  | 'general'
  | 'ikr'
  | 'research_plan'
  | 'research_analysis'
  | 'smarter'
  | 'canvas'
  | 'story_map'
  | 'backlog'
  | 'sprint'
  | 'team_review'

export type TrainerStyle = 'autonomous' | 'coach' | 'consultant'

export type DraftArtifactType = Exclude<TrainerMode, 'general'>
export type DialogModule = DraftArtifactType
export type DraftTargetKind = 'artifact' | 'backlog' | 'sprint' | 'team_review'
export type DraftScope = 'full' | 'field'
export type DraftStatus = 'pending' | 'applying' | 'applied' | 'dismissed'
export type RunStatus = 'running' | 'succeeded' | 'failed'

export interface EvidenceQuote {
  source_id: string
  quote: string
}

export interface AgentStepOut {
  type: string
  seq: number
  kind?: string | null
  label_ru?: string | null
  tool_name?: string | null
  status?: string | null
  source_codes?: string[] | null
  duration_ms?: number | null
  draft_id?: string | null
}

export interface DraftOut {
  applied_rationale?: string | null
  id: string
  status: DraftStatus | (string & {})
  artifact_type: DraftArtifactType
  target_kind: DraftTargetKind
  target_id: string | null
  scope: DraftScope
  target_field: string | null
  target_label: string | null
  summary: string
  patch: JsonObject
  base_revisions: Record<string, number | string | Record<string, number> | null>
  cited_source_ids: string[]
}

export interface DialogOut {
  id: string
  project_id: string
  module_type: DialogModule | null
  title: string
  last_activity_at: string
  created_at: string
  updated_at: string
}

export interface SendMessageRequest {
  client_message_id: string
  content: string
  mode: TrainerMode
  style?: TrainerStyle
  active_field?: string | null
  target_id?: string | null
  material_ids?: string[] | null
}

export interface FirstMessageRequest extends SendMessageRequest {
  dialog_id: string
  title?: string | null
  module_type?: DialogModule | null
}

export interface UserMessageOut {
  id: string
  client_message_id: string
  author_user_id: string | null
  author_name: string | null
  content: string
  mode: TrainerMode
  active_field: string | null
  target_id: string | null
  material_ids: string[]
  created_at: string
}

export interface AssistantMessageOut {
  id: string
  turn_id: string
  reply_to_id: string
  reply: string
  questions: string[]
  quick_replies: string[]
  cited_source_ids: string[]
  evidence_quotes: EvidenceQuote[]
  agent_steps: AgentStepOut[]
  draft: DraftOut | null
  created_at: string
}

export interface TurnOut {
  user_message: UserMessageOut
  assistant_message: AssistantMessageOut | null
  run_status: RunStatus | null
}

export interface SendMessageResponse {
  user_message: UserMessageOut
  assistant_message: AssistantMessageOut
}

export interface DialogDetailOut {
  id: string
  title: string
  module_type: DialogModule | null
  turns: TurnOut[]
}

export interface DraftApplyRequest {
  rationale?: string | null
}

export interface DraftApplyResponse {
  draft_status: 'applied'
  target: Record<string, string>
  artifact_version: number | null
  updated_data: JsonObject
  rationale: string | null
}

export interface DraftDismissResponse {
  draft_status: 'dismissed'
  id: string
}
