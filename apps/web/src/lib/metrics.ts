import type { Analysis, Role, TimeRange } from './api'

// Same definitions as the Rust domain (talk_metrics), for live display while
// roles are being edited. The published snapshot uses the server values.

export function union(ranges: TimeRange[]): TimeRange[] {
  const r = ranges.filter((x) => x.endMs > x.startMs).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
  const out: TimeRange[] = []
  for (const x of r) {
    const last = out[out.length - 1]
    if (last && x.startMs <= last.endMs) last.endMs = Math.max(last.endMs, x.endMs)
    else out.push({ ...x })
  }
  return out
}
export const total = (r: TimeRange[]) => r.reduce((s, x) => s + x.endMs - x.startMs, 0)
export function intersect(a: TimeRange[], b: TimeRange[]): TimeRange[] {
  const out: TimeRange[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const s = Math.max(a[i].startMs, b[j].startMs)
    const e = Math.min(a[i].endMs, b[j].endMs)
    if (s < e) out.push({ startMs: s, endMs: e })
    if (a[i].endMs < b[j].endMs) i++
    else j++
  }
  return out
}

export function rangesForRole(a: Analysis, role: Role): TimeRange[] {
  return union(
    a.turns
      .filter((t) => (t.roleOverride ?? a.speakers.find((s) => s.id === t.speakerId)?.confirmedRole ?? 'unknown') === role)
      .map((t) => ({ startMs: t.startMs, endMs: t.endMs })),
  )
}

/** Grace period: the first seconds of each silence are normal pauses, not waiting. */
export const WAIT_GRACE_MS = 3000

/** Same rule as the Rust domain (customer_wait). Silence = NOBODY speaks (the
 *  agent is obviously quiet while the customer talks). From the end of the
 *  agent's first speech to the start of their last one, every silence longer
 *  than 3 s counts as waiting from its 3rd second until someone speaks again.
 *  `agent` and `customer` must be merged and sorted. */
export function waitStretches(agent: TimeRange[], customer: TimeRange[]): TimeRange[] {
  if (agent.length === 0) return []
  const from = agent[0].endMs
  const to = agent[agent.length - 1].startMs
  if (to <= from) return []
  const silence = gaps(union([...agent, ...customer]), from, to, WAIT_GRACE_MS + 1)
  return silence.map((g) => ({ startMs: g.startMs + WAIT_GRACE_MS, endMs: g.endMs }))
}

export function talkMetrics(a: Analysis) {
  const ag = rangesForRole(a, 'agent')
  const cu = rangesForRole(a, 'customer')
  const all = union([...ag, ...cu])
  const wait = waitStretches(ag, cu)
  return {
    customerWaitMs: total(wait),
    customerWait: wait,
    durationMs: a.durationMs,
    agentMs: total(ag),
    customerMs: total(cu),
    overlapMs: total(intersect(ag, cu)),
    noAttributedSpeechMs: a.durationMs - total(all),
  }
}

export function rolesResolved(a: Analysis) {
  return a.speakers.filter((s) => a.turns.some((t) => t.speakerId === s.id)).every((s) => !!s.confirmedRole)
}

/** Gaps of at least `minMs` inside [fromMs, toMs) not covered by `speech` (assumed merged/sorted). */
export function gaps(speech: TimeRange[], fromMs: number, toMs: number, minMs: number): TimeRange[] {
  const out: TimeRange[] = []
  let cursor = fromMs
  for (const s of speech) {
    if (s.endMs <= fromMs) continue
    if (s.startMs >= toMs) break
    if (s.startMs - cursor >= minMs) out.push({ startMs: cursor, endMs: s.startMs })
    cursor = Math.max(cursor, s.endMs)
  }
  if (toMs - cursor >= minMs) out.push({ startMs: cursor, endMs: toMs })
  return out
}

/** Stretches where nobody speaks (any turn, any role): what «Sin silencios» jumps over. */
export function silences(a: Analysis, minMs = 1000): TimeRange[] {
  const speech = union(a.turns.map((t) => ({ startMs: t.startMs, endMs: t.endMs })))
  return gaps(speech, 0, a.durationMs, minMs)
}

/** Customer waiting time (see `waitStretches`): silences in which nobody speaks,
 * beyond their first 3 s, within the call. Depends on turn detection. */
export function customerWait(a: Analysis) {
  const pauses = waitStretches(rangesForRole(a, 'agent'), rangesForRole(a, 'customer'))
  return { totalMs: total(pauses), pauses, longestMs: pauses.reduce((m, p) => Math.max(m, p.endMs - p.startMs), 0) }
}
