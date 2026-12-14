import { ArrowRight, CheckCircle, PlayCircle, Trash, Waveform, X } from '@phosphor-icons/react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { AgentName } from '../components/AgentName'
import { useEffect, useState } from 'react'
import { api, hostedDemo, ApiError, type Actor, type AuditSummary } from '../lib/api'
import { ACCEPT, MAX_BYTES, canRememberLocation, droppedHandles, forgetAllFiles, pickAudio, rememberFile, rememberHandle, type AudioHandle } from '../lib/files'
import { fmtDate } from '../lib/format'
import { forgetLastAudit, lastAuditId, navigate } from '../App'
import { forgetBatch, rememberBatch } from '../lib/queue'

export function Home({ actor }: { actor: Actor }) {
  const [audits, setAudits] = useState<AuditSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Supervisors must create the quality form before auditing.
  const [hasForm, setHasForm] = useState<boolean | null>(null)

  const reload = () =>
    api
      .audits()
      .then(setAudits)
      .catch((e: ApiError) => setError(e.message))
  useEffect(() => {
    void reload()
    if (actor.kind === 'supervisor')
      api
        .templates()
        .then((ts) => setHasForm(ts.length > 0))
        .catch(() => setHasForm(null))
  }, [actor.kind, actor.name])

  if (actor.kind === 'agent') {
    return (
      <div className="home">
        <section className="panel">
          <h2>Mis auditorías</h2>
          <p className="muted small">Auditorías compartidas contigo, «{actor.name}».</p>
          <AuditTable audits={audits} agentView />
          {error && <p className="error">{error}</p>}
        </section>
      </div>
    )
  }

  return (
    <div className="home">
      {/* Adding calls is always the first thing on Inicio. */}
      <NewAudit knownAgents={[...new Set((audits ?? []).map((a) => a.agentName))]} needsForm={hasForm === false} onError={setError} onCreated={() => void reload()} />
      <QueuePanel audits={audits} />
      <section className="panel">
        <h2>Auditorías</h2>
        <AuditTable audits={audits} onChanged={() => void reload()} onError={setError} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
      {!hostedDemo && <section className="local-data">
        <button
          className="ghost danger"
          onClick={async () => {
            if (!confirm('¿Borrar TODOS los datos locales de AquaCall (auditorías, versiones, análisis y dónde estaban los audios en tu equipo)? No se puede deshacer.')) return
            await api.deleteLocalData()
            forgetAllFiles()
            forgetLastAudit()
            forgetBatch()
            void reload()
          }}
        >
          Borrar datos locales
        </button>
      </section>}
    </div>
  )
}

interface Row {
  key: string
  file: File
  /** Where the file is on disk, to open it again later (ADR-010). */
  handle?: AudioHandle | null
  label: string
  /** Gestor audited in this call. */
  agent: string
  selected: boolean
  state: 'ready' | 'working' | 'done' | 'error'
  message?: string
  auditId?: string
}

/** Default call name: the file's date (dd/mm/aaaa), never the file name. */
function fileDate(f: File) {
  return new Date(f.lastModified || Date.now()).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

const MAX_TILES = 12

function NewAudit({ knownAgents, needsForm, onError, onCreated }: { knownAgents: string[]; needsForm: boolean; onError: (e: string | null) => void; onCreated: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const add = (list: FileList | File[] | null | undefined, handles: (AudioHandle | null)[] = []) => {
    if (!list) return
    const tooBig: string[] = []
    const fresh: Row[] = []
    for (const [i, f] of Array.from(list).entries()) {
      if (f.size > MAX_BYTES) {
        tooBig.push(f.name)
        continue
      }
      fresh.push({ key: `${f.name}-${f.size}-${f.lastModified}-${Math.random()}`, file: f, handle: handles[i], label: '', agent: '', selected: true, state: 'ready' })
    }
    setMsg(tooBig.length ? `Se omiten por superar ${hostedDemo ? '4,25' : '100'} MiB: ${tooBig.length} archivo(s).` : null)
    // The files just added come selected: one gestor typed fills them all.
    setRows((r) => [...r.filter((x) => x.state !== 'done').map((x) => ({ ...x, selected: false })), ...fresh])
  }
  const patch = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)))
  const editable = (r: Row) => r.state !== 'done' && r.state !== 'working'

  const todo = rows.filter((r) => r.state === 'ready' || r.state === 'error')
  const withoutAgent = todo.filter((r) => !r.agent.trim()).length
  const selectable = rows.filter(editable)
  const selected = selectable.filter((r) => r.selected)
  const allSelected = selectable.length > 0 && selected.length === selectable.length
  const multi = rows.length > 1

  /** Typing the gestor of a selected call writes it in every selected call. */
  const setAgent = (row: Row, agent: string) =>
    setRows((rs) => rs.map((r) => (r.key === row.key || (row.selected && r.selected && editable(r)) ? { ...r, agent } : r)))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (todo.length === 0 || withoutAgent > 0 || needsForm) return
    setBusy(true)
    onError(null)
    let first: string | undefined
    const created: string[] = []
    let failed = 0
    let n = 0
    for (const r of todo) {
      n++
      setMsg(`Analizando ${n} de ${todo.length}…`)
      patch(r.key, { state: 'working', message: undefined })
      try {
        const { recording, reused } = await api.uploadRecording(r.file, r.label.trim() || fileDate(r.file))
        rememberFile(recording.fingerprint, r.file)
        rememberHandle(recording.fingerprint, r.handle)
        const v = await api.createAudit(recording.id, r.agent.trim())
        first ??= v.audit.id
        created.push(v.audit.id)
        patch(r.key, { state: 'done', auditId: v.audit.id, message: reused ? 'ya analizada (misma huella)' : undefined })
      } catch (err) {
        failed++
        patch(r.key, { state: 'error', message: (err as ApiError).message })
      }
    }
    setBusy(false)
    setMsg(null)
    // The audit header shows progress through this batch (lib/queue.ts).
    if (created.length > 1) rememberBatch(created)
    onCreated()
    // Open the first call to audit it; «Siguiente →» in its header leads to
    // the rest of the batch. If any file failed, stay here to show why.
    if (first && failed === 0) navigate(`#/audits/${first}`)
  }

  const hint = needsForm
    ? null
    : rows.length === 0
      ? 'Añade al menos una grabación.'
      : withoutAgent > 0
        ? multi
          ? `Falta el gestor de ${withoutAgent} llamada(s).`
          : 'Escribe el gestor de la llamada.'
        : null
  const canStart = todo.length > 0 && withoutAgent === 0 && !busy && !needsForm

  return (
    <section className="panel new-audit" aria-labelledby="new-title">
      <h2 id="new-title">Nueva auditoría o cola de llamadas</h2>
      <form onSubmit={submit}>
        <label
          className={`dropzone ${drag ? 'drag' : ''} ${rows.length ? 'has-file' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onClick={(e) => {
            // Chrome/Edge: the system picker remembers where each file is.
            if (!canRememberLocation()) return
            e.preventDefault()
            void pickAudio(true)
              .then((picked) => picked && add(picked.map((p) => p.file), picked.map((p) => p.handle)))
              .catch(() => {})
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            const files = Array.from(e.dataTransfer.files)
            // Handles must be requested during the drop event.
            const handles = droppedHandles(e.dataTransfer)
            void handles.then((hs) => add(files, hs.length === files.length ? hs : []))
          }}
        >
          <input type="file" accept={ACCEPT} multiple className="sr-only" onChange={(e) => {
            add(e.target.files)
            e.target.value = ''
          }} />
          {rows.length > 0 && (
            <div className="call-tiles" aria-hidden>
              <AnimatePresence initial={false}>
                {rows.slice(0, MAX_TILES).map((r) => (
                  <motion.div
                    key={r.key}
                    className={`call-tile ${r.state}`}
                    initial={{ opacity: 0, scale: 0.85, y: 6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.85 }}
                    transition={{ duration: 0.2 }}
                  >
                    <MiniWave seed={r.key} />
                    <span className="call-tile-name">{r.agent.trim() || r.file.name}</span>
                  </motion.div>
                ))}
              </AnimatePresence>
              {rows.length > MAX_TILES && <div className="call-tile more">+{rows.length - MAX_TILES}</div>}
            </div>
          )}
          {rows.length === 0 && <Waveform size={32} className="dz-icon" aria-hidden />}
          <strong>{rows.length ? 'Añadir más grabaciones' : 'Abrir grabaciones'}</strong>
          <span className="muted small">MP3 o WAV · arrastra aquí o pulsa</span>
        </label>
        <datalist id="known-agents">
          {[...new Set([...knownAgents, ...rows.map((r) => r.agent.trim()).filter(Boolean)])].map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        {multi && selected.length > 1 && (
          <p className="muted small selection-note">
            {selected.length} llamadas marcadas: el gestor que escribas en una se copia en todas ellas.
          </p>
        )}
        {rows.length > 0 && (
          <table className="table queue-table">
            <thead>
              <tr>
                {multi && (
                  <th className="sel">
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todas"
                      checked={allSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = selected.length > 0 && !allSelected
                      }}
                      disabled={busy || selectable.length === 0}
                      onChange={() => setRows((rs) => rs.map((r) => (editable(r) ? { ...r, selected: !allSelected } : r)))}
                    />
                  </th>
                )}
                <th>Archivo</th>
                <th>Gestor</th>
                <th>Referencia (opcional)</th>
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={multi && r.selected && editable(r) ? 'selected' : undefined}>
                  {multi && (
                    <td className="sel">
                      <input
                        type="checkbox"
                        aria-label={`Seleccionar ${r.file.name}`}
                        checked={r.selected && editable(r)}
                        disabled={busy || !editable(r)}
                        onChange={(e) => patch(r.key, { selected: e.target.checked })}
                      />
                    </td>
                  )}
                  <td className="small">
                    {r.file.name}
                    <div className="muted">{(r.file.size / 1024 / 1024).toFixed(1)} MB</div>
                  </td>
                  <td>
                    <input
                      value={r.agent}
                      disabled={!editable(r) || busy}
                      maxLength={80}
                      list="known-agents"
                      placeholder="Nombre del gestor"
                      aria-label={`Gestor auditado de ${r.file.name}`}
                      onChange={(e) => setAgent(r, e.target.value)}
                    />
                  </td>
                  <td>
                    <input value={r.label} disabled={!editable(r) || busy} maxLength={40} placeholder={fileDate(r.file)} onChange={(e) => patch(r.key, { label: e.target.value })} aria-label="Referencia de la llamada" />
                  </td>
                  <td className="small">
                    {r.state === 'ready' && 'Pendiente'}
                    {r.state === 'working' && (
                      <>
                        <span className="spinner" aria-hidden /> Analizando…
                      </>
                    )}
                    {r.state === 'done' && (
                      <a href={`#/audits/${r.auditId}`}>
                        <CheckCircle weight="fill" aria-hidden /> {r.auditId}
                        {r.message ? ` · ${r.message}` : ''}
                      </a>
                    )}
                    {r.state === 'error' && <span className="error">{r.message}</span>}
                  </td>
                  <td>
                    {editable(r) && !busy && (
                      <button type="button" className="ghost" aria-label="Quitar de la lista" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                        <X aria-hidden />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="start-row">
          <span className="grow small" role="status">
            {needsForm ? (
              <>
                Antes de empezar, <a href="#/forms">crea el formulario de calidad</a>.
              </>
            ) : busy ? (
              msg
            ) : (
              hint && <span className="muted">{hint}</span>
            )}
          </span>
          <MotionConfig reducedMotion="user">
            <motion.button
              className="primary start-button"
              disabled={!canStart}
              whileHover={canStart ? { scale: 1.03 } : undefined}
              whileTap={canStart ? { scale: 0.94 } : undefined}
              transition={{ type: 'spring', stiffness: 500, damping: 22 }}
            >
              {busy ? <span className="spinner" aria-hidden /> : <PlayCircle weight="fill" size={26} aria-hidden />}
              {busy ? 'Analizando…' : 'Empezar a auditar'}
            </motion.button>
          </MotionConfig>
        </div>
      </form>
      {hostedDemo && <p className="muted small">Demo por enlace. Usa solo nombres ficticios y audio sintético de hasta 4,25 MiB. El audio se envía al servidor para analizarlo y se reproduce desde tu equipo.</p>}
      {msg && !busy && (
        <p role="status" className="small">
          {msg}
        </p>
      )}
    </section>
  )
}

/** Decorative waveform for a call tile: bars seeded by the file key (not the real audio). */
function MiniWave({ seed }: { seed: string }) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const bars = Array.from({ length: 18 }, (_, i) => {
    h = Math.imul(h ^ (i + 1), 2654435761) >>> 0
    const env = Math.sin((Math.PI * (i + 0.5)) / 18)
    return 0.2 + 0.8 * env * ((h % 1000) / 1000)
  })
  return (
    <svg className="mini-wave" viewBox="0 0 72 28" preserveAspectRatio="none">
      {bars.map((v, i) => (
        <rect key={i} x={i * 4 + 0.5} y={14 - v * 12} width={2.4} height={Math.max(2, v * 24)} rx={1.2} />
      ))}
    </svg>
  )
}

function QueuePanel({ audits }: { audits: AuditSummary[] | null }) {
  const pending = (audits ?? [])
    .filter((a) => !a.latestVersion)
    .sort((a, b) => (Number(a.id.replace(/\D/g, '')) || 0) - (Number(b.id.replace(/\D/g, '')) || 0))
  if (pending.length === 0) return null
  return (
    <section className="panel queue-panel" aria-labelledby="queue-title">
      <div className="row">
        <h2 id="queue-title" style={{ margin: 0 }}>
          Cola de trabajo
        </h2>
        <span className="chip">{pending.length} pendiente(s)</span>
        <span className="grow" />
        <button className="primary" onClick={() => navigate(`#/audits/${pending[0].id}`)}>
          Empezar por {pending[0].id} <ArrowRight aria-hidden />
        </button>
      </div>
    </section>
  )
}

function AuditTable({ audits, agentView, onChanged, onError }: { audits: AuditSummary[] | null; agentView?: boolean; onChanged?: () => void; onError?: (e: string | null) => void }) {
  // Delete (ADR-013): the first press on a trash can marks the row and shows
  // checkboxes to mark more; pressing a marked row's trash again deletes them all.
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const deleteMode = marked.size > 0
  useEffect(() => {
    if (!deleteMode) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !deleting && setMarked(new Set())
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deleteMode, deleting])

  if (!audits) return <p className="muted">Cargando…</p>
  if (audits.length === 0) return <p className="muted">{agentView ? 'Todavía no te han compartido ninguna auditoría.' : 'Todavía no hay auditorías.'}</p>
  const canDelete = !agentView
  const toggle = (id: string, on: boolean) =>
    setMarked((m) => {
      const n = new Set(m)
      if (on) n.add(id)
      else n.delete(id)
      return n
    })
  const confirmDelete = async () => {
    setDeleting(true)
    onError?.(null)
    const ids = [...marked]
    const failed: string[] = []
    for (const id of ids) {
      try {
        await api.deleteAudit(id)
        if (lastAuditId() === id) forgetLastAudit()
      } catch {
        failed.push(id)
      }
    }
    setDeleting(false)
    setMarked(new Set(failed))
    if (failed.length) onError?.(`No se pudo borrar: ${failed.join(', ')}.`)
    onChanged?.()
  }
  const allMarked = audits.every((a) => marked.has(a.id))

  const fade = { duration: 0.18, ease: 'easeOut' } as const

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence initial={false}>
        {deleteMode && (
          <motion.div
            key="delete-bar"
            className="delete-bar-wrap"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={fade}
          >
            <div className="delete-bar" role="status">
              <span>
                <strong>{marked.size}</strong> {marked.size === 1 ? 'auditoría marcada' : 'auditorías marcadas'} para borrar. Pulsa otra vez la papelera roja para confirmar.
              </span>
              <button type="button" className="ghost" disabled={deleting} onClick={() => setMarked(new Set())}>
                Cancelar
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <table className={`table audit-list${deleteMode ? ' delete-mode' : ''}`}>
        <thead>
          <tr>
            {canDelete && (
              <th className="sel">
                <AnimatePresence initial={false}>
                  {deleteMode && (
                    <motion.span key="all" className="sel-box" initial={{ width: 0, opacity: 0 }} animate={{ width: 20, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={fade}>
                      <input type="checkbox" aria-label="Marcar todas para borrar" checked={allMarked} disabled={deleting} onChange={() => setMarked(allMarked ? new Set() : new Set(audits.map((a) => a.id)))} />
                    </motion.span>
                  )}
                </AnimatePresence>
              </th>
            )}
            <th>Auditoría</th>
            <th>Llamada</th>
            {!agentView && <th>Gestor</th>}
            <th>Estado</th>
            <th>Actualizada</th>
            {canDelete && <th className="del" />}
          </tr>
        </thead>
        <tbody>
          <AnimatePresence initial={false}>
            {audits.map((a) => {
              const isMarked = marked.has(a.id)
              return (
                <motion.tr
                  key={a.id}
                  layout="position"
                  className={isMarked ? 'to-delete' : undefined}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, x: 24, transition: { duration: 0.22 } }}
                  transition={fade}
                >
                  {canDelete && (
                    <td className="sel">
                      <AnimatePresence initial={false}>
                        {deleteMode && (
                          <motion.span key="box" className="sel-box" initial={{ width: 0, opacity: 0, scale: 0.6 }} animate={{ width: 20, opacity: 1, scale: 1 }} exit={{ width: 0, opacity: 0, scale: 0.6 }} transition={fade}>
                            <input type="checkbox" aria-label={`Marcar ${a.id} para borrar`} checked={isMarked} disabled={deleting} onChange={(e) => toggle(a.id, e.target.checked)} />
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </td>
                  )}
                  <td>
                    <a href={`#/audits/${a.id}`}>{a.id}</a>
                  </td>
                  <td>{a.recordingLabel}</td>
                  {!agentView && (
                    <td>
                      <AgentName auditId={a.id} name={a.agentName} editable={!a.latestVersion} onSaved={() => onChanged?.()} onError={onError} />
                    </td>
                  )}
                  <td>{a.latestVersion ? 'Compartida' : 'Borrador'}</td>
                  <td className="tabular">{fmtDate(a.updatedAt)}</td>
                  {canDelete && (
                    <td className="del">
                      <motion.button
                        layout
                        type="button"
                        className={`trash${isMarked ? ' confirm' : ''}`}
                        disabled={deleting}
                        aria-label={isMarked ? `Confirmar borrado de ${marked.size} auditoría(s)` : `Borrar ${a.id}`}
                        title={isMarked ? 'Pulsa para borrar definitivamente' : 'Borrar'}
                        onClick={() => (isMarked ? void confirmDelete() : toggle(a.id, true))}
                        whileTap={{ scale: 0.92 }}
                        transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                      >
                        <motion.span layout="position" className="trash-icon">
                          <Trash weight={isMarked ? 'fill' : 'regular'} aria-hidden />
                        </motion.span>
                        <AnimatePresence initial={false} mode="popLayout">
                          {isMarked && (
                            <motion.span key={deleting ? 'busy' : marked.size} className="trash-label" initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }} transition={fade}>
                              {deleting ? 'Borrando…' : marked.size > 1 ? `¿Borrar ${marked.size}?` : '¿Borrar?'}
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </motion.button>
                    </td>
                  )}
                </motion.tr>
              )
            })}
          </AnimatePresence>
        </tbody>
      </table>
    </MotionConfig>
  )
}
