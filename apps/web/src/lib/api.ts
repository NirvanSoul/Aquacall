// Typed client for the local AquaCall API (/api/v1). Types mirror the Rust
// domain contracts (serde camelCase).

export type Role = 'agent' | 'customer' | 'other' | 'unknown'
export type AudioMode = 'mono' | 'dual_channel_candidate' | 'dual_mono_or_mixed' | 'ambiguous'
export type Confidence = 'high' | 'medium' | 'low'
export type AnalysisStatus = 'pending' | 'processing' | 'needs_review' | 'confirmed' | 'failed' | 'analysis_unavailable'

export interface TimeRange { startMs: number; endMs: number }
export interface Evidence { kind: 'source_profile' | 'greeting' | 'manual' | 'context'; range?: TimeRange; reason: string }
export interface Speaker {
  id: string
  label: string
  physicalChannel?: 0 | 1
  proposedRole: Role
  confirmedRole?: Role
  confidence: Confidence
  evidence: Evidence[]
}
export interface Turn { startMs: number; endMs: number; speakerId: string; source: 'vad' | 'diarization' | 'manual'; roleOverride?: Role }
export interface Analysis {
  schemaVersion: number
  id: string
  recordingId: string
  recordingFingerprint: string
  durationMs: number
  originalSampleRateHz: number
  channelCount: number
  mode: AudioMode
  status: AnalysisStatus
  speakers: Speaker[]
  turns: Turn[]
  modelVersions: Record<string, string>
  configVersion: string
  rolesRevision: number
  notes: string[]
}
export interface ChannelDiagnostics {
  activeFraction: number
  medianCorrelation?: number | null
  dominanceFraction?: number | null
  channelActivity: number[]
  clippingFraction: number
  reasons: string[]
}
export interface Recording {
  id: string
  label: string
  fingerprint: string
  fileSizeBytes: number
  container: string
  durationMs: number
  originalSampleRateHz: number
  channelCount: number
  layout: AudioMode
  diagnostics: ChannelDiagnostics
  decodeErrors: number
  analysisId: string
  createdAt: string
}

export type AnnotationType = 'positive' | 'error' | 'improvement' | 'neutral'
export interface Annotation {
  annotationId: string
  kind: 'range' | 'point'
  startMs: number
  endMs: number
  role?: Role
  type: AnnotationType
  criterionId?: string
  comment: string
  recommendation?: string
  createdBy: string
  createdAt: string
  updatedAt?: string
}
export type Answer = 'pass' | 'partial' | 'fail' | 'na' | 'unanswered'
export interface CriterionResult { answer: Answer; naReason?: string; evidence: string[]; note?: string }
export interface Criterion {
  id: string
  section: string
  text: string
  weight: number
  allowPartial: boolean
  mandatory: boolean
  requiresEvidence: boolean
  naRequiresReason: boolean
}
export interface Template { id: string; version: number; name: string; isDemo: boolean; scoringRule: string; criteria: Criterion[] }
export interface CriterionInput { id?: string; section: string; text: string; weight: number; allowPartial: boolean }
export interface FormInput { name: string; criteria: CriterionInput[] }
export interface AuditDraft {
  annotations: Annotation[]
  results: Record<string, CriterionResult>
  summary: string
  roleException?: string
  revisionReason?: string
}
export type AuditStatus = 'draft' | 'published' | 'revision_draft'
export interface Audit {
  id: string
  recordingId: string
  analysisId: string
  agentName: string
  supervisorName: string
  template: Template
  status: AuditStatus
  draftRevision: number
  draft?: AuditDraft
  latestVersion?: number | null
  /** Draft revision the latest shared version was made from (ADR-011). */
  publishedFromRevision?: number | null
  createdAt: string
  updatedAt: string
}
export interface ScoreResult { numeratorMilli: number; denominatorMilli: number; score: number | null; answered: number; total: number; rule: string }
export interface PublishIssue { code: string; message: string }
export interface Ack { actor: string; at: string }
export interface VersionInfo { version: number; createdAt: string; createdBy: string; snapshotSha256: string; acknowledgements: Ack[] }
export interface AuditView { audit: Audit; recordingLabel: string; versions: VersionInfo[]; publishIssues?: PublishIssue[]; score?: ScoreResult }
export interface AuditSummary {
  id: string
  recordingId: string
  recordingLabel: string
  agentName: string
  supervisorName: string
  status: AuditStatus
  latestVersion?: number | null
  updatedAt: string
}
export interface TalkMetrics { durationMs: number; agentMs: number; customerMs: number; overlapMs: number; noAttributedSpeechMs: number; customerWaitMs?: number; customerWaitCount?: number; basis: string }
export interface AuditSnapshot {
  schemaVersion: number
  auditId: string
  version: number
  publishedAt: string
  publishedBy: string
  isDemo: boolean
  agentName: string
  supervisorName: string
  recordingRef: { recordingId: string; label: string; durationMs: number; fingerprint: string; channelCount: number; originalSampleRateHz: number; recordedAt?: string }
  analysisRef: { analysisId: string; rolesRevision: number; mode: AudioMode; status: AnalysisStatus; configVersion: string; modelVersions: Record<string, string> }
  roleAssignments: Speaker[]
  roleException?: string
  talkMetrics: TalkMetrics
  templateSnapshot: Template
  criteriaResults: Record<string, CriterionResult>
  score: ScoreResult
  annotations: Annotation[]
  summary: string
  revisionReason?: string
  supersedes?: number
}
export interface VersionView { snapshot: AuditSnapshot; snapshotSha256: string; acknowledgements: Ack[] }

export type Actor = { kind: 'supervisor' | 'agent'; name: string }

export const hostedDemo = import.meta.env.MODE === 'hosted-demo'

let currentActor: Actor = { kind: 'supervisor', name: 'Supervisor demo' }
export function setApiActor(a: Actor) {
  currentActor = a
}

export class ApiError extends Error {
  status: number
  code: string
  details?: unknown
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { 'X-Demo-Actor': `${currentActor.kind}:${currentActor.name}` }
  let payload: BodyInit | undefined
  if (body instanceof FormData) payload = body
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, { method, headers, body: payload, signal })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    if (hostedDemo) throw new ApiError(0, 'network', 'No se puede conectar con el servidor de pruebas. Vuelve a intentarlo.')
    throw new ApiError(0, 'network', 'No se puede conectar con AquaCall. Ábrelo desde la aplicación AquaCall (o ejecuta ./scripts/demo.sh) y vuelve a intentarlo.')
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : undefined
  } catch {
    if (hostedDemo) throw new ApiError(res.status, 'server_error', 'No se pudo acceder al servidor de pruebas. Vuelve a intentarlo.')
    // An HTML page instead of JSON: a server older than this web page.
    throw new ApiError(res.status, 'stale_server', 'El servidor local está desactualizado respecto a la web. Para y vuelve a arrancar ./scripts/demo.sh.')
  }
  if (!res.ok) throw new ApiError(res.status, data?.code ?? 'error', data?.message ?? `Error ${res.status}`, data?.details)
  return data as T
}

export const api = {
  health: () => request<{ status: string; diarizationWorkerInstalled: boolean; diarizationModelDownloaded: boolean }>('GET', '/health'),
  uploadRecording: (file: File, label: string, numSpeakers?: number) => {
    const fd = new FormData()
    fd.append('label', label)
    // When the call was recorded, as far as the browser knows (file date).
    if (file.lastModified) fd.append('recordedAt', new Date(file.lastModified).toISOString())
    if (numSpeakers) fd.append('numSpeakers', String(numSpeakers))
    fd.append('file', file)
    return request<{ recording: Recording; analysis: Analysis; reused: boolean }>('POST', '/recordings', fd)
  },
  reanalyze: (id: string, file: File, numSpeakers?: number) => {
    const fd = new FormData()
    if (numSpeakers) fd.append('numSpeakers', String(numSpeakers))
    fd.append('file', file)
    return request<Analysis>('POST', `/recordings/${id}/reanalyze`, fd)
  },
  recording: (id: string) => request<{ recording: Recording; analysis: Analysis }>('GET', `/recordings/${id}`),
  peaks: (id: string, pps = 50) => request<{ pps: number; channels: number[][] }>('GET', `/recordings/${id}/peaks?pps=${pps}`),
  analysis: (id: string) => request<Analysis>('GET', `/analyses/${id}`),
  cancelAnalysis: (id: string) => request<Analysis>('POST', `/analyses/${id}/cancel`),
  putRoles: (id: string, expectedRevision: number, speakers: Speaker[], turns: Turn[]) =>
    request<Analysis>('PUT', `/analyses/${id}/roles`, { expectedRevision, speakers, turns }),
  audits: () => request<AuditSummary[]>('GET', '/audits'),
  createAudit: (recordingId: string, agentName: string, templateId?: string) => request<AuditView>('POST', '/audits', { recordingId, agentName, templateId }),
  deleteAudit: (auditId: string) => request<void>('DELETE', `/audits/${auditId}`),
  setAgent: (auditId: string, agentName: string) => request<AuditView>('PUT', `/audits/${auditId}/agent`, { agentName }),
  templates: () => request<Template[]>('GET', '/templates'),
  template: (id: string) => request<Template>('GET', `/templates/${id}`),
  createTemplate: (form: FormInput) => request<Template>('POST', '/templates', form),
  updateTemplate: (id: string, baseVersion: number, form: FormInput) => request<Template>('PUT', `/templates/${id}`, { ...form, baseVersion }),
  audit: (id: string) => request<AuditView>('GET', `/audits/${id}`),
  patchAudit: (id: string, expectedRevision: number, draft: AuditDraft) =>
    request<AuditView>('PATCH', `/audits/${id}`, { expectedRevision, draft }),
  publish: (id: string, expectedRevision: number) => request<AuditView>('POST', `/audits/${id}/publish`, { expectedRevision }),
  openRevision: (id: string, reason: string) => request<AuditView>('POST', `/audits/${id}/revisions`, { reason }),
  version: (id: string, v: number) => request<VersionView>('GET', `/audits/${id}/versions/${v}`),
  acknowledge: (id: string, v: number) => request<AuditView>('POST', `/audits/${id}/versions/${v}/acknowledge`),
  deleteLocalData: () => request<void>('DELETE', '/local-data'),
}

/** SHA-256 of a local file, hex. Used to verify that the file the user picks
 *  is the same recording that was audited (fingerprint). */
export async function sha256File(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
