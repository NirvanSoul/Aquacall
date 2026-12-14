import { useEffect, useState } from 'react'
import { api, type AuditSnapshot } from '../lib/api'
import { ROLE_HEX, TYPE_HEX, fmtTime } from '../lib/format'
import { TypeIcon } from './TypeIcon'

/** Drawing size in SVG units (also the PNG size, ×2, for the e-mail). */
export const WAVE_W = 900

/** Peaks for the report drawing: about one per 1-2 px; the server offers fixed resolutions. */
export async function loadReportPeaks(s: AuditSnapshot): Promise<number[][]> {
  const want = WAVE_W / Math.max(1, s.recordingRef.durationMs / 1000)
  const pps = [1, 2, 4, 5, 10, 20, 25, 50].reduce((best, p) => (p <= Math.max(1, want) ? p : best), 1)
  try {
    return (await api.peaks(s.recordingRef.recordingId, pps)).channels
  } catch {
    return []
  }
}

/** The call's waveform (peaks from the server) with every observation drawn
 *  as a band in its type colour, so each comment can be located exactly. */
export function ReportWave({ snapshot }: { snapshot: AuditSnapshot }) {
  const [peaks, setPeaks] = useState<number[][] | null>(null)
  useEffect(() => {
    void loadReportPeaks(snapshot).then(setPeaks)
  }, [snapshot])
  return <WaveSvg snapshot={snapshot} peaks={peaks} />
}

/** `standalone`: self-contained SVG (namespace, size, font) to turn into a PNG. */
export function WaveSvg({ snapshot: s, peaks, standalone }: { snapshot: AuditSnapshot; peaks: number[][] | null; standalone?: boolean }) {
  const durationMs = s.recordingRef.durationMs
  const W = WAVE_W
  const LABEL = 22
  const lanes = peaks && peaks.length > 0 ? peaks : [[]]
  const laneH = lanes.length > 1 ? 52 : 80
  const H = LABEL + lanes.length * laneH + 18
  const x = (ms: number) => (ms / Math.max(1, durationMs)) * W
  const roleColor = (ch: number) => {
    const sp = s.roleAssignments.find((r) => r.physicalChannel === ch && r.confirmedRole)
    return sp ? ROLE_HEX[sp.confirmedRole!] : '#8A99AD'
  }
  const steps = [10, 15, 30, 60, 120, 300, 600].map((t) => t * 1000)
  const step = steps.find((t) => durationMs / t <= 10) ?? 600_000
  const ticks: number[] = []
  for (let t = 0; t <= durationMs; t += step) ticks.push(t)

  const own = standalone
    ? { xmlns: 'http://www.w3.org/2000/svg', width: W, height: H, fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif" }
    : { className: 'r-wave', role: 'img', 'aria-label': 'Gráfica de la llamada con las observaciones' }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} {...own}>
      {standalone && <rect width={W} height={H} fill="#fff" />}
      {s.annotations.map((a) => {
        const x0 = x(a.startMs)
        const w = Math.max(3, x(a.endMs) - x0)
        return (
          <g key={a.annotationId}>
            <rect x={x0} y={LABEL} width={w} height={lanes.length * laneH} fill={TYPE_HEX[a.type]} opacity={0.18} />
            <rect x={x0} y={LABEL} width={1.5} height={lanes.length * laneH} fill={TYPE_HEX[a.type]} />
            <rect x={Math.min(x0, W - 20)} y={2} width={20} height={18} rx={5} fill={TYPE_HEX[a.type]} />
            <TypeIcon type={a.type} color="#fff" x={Math.min(x0, W - 20) + 3} y={4} width={14} height={14} />
          </g>
        )
      })}
      {lanes.map((ch, i) => {
        const mid = LABEL + i * laneH + laneH / 2
        const n = ch.length
        if (n === 0) return <line key={i} x1={0} x2={W} y1={mid} y2={mid} stroke="#d9e1e9" />
        const amp = (v: number) => Math.min(1, Math.abs(v)) * (laneH / 2 - 3)
        let d = `M0 ${mid}`
        ch.forEach((v, k) => (d += ` L${((k / (n - 1)) * W).toFixed(1)} ${(mid - amp(v)).toFixed(1)}`))
        for (let k = n - 1; k >= 0; k--) d += ` L${((k / (n - 1)) * W).toFixed(1)} ${(mid + amp(ch[k])).toFixed(1)}`
        return <path key={i} d={d + ' Z'} fill={lanes.length > 1 ? roleColor(i) : '#003181'} />
      })}
      {ticks.map((t) => (
        <text key={t} x={Math.min(W - 2, x(t))} y={H - 4} fontSize={10} textAnchor={t === 0 ? 'start' : x(t) > W - 20 ? 'end' : 'middle'} fill="#526277">
          {fmtTime(t)}
        </text>
      ))}
    </svg>
  )
}
