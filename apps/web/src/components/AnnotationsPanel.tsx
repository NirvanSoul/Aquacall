import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { TypeIcon } from './TypeIcon'
import { CaretDown, ChatCircleText, Pause, PencilSimple, Play, Plus, Trash } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Annotation, AnnotationType, Template, TimeRange } from '../lib/api'
import { TYPE_ES, TYPE_HEX, TYPE_INK, fmtRange } from '../lib/format'

const TYPES: AnnotationType[] = ['error', 'improvement', 'positive', 'neutral']

interface Props {
  annotations: Annotation[]
  template: Template
  selection: TimeRange | null
  activeId: string | null
  editable: boolean
  composerOpen: boolean
  setComposerOpen: (v: boolean) => void
  onSelect: (a: Annotation) => void
  onPlay: (a: Annotation) => void
  /** Observation currently playing from its own button, if any. */
  playingId?: string | null
  onPause?: () => void
  onSave: (a: Annotation) => void
  onDelete: (id: string) => void
}

function nextId(list: Annotation[]) {
  const max = list.reduce((m, a) => Math.max(m, Number(a.annotationId.replace(/\D/g, '')) || 0), 0)
  return `ANN-${String(max + 1).padStart(3, '0')}`
}

export function AnnotationsPanel(p: Props) {
  const [editing, setEditing] = useState<Annotation | null>(null)
  const sorted = useMemo(() => [...p.annotations].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs), [p.annotations])
  const shown = sorted // few notes per call: no filter or search needed

  const startEdit = (a: Annotation | null) => {
    setEditing(a)
    p.setComposerOpen(true)
  }
  useEffect(() => {
    if (!p.composerOpen) setEditing(null)
  }, [p.composerOpen])

  return (
    <section className="panel annotations" aria-labelledby="ann-title">
      <header className="panel-head">
        <h2 id="ann-title">
          <ChatCircleText weight="fill" aria-hidden /> Observaciones <span className="tab-badge tabular">{p.annotations.length}</span>
        </h2>
        <span className="grow" />
        {/* Hidden while the composer is already showing (e.g. after a selection). */}
        {p.editable && !p.composerOpen && (
          <button className="primary" onClick={() => startEdit(null)} disabled={!p.selection} title={p.selection ? '' : 'Clic derecho y arrastra sobre la onda'}>
            <Plus weight="bold" aria-hidden /> Nueva
          </button>
        )}
      </header>

      {p.editable && p.composerOpen && (
        <Composer
          key={editing?.annotationId ?? 'new'}
          initial={editing}
          selection={p.selection}
          template={p.template}
          newId={nextId(p.annotations)}
          onCancel={() => p.setComposerOpen(false)}
          onSave={(a) => {
            p.onSave(a)
            p.setComposerOpen(false)
          }}
        />
      )}

      <MotionConfig reducedMotion="user">
        <ol className="ann-list">
          {shown.map((a) => {
            const crit = p.template.criteria.find((c) => c.id === a.criterionId)
            const active = a.annotationId === p.activeId
            return (
              <li
                key={a.annotationId}
                className={`ann ${active ? 'active' : ''}`}
                style={
                  {
                    '--type': TYPE_HEX[a.type],
                    '--type-ink': TYPE_INK[a.type],
                  } as React.CSSProperties
                }
              >
                <button className="ann-main" onClick={() => p.onSelect(a)} aria-current={active}>
                  {/* Large icon tile in the type colour; title + range beside it. */}
                  <span className="ann-icon" aria-hidden>
                    <TypeIcon type={a.type} />
                  </span>
                  <span className="ann-body">
                    <span className="ann-title">{TYPE_ES[a.type]}</span>
                    <span className="ann-sub tabular">
                      {fmtRange(a.startMs, a.endMs)}
                      {a.endMs > a.startMs && ` · ${fmtSeconds(a.endMs - a.startMs)}`}
                      {crit && ` · ${crit.section || crit.text}`}
                    </span>
                  </span>
                  {/* Comment aligned to the left edge, under the icon. */}
                  <span className="ann-text">{a.comment}</span>
                  {a.recommendation && <span className="ann-rec small">Propuesta: {a.recommendation}</span>}
                </button>
                {/* Opening a card: the actions slide in and the card grows smoothly. */}
                <AnimatePresence initial={false}>
                  {active && (
                    <motion.div
                      key="actions"
                      className="ann-actions-wrap"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{
                        type: 'spring',
                        bounce: 0.15,
                        duration: 0.35,
                      }}
                    >
                      <div className="ann-actions">
                        {p.playingId === a.annotationId ? (
                          <button
                            className="ann-pause"
                            style={{
                              background: TYPE_HEX[a.type],
                              borderColor: TYPE_HEX[a.type],
                              color: '#fff',
                            }}
                            onClick={() => p.onPause?.()}
                          >
                            <Pause weight="fill" aria-hidden /> Pausar
                          </button>
                        ) : (
                          <button onClick={() => p.onPlay(a)}>
                            <Play weight="fill" aria-hidden /> Escuchar
                          </button>
                        )}
                        {p.editable && (
                          <>
                            <button className="ghost ann-muted" onClick={() => startEdit(a)}>
                              <PencilSimple aria-hidden /> Editar
                            </button>
                            <span className="grow" />
                            <button
                              className="ghost ann-muted"
                              onClick={() => {
                                if (confirm('¿Eliminar esta observación?')) p.onDelete(a.annotationId)
                              }}
                            >
                              <Trash aria-hidden /> Eliminar
                            </button>
                          </>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </li>
            )
          })}
          {p.annotations.length === 0 && !p.editable && <li className="muted empty-hint">Sin observaciones.</li>}
        </ol>
      </MotionConfig>
    </section>
  )
}

function fmtSeconds(ms: number) {
  return `${(ms / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} s`
}

function Composer(props: { initial: Annotation | null; selection: TimeRange | null; template: Template; newId: string; onCancel: () => void; onSave: (a: Annotation) => void }) {
  const i = props.initial
  // Progressive disclosure: pick a type first, then write the comment.
  const [type, setType] = useState<AnnotationType | null>(i?.type ?? null)
  const [picking, setPicking] = useState(!i)
  const [comment, setComment] = useState(i?.comment ?? '')
  const [err, setErr] = useState<string | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!picking) ref.current?.focus()
  }, [picking])
  const range = props.selection ?? (i ? { startMs: i.startMs, endMs: i.endMs } : null)

  const save = () => {
    if (!range) return setErr('Selecciona un tramo o un punto en la onda.')
    if (!type) return setPicking(true)
    if (!comment.trim()) return setErr('El comentario es obligatorio.')
    props.onSave({
      annotationId: i?.annotationId ?? props.newId,
      kind: range.endMs > range.startMs ? 'range' : 'point',
      startMs: range.startMs,
      endMs: range.endMs > range.startMs ? range.endMs : range.startMs,
      type,
      criterionId: i?.criterionId, // kept on older notes; no longer asked for
      // Kept only when editing older notes; no longer asked for.
      role: i?.role,
      comment: comment.trim(),
      recommendation: i?.recommendation,
      createdBy: i?.createdBy ?? '',
      createdAt: i?.createdAt ?? '',
      updatedAt: i?.updatedAt,
    })
  }

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onCancel()
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
      }}
    >
      {picking || !type ? (
        <div className="type-grid" role="radiogroup" aria-label="Tipo de observación">
          {TYPES.map((t) => (
            <button
              type="button"
              key={t}
              role="radio"
              aria-checked={type === t}
              onClick={() => {
                setType(t)
                setPicking(false)
              }}
              className="type-opt"
              style={
                type === t
                  ? {
                      background: TYPE_HEX[t],
                      borderColor: TYPE_HEX[t],
                      color: TYPE_INK[t],
                    }
                  : undefined
              }
            >
              <TypeIcon type={t} color={type === t ? TYPE_INK[t] : TYPE_HEX[t]} /> {TYPE_ES[t]}
            </button>
          ))}
        </div>
      ) : (
        <>
          <button
            type="button"
            className="type-opt type-chosen"
            aria-label={`Tipo: ${TYPE_ES[type]}. Cambiar tipo`}
            title="Cambiar tipo"
            onClick={() => setPicking(true)}
            style={{
              background: TYPE_HEX[type],
              borderColor: TYPE_HEX[type],
              color: TYPE_INK[type],
            }}
          >
            <TypeIcon type={type} color={TYPE_INK[type]} /> {TYPE_ES[type]}
            <CaretDown size={14} weight="bold" />
          </button>
          <textarea
            ref={ref}
            className="composer-text"
            aria-label="Comentario"
            placeholder="Comentario"
            rows={3}
            maxLength={2000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            required
          />
        </>
      )}
      {err && (
        <p className="error small" role="alert">
          {err}
        </p>
      )}
      <div className="row composer-foot">
        {type && !picking && (
          <button type="submit" className="primary">
            Guardar
          </button>
        )}
        <button type="button" className="ghost" onClick={props.onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  )
}
