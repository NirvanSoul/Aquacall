// «Compartir» (ADR-011): the shared version of the report is copied to the
// clipboard as formatted HTML (the waveform as an inline PNG, since mail
// clients drop SVG) plus plain text. The supervisor pastes it wherever they
// want (e-mail, chat). Nothing is sent by the app; the content comes only from
// the shared, immutable snapshot.

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { WaveSvg, loadReportPeaks } from '../components/ReportWave'
import { TypeIcon } from '../components/TypeIcon'
import { scoreText } from '../components/CriteriaPanel'
import { api, type AnnotationType, type AuditSnapshot, type VersionView } from './api'
import { ANSWER_ES, TYPE_ES, TYPE_HEX, TYPE_INK, fmtRange } from './format'

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function callDate(s: AuditSnapshot) {
  const at = s.recordingRef.recordedAt
  return at
    ? new Date(at).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : s.recordingRef.label
}

/** The report waveform as a PNG data URL (2× for sharpness), or null if it cannot be drawn. */
export async function wavePng(s: AuditSnapshot, peaks: number[][]): Promise<{ src: string; width: number; height: number } | null> {
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    flushSync(() => root.render(createElement(WaveSvg, { snapshot: s, peaks, standalone: true })))
    const svg = host.querySelector('svg')
    if (!svg) return null
    const width = Number(svg.getAttribute('width'))
    const height = Number(svg.getAttribute('height'))
    const img = new Image()
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(host.innerHTML)
    await img.decode()
    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = width * scale
    canvas.height = height * scale
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.scale(scale, scale)
    ctx.drawImage(img, 0, 0, width, height)
    return { src: canvas.toDataURL('image/png'), width, height }
  } catch {
    return null
  } finally {
    root.unmount()
  }
}

/** Draws an SVG element's markup onto a canvas at 2× and returns a PNG data URL. */
async function svgToPng(markup: string, width: number, height: number): Promise<string | null> {
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup)
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width * 2
  canvas.height = height * 2
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.scale(2, 2)
  ctx.drawImage(img, 0, 0, width, height)
  return canvas.toDataURL('image/png')
}

const ICON_PX = 14
type IconPngs = Partial<Record<AnnotationType, string>>

/** One small PNG per observation type used in the report (mail clients drop SVG). */
export async function typeIconPngs(types: AnnotationType[]): Promise<IconPngs> {
  const out: IconPngs = {}
  for (const t of new Set(types)) {
    const host = document.createElement('div')
    const root = createRoot(host)
    try {
      flushSync(() => root.render(createElement(TypeIcon, { type: t, color: TYPE_INK[t], size: ICON_PX })))
      const svg = host.querySelector('svg')
      if (!svg) continue
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      const png = await svgToPng(svg.outerHTML, ICON_PX, ICON_PX)
      if (png) out[t] = png
    } catch {
      // Without the icon the chip still carries the type's name and colour.
    } finally {
      root.unmount()
    }
  }
  return out
}

// ---- HTML (inline styles only: mail clients ignore <style>) ---------------

const FONT = "font-family:'Segoe UI',Calibri,Arial,sans-serif;color:#172536"
const TH = 'text-align:left;padding:6px 8px;border-bottom:2px solid #d9e1e9;font-size:12px;color:#526277'
const TD = 'padding:6px 8px;border-bottom:1px solid #d9e1e9;font-size:13px;vertical-align:top'
const H2 = 'font-size:15px;margin:20px 0 8px;color:#003181'

export function reportHtml(v: VersionView, wave: { src: string; width: number; height: number } | null, icons: IconPngs = {}): string {
  const s = v.snapshot
  const W = 640
  const criteria = s.templateSnapshot.criteria
    .map((c) => {
      const r = s.criteriaResults[c.id] ?? { answer: 'unanswered' as const, evidence: [] }
      const na = r.answer === 'na' && r.naReason ? `<div style="font-size:12px;color:#526277">${esc(r.naReason)}</div>` : ''
      return `<tr><td style="${TD}"><b>${esc(c.section)}</b><div style="font-size:12px">${esc(c.text)}</div></td><td style="${TD};text-align:center">${c.weight}</td><td style="${TD}">${esc(ANSWER_ES[r.answer])}${na}</td></tr>`
    })
    .join('')
  const obs = s.annotations.length
    ? s.annotations
        .map(
          (a) =>
            `<tr><td style="${TD};white-space:nowrap">${esc(fmtRange(a.startMs, a.endMs))}</td><td style="${TD};white-space:nowrap"><span style="display:inline-block;background:${TYPE_HEX[a.type]};color:${TYPE_INK[a.type]};border-radius:4px;padding:2px 7px 2px 5px;font-size:12px;font-weight:600;line-height:${ICON_PX}px">${icons[a.type] ? `<img src="${icons[a.type]}" width="${ICON_PX}" height="${ICON_PX}" alt="" style="display:inline-block;width:${ICON_PX}px;height:${ICON_PX}px;border:0;vertical-align:-3px;margin-right:4px">` : ''}${esc(TYPE_ES[a.type])}</span></td><td style="${TD}">${esc(a.comment)}</td></tr>`,
        )
        .join('')
    : `<tr><td style="${TD}" colspan="3">Sin observaciones.</td></tr>`
  const img = wave
    ? `<img src="${wave.src}" width="${W}" height="${Math.round((wave.height / wave.width) * W)}" alt="Gráfica de la llamada con las observaciones" style="display:block;width:${W}px;max-width:100%;height:auto;margin:0 0 8px;border:1px solid #d9e1e9;border-radius:6px">`
    : ''
  const summary = s.summary.trim()
  const summaryHtml = summary ? `<p style="margin:0 0 16px;font-size:14px">${esc(summary).replace(/\r\n|\r|\n/g, '<br>')}</p>` : ''
  // Final score near the top, to the right of the supervisor and call (light blue box).
  const answered = s.score ? `${s.score.answered} de ${s.score.total} criterios evaluados` : ''
  const scoreHtml = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate;margin-left:auto"><tr><td style="background:#e6f2fc;border:1px solid #b9d9f3;border-radius:8px;padding:8px 16px;text-align:center">
<div style="font-size:11px;letter-spacing:0.5px;color:#526277">NOTA FINAL DE LA LLAMADA</div>
<div style="font-size:22px;line-height:28px;font-weight:700;color:#003181">${esc(scoreText(s.score))}</div>
${answered ? `<div style="font-size:11px;color:#526277">${esc(answered)}</div>` : ''}
</td></tr></table>`
  const demo = s.isDemo ? `<p style="margin:8px 0 0;font-size:12px;color:#986000">DEMO local · No es una evaluación oficial.</p>` : ''
  return `<div style="${FONT};max-width:${W}px">
<p style="margin:0 0 12px;font-size:15px">Hola, ${esc(s.agentName)}:</p>
${summaryHtml}
<table role="presentation" width="${W}" cellpadding="0" cellspacing="0" style="width:${W}px;max-width:100%;margin:4px 0 8px;border-collapse:collapse"><tr>
<td style="vertical-align:middle"><table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px">
<tr><td style="padding:2px 16px 2px 0;color:#526277">Supervisor</td><td>${esc(s.supervisorName)}</td></tr>
<tr><td style="padding:2px 16px 2px 0;color:#526277">Llamada</td><td>${esc(callDate(s))}</td></tr>
</table></td>
<td style="vertical-align:middle;text-align:right">${scoreHtml}</td>
</tr></table>
<h2 style="${H2}">Evaluación por criterios</h2>
<table width="${W}" cellpadding="0" cellspacing="0" style="width:${W}px;max-width:100%;border-collapse:collapse"><tr><th style="${TH}">Criterio</th><th style="${TH};text-align:center">Peso</th><th style="${TH}">Resultado</th></tr>${criteria}</table>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="padding:32px 0 8px"><h2 style="${H2};margin:0">Observaciones</h2></td></tr></table>
${img}
<table width="${W}" cellpadding="0" cellspacing="0" style="width:${W}px;max-width:100%;border-collapse:collapse"><tr><th style="${TH}">Tramo</th><th style="${TH}">Tipo</th><th style="${TH}">Comentario</th></tr>${obs}</table>
${demo}
<p style="margin:20px 0 0;font-size:11px;color:#526277">Confidencial · uso interno. Auditoría ${esc(s.auditId)}, versión ${s.version}. SHA-256 de la versión compartida: ${esc(v.snapshotSha256)}.</p>
</div>`
}

export function reportText(v: VersionView): string {
  const s = v.snapshot
  const summary = s.summary.trim()
  const lines = [
    `Hola, ${s.agentName}:`,
    '',
    ...(summary ? [summary, ''] : []),
    `NOTA FINAL DE LA LLAMADA: ${scoreText(s.score)}`,
    '',
    `Supervisor: ${s.supervisorName}`,
    `Llamada: ${callDate(s)}`,
    '',
    'Evaluación por criterios',
    ...s.templateSnapshot.criteria.map((c) => `- ${c.section}: ${c.text} (peso ${c.weight}): ${ANSWER_ES[(s.criteriaResults[c.id] ?? { answer: 'unanswered' }).answer]}`),
    '',
    'Observaciones',
    ...(s.annotations.length ? s.annotations.map((a) => `- ${fmtRange(a.startMs, a.endMs)} · ${TYPE_ES[a.type]}: ${a.comment}`) : ['Sin observaciones.']),
    '',
    ...(s.isDemo ? ['DEMO local · No es una evaluación oficial.'] : []),
    `Confidencial · uso interno. Auditoría ${s.auditId}, versión ${s.version}.`,
  ]
  return lines.join('\n')
}

// ---- copy ------------------------------------------------------------------

/** Copies the report (HTML with the waveform PNG, plus plain text). */
export async function copyReport(v: VersionView): Promise<void> {
  const wave = await wavePng(v.snapshot, await loadReportPeaks(v.snapshot))
  const icons = await typeIconPngs(v.snapshot.annotations.map((a) => a.type))
  const html = reportHtml(v, wave, icons)
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([reportText(v)], { type: 'text/plain' }),
    }),
  ])
}

/** Copies a shared version of an audit. */
export async function copyVersion(auditId: string, version: number): Promise<void> {
  await copyReport(await api.version(auditId, version))
}
