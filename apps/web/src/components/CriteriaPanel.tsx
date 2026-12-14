import { TypeIcon } from './TypeIcon'
import { useState } from 'react'
import { Check, ClipboardText, X } from '@phosphor-icons/react'
import type { Annotation, Answer, Criterion, CriterionResult, ScoreResult, Template } from '../lib/api'
import { ANSWER_ES, TYPE_HEX, fmtRange } from '../lib/format'

interface Props {
  template: Template
  results: Record<string, CriterionResult>
  annotations: Annotation[]
  summary: string
  score?: ScoreResult
  editable: boolean
  onChange: (results: Record<string, CriterionResult>) => void
  onSummary: (s: string) => void
  onEvidenceClick: (a: Annotation) => void
}

export function scoreText(s?: ScoreResult | null) {
  if (!s) return '—'
  return s.score === null ? 'N/D' : `${s.score.toLocaleString('es-ES', { maximumFractionDigits: 1 })} / 100`
}

export function CriteriaPanel(p: Props) {
  const [openId, setOpenId] = useState<string | null>(null)
  const get = (id: string): CriterionResult => p.results[id] ?? { answer: 'unanswered', evidence: [] }
  const set = (id: string, patch: Partial<CriterionResult>) => p.onChange({ ...p.results, [id]: { ...get(id), ...patch } })
  const criteria = p.template.criteria
  const done = (c: Criterion) => {
    const r = get(c.id)
    return r.answer !== 'unanswered' && !(r.answer === 'na' && c.naRequiresReason && !r.naReason?.trim())
  }
  const answered = criteria.filter(done).length
  // Progressive disclosure: only the first pending criterion is open; answered
  // ones collapse to one line (click to change); later ones stay hidden.
  const currentIdx = p.editable ? criteria.findIndex((c) => !done(c)) : -1
  const visible = currentIdx === -1 ? criteria : criteria.slice(0, currentIdx + 1)
  const allDone = currentIdx === -1

  const answer = (c: Criterion, o: Answer) => {
    const r = get(c.id)
    const next: Answer = r.answer === o ? 'unanswered' : o
    set(c.id, { answer: next })
    // Close a reopened criterion once answered (N/A stays open for its reason).
    if (openId === c.id && next !== 'na' && next !== 'unanswered') setOpenId(null)
  }

  return (
    <section className="panel criteria" aria-labelledby="crit-title">
      <header className="panel-head">
        <h2 id="crit-title">
          <ClipboardText weight="fill" aria-hidden /> Formulario de calidad
        </h2>
        <span className="muted small tabular">
          {answered}/{criteria.length}
        </span>
      </header>
      <div className="crit-progress" aria-hidden>
        <span style={{ width: `${(answered / Math.max(1, criteria.length)) * 100}%` }} />
      </div>
      <ol className="crit-list">
        {visible.map((c, i) => {
          const r = get(c.id)
          const title = c.section || c.text
          const isOpen = p.editable && (i === currentIdx || openId === c.id)
          const linked = r.evidence.map((id) => p.annotations.find((a) => a.annotationId === id)).filter(Boolean) as Annotation[]
          if (!isOpen) {
            return (
              <li key={c.id} className="crit crit-done">
                <button className="crit-line" onClick={() => p.editable && setOpenId(openId === c.id ? null : c.id)} disabled={!p.editable} aria-expanded={false}>
                  <Check weight="bold" className="crit-check" aria-hidden />
                  <span className="crit-title">{title}</span>
                  <span className={`ans-chip ans-${r.answer}`}>{ANSWER_ES[r.answer]}</span>
                </button>
                {r.answer === 'na' && r.naReason && <div className="muted small crit-reason">{r.naReason}</div>}
              </li>
            )
          }
          const options: Answer[] = c.allowPartial ? ['pass', 'partial', 'fail', 'na'] : ['pass', 'fail', 'na']
          return (
            <li key={c.id} className="crit crit-open">
              <div className="crit-head">
                <span className="muted small tabular">
                  {i + 1}/{criteria.length}
                </span>
                {c.section && <b>{c.section}</b>}
              </div>
              <div>{c.text}</div>
              <div className="seg" role="radiogroup" aria-label={title}>
                {options.map((o) => (
                  <button key={o} role="radio" aria-checked={r.answer === o} className={`ans-${o}`} onClick={() => answer(c, o)}>
                    {ANSWER_ES[o]}
                  </button>
                ))}
              </div>
              {r.answer === 'na' && (
                <input
                  className="block"
                  placeholder={c.naRequiresReason ? 'Motivo de N/A (obligatorio)' : 'Motivo de N/A'}
                  value={r.naReason ?? ''}
                  maxLength={500}
                  onChange={(e) => set(c.id, { naReason: e.target.value })}
                  aria-label={`Motivo N/A de ${title}`}
                  autoFocus
                />
              )}
              {linked.length > 0 && (
                <div className="evidence row wrap">
                  {linked.map((a) => (
                    <span key={a.annotationId} className="ev-chip">
                      <button className="link" onClick={() => p.onEvidenceClick(a)}>
                        <TypeIcon type={a.type} color={TYPE_HEX[a.type]} /> {a.annotationId} · {fmtRange(a.startMs, a.endMs)}
                      </button>
                      <button className="link" aria-label={`Quitar evidencia ${a.annotationId}`} onClick={() => set(c.id, { evidence: r.evidence.filter((x) => x !== a.annotationId) })}>
                        <X aria-hidden />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {(allDone || !p.editable) && (
        <>
          <label className="block">
            <b>Resumen y feedback general</b>
            <textarea rows={3} maxLength={4000} value={p.summary} disabled={!p.editable} onChange={(e) => p.onSummary(e.target.value)} />
          </label>
          <div className="score-box">
            <span>Resultado</span>
            <strong className="tabular">{scoreText(p.score)}</strong>
          </div>
        </>
      )}
    </section>
  )
}
