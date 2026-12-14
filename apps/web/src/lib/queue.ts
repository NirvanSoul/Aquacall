// Work queue in the audit header: progress, «Anterior» and «Siguiente».
// If the open audit belongs to the last uploaded batch, the queue is that
// batch, in upload order (shared ones included, so progress = shared/total).
// Otherwise it is the supervisor's audits never shared yet (ADR-011), in
// creation order. Derived from the server, so it survives reloads; audio files
// stay only in memory (after a reload each file is re-selected and verified by hash).

import { api, type AuditSummary } from './api'

const num = (id: string) => Number(id.replace(/\D/g, '')) || 0
const BATCH_KEY = 'callreview.batch'

/** Remembers the audits created by the last upload, in upload order. */
export function rememberBatch(ids: string[]) {
  localStorage.setItem(BATCH_KEY, JSON.stringify(ids))
}

export function forgetBatch() {
  localStorage.removeItem(BATCH_KEY)
}

function batchIds(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(BATCH_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

export interface QueueInfo {
  /** Audits in this queue, in order; empty if the open audit is not in it. */
  items: AuditSummary[]
  position: number | null // 1-based position of the current audit
  done: number // items already shared
  prev: AuditSummary | null
  next: AuditSummary | null
}

export async function queueInfo(currentId?: string): Promise<QueueInfo> {
  const all = await api.audits()
  const byId = new Map(all.map((a) => [a.id, a]))
  const batch = batchIds()
    .map((id) => byId.get(id))
    .filter((a): a is AuditSummary => !!a)
  if (currentId && batch.some((a) => a.id === currentId)) {
    const idx = batch.findIndex((a) => a.id === currentId)
    return {
      items: batch,
      position: idx + 1,
      done: batch.filter((a) => a.latestVersion).length,
      prev: batch[idx - 1] ?? null,
      // Next in order; at the end, the first one still to share.
      next: batch[idx + 1] ?? batch.find((a) => !a.latestVersion && a.id !== currentId) ?? null,
    }
  }
  const pending = all.filter((a) => !a.latestVersion).sort((a, b) => num(a.id) - num(b.id))
  const idx = currentId ? pending.findIndex((a) => a.id === currentId) : -1
  const others = pending.filter((a) => a.id !== currentId)
  // Next = first pending after the current one, wrapping to the start.
  const next = others.find((a) => !currentId || num(a.id) > num(currentId)) ?? others[0] ?? null
  if (idx < 0) return { items: [], position: null, done: 0, prev: null, next }
  return { items: pending, position: idx + 1, done: 0, prev: pending[idx - 1] ?? null, next }
}
