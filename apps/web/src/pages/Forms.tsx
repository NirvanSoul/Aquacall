import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, Check, FloppyDisk, Minus, Plus, Trash } from '@phosphor-icons/react'
import { api, ApiError, type CriterionInput, type Template } from '../lib/api'

/** Editor row: the criterion plus a local key so React (and the reorder animation) can follow it. */
type Row = CriterionInput & { key: string }

let seq = 0
const newKey = () => `k${++seq}`
const blank = (): Row => ({ key: newKey(), section: '', text: '', weight: 1, allowPartial: false })

/**
 * The quality form. There is ONE form, used by every audit. The app ships
 * with none: the supervisor creates it here before auditing. Each later save
 * is a new version. Unpublished audits follow the current form (ADR-009);
 * published ones keep the form they were published with.
 */
export function FormPage() {
  const [form, setForm] = useState<Template | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [justCreated, setJustCreated] = useState(false)
  // Saves are automatic (debounced) and one at a time, always on the latest version.
  const formRef = useRef<Template | null>(null)
  const dirty = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  useEffect(() => {
    api
      .templates()
      .then((ts) => {
        const t = ts[0]
        if (t) {
          formRef.current = t
          setForm(t)
          setRows(t.criteria.map((c) => ({ key: newKey(), id: c.id, section: c.section, text: c.text, weight: c.weight, allowPartial: c.allowPartial })))
        } else setRows([blank()]) // first run: start from one empty criterion
        setLoaded(true)
      })
      .catch((e: ApiError) => setError(e.message))
  }, [])

  const missing = rows.findIndex((r) => !r.text.trim())

  const saveNow = () => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    chain.current = chain.current.then(async () => {
      if (!dirty.current) return
      const sent = rowsRef.current
      if (sent.some((r) => !r.text.trim())) return // incomplete: saved once every criterion has text
      dirty.current = false
      setStatus('saving')
      setError(null)
      try {
        const criteria = sent.map(({ key: _key, ...c }) => c)
        const current = formRef.current
        const t = current
          ? await api.updateTemplate(current.id, current.version, { name: current.name, criteria })
          : await api.createTemplate({ name: 'Formulario de calidad', criteria })
        if (!current) setJustCreated(true)
        formRef.current = t
        setForm(t)
        // New criteria get their server ids; text typed meanwhile is kept.
        const ids = new Map(sent.map((r, i) => [r.key, t.criteria[i]?.id]))
        setRows((rs) => rs.map((r) => (r.id ? r : { ...r, id: ids.get(r.key) })))
        setStatus(dirty.current ? 'idle' : 'saved')
      } catch (err) {
        dirty.current = true
        setStatus('error')
        setError((err as ApiError).message)
      }
    })
  }
  const saveRef = useRef(saveNow)
  saveRef.current = saveNow
  const changed = () => {
    dirty.current = true
    setStatus('idle')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => saveRef.current(), 800)
  }
  // Leaving the page saves what is pending.
  useEffect(() => () => {
    if (timer.current !== undefined) saveRef.current()
  }, [])

  // FLIP: rows that move slide from their old place to the new one.
  const els = useRef(new Map<string, HTMLLIElement>())
  const before = useRef(new Map<string, number>())
  const snapshot = () => {
    before.current = new Map([...els.current].map(([k, el]) => [k, el.getBoundingClientRect().top]))
  }
  useLayoutEffect(() => {
    if (before.current.size === 0) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    for (const [k, el] of els.current) {
      const prev = before.current.get(k)
      if (prev === undefined || reduce) continue
      const dy = prev - el.getBoundingClientRect().top
      if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' })
    }
    before.current = new Map()
  }, [rows])

  const patch = (i: number, p: Partial<Row>) => {
    changed()
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)))
  }
  const move = (i: number, d: -1 | 1) => {
    snapshot()
    changed()
    setRows((rs) => {
      const j = i + d
      if (j < 0 || j >= rs.length) return rs
      const n = [...rs]
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })
  }
  const remove = (i: number) => {
    snapshot()
    changed()
    setRows((rs) => rs.filter((_, j) => j !== i))
  }
  const total = rows.reduce((n, r) => n + (r.weight || 0), 0)

  if (!loaded) return <p className="panel muted">{error ?? 'Cargando…'}</p>

  return (
    <div className="form-editor">
      <header className="fe-head">
        <h1>{form ? 'Formulario de calidad' : 'Crea el formulario de calidad'}</h1>
      </header>
      {!form && <p className="muted fe-intro">Añade los criterios con los que se puntuará cada llamada. Se guarda solo.</p>}

      <ol className="fe-list">
        {rows.map((r, i) => (
          <li
            key={r.key}
            className="fe-card"
            ref={(el) => {
              if (el) els.current.set(r.key, el)
              else els.current.delete(r.key)
            }}
          >
            <span className="fe-n tabular">{i + 1}</span>
            <div className="fe-body">
              <input className="fe-section" value={r.section} onChange={(e) => patch(i, { section: e.target.value })} maxLength={60} placeholder="Sección" aria-label={`Sección del criterio ${i + 1}`} />
              <input className="fe-text" value={r.text} onChange={(e) => patch(i, { text: e.target.value })} maxLength={300} placeholder="Qué se evalúa" required aria-label={`Criterio ${i + 1}`} />
              <div className="fe-opts">
                <span className="fe-weight" role="group" aria-label={`Peso del criterio ${i + 1}`}>
                  <span className="muted">Peso</span>
                  <button type="button" onClick={() => patch(i, { weight: Math.max(1, r.weight - 1) })} disabled={r.weight <= 1} aria-label="Bajar peso">
                    <Minus weight="bold" aria-hidden />
                  </button>
                  <output className="tabular" aria-live="polite">
                    {r.weight}
                  </output>
                  <button type="button" onClick={() => patch(i, { weight: Math.min(10, r.weight + 1) })} disabled={r.weight >= 10} aria-label="Subir peso">
                    <Plus weight="bold" aria-hidden />
                  </button>
                </span>
                <label className="fe-toggle">
                  <input type="checkbox" role="switch" checked={r.allowPartial} onChange={(e) => patch(i, { allowPartial: e.target.checked })} />
                  <span className="fe-switch" aria-hidden />
                  Permite «Parcial»
                </label>
              </div>
            </div>
            <span className="fe-actions">
              <button type="button" className="ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Subir criterio ${i + 1}`}>
                <ArrowUp aria-hidden />
              </button>
              <button type="button" className="ghost" onClick={() => move(i, 1)} disabled={i === rows.length - 1} aria-label={`Bajar criterio ${i + 1}`}>
                <ArrowDown aria-hidden />
              </button>
              <button type="button" className="ghost danger" onClick={() => remove(i)} disabled={rows.length === 1} aria-label={`Quitar criterio ${i + 1}`}>
                <Trash aria-hidden />
              </button>
            </span>
          </li>
        ))}
      </ol>

      <button
        type="button"
        className="fe-add"
        onClick={() => {
          changed()
          setRows((rs) => [...rs, blank()])
        }}
        disabled={rows.length >= 50}
      >
        <Plus aria-hidden /> Añadir criterio
      </button>

      <button
        type="button"
        className="primary fe-save"
        onClick={() => {
          dirty.current = true
          saveNow()
        }}
        disabled={missing >= 0 || status === 'saving'}
        title={missing >= 0 ? `Escribe el criterio ${missing + 1} para guardar` : undefined}
      >
        <FloppyDisk weight="fill" aria-hidden /> Guardar formulario
      </button>

      <footer className="fe-foot">
        <span className="muted tabular">
          {rows.length} {rows.length === 1 ? 'criterio' : 'criterios'} · peso total {total}
        </span>
        <span className="grow" />
        {error && (
          <span className="error" role="alert">
            {error}
          </span>
        )}
        {!error && missing >= 0 && (dirty.current || !form) && <span className="muted">Escribe el criterio {missing + 1} para guardar</span>}
        {!error && status === 'saving' && <span className="muted">Guardando…</span>}
        {!error && status === 'saved' && (
          <span className="ok-text" role="status">
            <Check weight="bold" aria-hidden /> Guardado
          </span>
        )}
        {justCreated && (
          <a className="button primary" href="#/">
            Empezar a auditar <ArrowRight aria-hidden />
          </a>
        )}
      </footer>
    </div>
  )
}
