import type { AnalysisStatus, Answer, AnnotationType, AudioMode, AuditStatus, Confidence, Role } from './api'

export function fmtTime(ms: number, withMs = false): string {
  const neg = ms < 0
  ms = Math.max(0, Math.round(Math.abs(ms)))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  const rest = ms % 1000
  const base = (h > 0 ? `${h}:${String(m).padStart(2, '0')}` : String(m).padStart(2, '0')) + ':' + String(s).padStart(2, '0')
  return (neg ? '-' : '') + base + (withMs ? `.${String(rest).padStart(3, '0')}` : '')
}

/** Parse "mm:ss", "mm:ss.mmm" or "h:mm:ss(.mmm)" into ms; null if invalid. */
export function parseTime(text: string): number | null {
  const m = text.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/)
  if (!m) return null
  const [, h, mm, ss, frac] = m
  if (Number(ss) > 59 || (h && Number(mm) > 59)) return null
  const ms = frac ? Number(frac.padEnd(3, '0')) : 0
  return ((Number(h ?? 0) * 60 + Number(mm)) * 60 + Number(ss)) * 1000 + ms
}

export function fmtRange(s: number, e: number): string {
  return s === e ? fmtTime(s) : `${fmtTime(s)}–${fmtTime(e)}`
}

export function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' })
}

export function pct(part: number, total: number): string {
  if (!total) return 'N/D'
  return `${Math.round((100 * part) / total)} %`
}

export const ROLE_ES: Record<Role, string> = { agent: 'Gestor', customer: 'Cliente', other: 'Otro', unknown: 'Por identificar' }
export const CONF_ES: Record<Confidence, string> = { high: 'alta', medium: 'media', low: 'baja' }
export const MODE_ES: Record<AudioMode, string> = {
  mono: 'Mono (una mezcla)',
  dual_channel_candidate: 'Estéreo: un lado de la conversación por canal',
  dual_mono_or_mixed: 'Estéreo duplicado (dual-mono): tratado como mezcla',
  ambiguous: 'Canales ambiguos: tratado como mezcla',
}
export const ANALYSIS_ES: Record<AnalysisStatus, string> = {
  pending: 'Pendiente',
  processing: 'Analizando…',
  needs_review: 'Roles por confirmar',
  confirmed: 'Roles verificados',
  failed: 'Análisis fallido',
  analysis_unavailable: 'Modo manual',
}
export const TYPE_ES: Record<AnnotationType, string> = { positive: 'Acierto', error: 'Error', improvement: 'Mejora', neutral: 'Observación' }
export const TYPE_ICON: Record<AnnotationType, string> = { positive: '✓', error: '!', improvement: '△', neutral: '•' }
export const ANSWER_ES: Record<Answer, string> = { pass: 'Cumple', partial: 'Parcial', fail: 'No cumple', na: 'N/A', unanswered: 'Sin responder' }
export const STATUS_ES: Record<AuditStatus, string> = { draft: 'Borrador', published: 'Publicada', revision_draft: 'En corrección' }

export const ROLE_COLOR: Record<Role, string> = {
  agent: 'var(--agent)',
  customer: 'var(--customer)',
  other: 'var(--unknown)',
  unknown: 'var(--unknown)',
}
export const ROLE_HEX: Record<Role, string> = { agent: '#003181', customer: '#00AEEF', other: '#697586', unknown: '#697586' }
// Palette agreed with the supervisor: pure red / amber / green; «Observación» stays grey.
export const TYPE_HEX: Record<AnnotationType, string> = { positive: '#00AA00', error: '#FF0000', improvement: '#FFB400', neutral: '#697586' }
/** Text/icon colour on a TYPE_HEX background (amber is too light for white). */
export const TYPE_INK: Record<AnnotationType, string> = { positive: '#fff', error: '#fff', improvement: '#172536', neutral: '#fff' }
