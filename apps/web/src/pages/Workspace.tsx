import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle, FileText, ShareNetwork, WarningCircle, X } from '@phosphor-icons/react'
import type { AudioEngine } from '../audio/engine'
import { AnnotationsPanel } from '../components/AnnotationsPanel'
import { CriteriaPanel } from '../components/CriteriaPanel'
import { FileGate } from '../components/FileGate'
import { Player } from '../components/Player'
import { RolesPanel } from '../components/RolesPanel'
import { api, ApiError, type Analysis, type Annotation, type AuditDraft, type AuditView, type CriterionResult, type Recording, type TimeRange } from '../lib/api'
import { recallFile, type Remembered } from '../lib/files'
import { copyVersion } from '../lib/share'
import { fmtDate, pct } from '../lib/format'
import { rolesResolved, talkMetrics } from '../lib/metrics'
import { navigate } from '../App'
import { AgentName } from '../components/AgentName'
import { queueInfo, type QueueInfo } from '../lib/queue'

type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
const EMPTY: AuditDraft = { annotations: [], results: {}, summary: '' }

/**
 * The call being audited. It stays mounted (hidden) while the supervisor
 * visits Inicio or Formularios, so position, selection and open notes survive;
 * `active` false pauses playback and saves pending changes.
 */
export function Workspace({ auditId, active = true }: { auditId: string; active?: boolean }) {
  const [view, setView] = useState<AuditView | null>(null)
  const [recording, setRecording] = useState<Recording | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [peaks, setPeaks] = useState<number[][] | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [skipAudio, setSkipAudio] = useState(false)
  // Where this audio was opened before (ADR-010); null while looking.
  const [remembered, setRemembered] = useState<Remembered | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [draft, setDraft] = useState<AuditDraft>(EMPTY)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [selection, setSelection] = useState<TimeRange | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [composerOpen, setComposerOpen] = useState(false)
  const [engine, setEngine] = useState<AudioEngine | null>(null)
  // «Compartir» (ADR-011): blocked dialog, in progress, last result.
  const [shareBlocked, setShareBlocked] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [shared, setShared] = useState<{ version: number } | { error: string } | null>(null)
  const [queue, setQueue] = useState<QueueInfo | null>(null)
  const sharedVersion = view?.audit.latestVersion ?? null
  // Refresh on coming back (renamed in Inicio) and after sharing (progress).
  useEffect(() => {
    if (!active) return
    queueInfo(auditId)
      .then(setQueue)
      .catch(() => setQueue(null))
  }, [auditId, active, sharedVersion])
  const revRef = useRef(0)
  const lastSaved = useRef('')
  const draftRef = useRef(draft)
  useEffect(() => {
    draftRef.current = draft
  }, [draft])
  const chain = useRef<Promise<boolean>>(Promise.resolve(true))
  const timer = useRef<number | undefined>(undefined)

  // ---- loading -------------------------------------------------------------
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const v = await api.audit(auditId)
        const { recording: r, analysis: a } = await api.recording(v.audit.recordingId)
        const pk = await api.peaks(r.id, 50)
        if (cancelled) return
        setView(v)
        setDraft(v.audit.draft ?? EMPTY)
        revRef.current = v.audit.draftRevision
        lastSaved.current = JSON.stringify(v.audit.draft ?? EMPTY)
        setRecording(r)
        setAnalysis(a)
        setPeaks(pk.channels)
        const known = await recallFile(r.fingerprint).catch((): Remembered => ({ kind: 'none' }))
        if (cancelled) return
        if (known.kind === 'ready') setFile(known.file)
        setRemembered(known)
      } catch (e) {
        if (!cancelled) setLoadError((e as ApiError).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [auditId])

  // Poll while diarization runs; playback is never blocked by analysis.
  useEffect(() => {
    if (analysis?.status !== 'processing') return
    const t = setInterval(async () => {
      try {
        const a = await api.analysis(analysis.id)
        if (a.status !== 'processing') setAnalysis(a)
      } catch {
        /* keep polling */
      }
    }, 2000)
    return () => clearInterval(t)
  }, [analysis?.status, analysis?.id])

  // ---- autosave (debounced, serialized, optimistic concurrency) -------------

  const doSave = useCallback(async () => {
    const sending = draftRef.current
    const json = JSON.stringify(sending)
    if (json === lastSaved.current) return
    setSaveState('saving')
    try {
      const v = await api.patchAudit(auditId, revRef.current, sending)
      revRef.current = v.audit.draftRevision
      lastSaved.current = JSON.stringify(v.audit.draft)
      setView(v)
      // Adopt server metadata (author/dates) if nothing changed meanwhile.
      if (JSON.stringify(draftRef.current) === json && v.audit.draft) {
        lastSaved.current = JSON.stringify(v.audit.draft)
        setDraft(v.audit.draft)
      }
      setSaveState(JSON.stringify(draftRef.current) === json ? 'saved' : 'dirty')
    } catch (e) {
      const err = e as ApiError
      setSaveState(err.status === 409 ? 'conflict' : 'error')
      throw err
    }
  }, [auditId])

  const queueSave = useCallback(() => {
    chain.current = chain.current.then(doSave).then(() => true, () => false)
    return chain.current
  }, [doSave])

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    return queueSave()
  }, [queueSave])
  const flushRef = useRef(flush)
  flushRef.current = flush

  const update = useCallback(
    (fn: (d: AuditDraft) => AuditDraft) => {
      setDraft((d) => {
        const n = fn(d)
        draftRef.current = n
        return n
      })
      setSaveState('dirty')
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void queueSave(), 700)
    },
    [queueSave],
  )

  // Back from another page: refresh header data (e.g. the gestor renamed in Inicio).
  // An unpublished audit follows the current quality form: if it changed in
  // «Formularios», adopt the server's draft (answers to removed criteria dropped).
  useEffect(() => {
    if (!active) return
    ;(async () => {
      try {
        await chain.current // pending save first
        const v = await api.audit(auditId)
        setView((prev) => {
          const t0 = prev?.audit.template
          const t1 = v.audit.template
          if (v.audit.draft && t0 && (t0.id !== t1.id || t0.version !== t1.version)) {
            revRef.current = v.audit.draftRevision
            lastSaved.current = JSON.stringify(v.audit.draft)
            draftRef.current = v.audit.draft
            setDraft(v.audit.draft)
          }
          return v
        })
      } catch {
        /* keep what is shown */
      }
    })()
  }, [active, auditId])
  // Leaving the page (hidden) or the audit (unmount): stop audio, save now.
  useEffect(() => {
    if (active) return
    engine?.pause()
    if (timer.current !== undefined) void flush()
  }, [active, engine, flush])
  useEffect(
    () => () => {
      if (timer.current !== undefined) void flushRef.current()
    },
    [],
  )

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (saveState === 'dirty' || saveState === 'saving' || saveState === 'error') e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saveState])

  // ---- annotation actions --------------------------------------------------
  const saveAnnotation = (a: Annotation) =>
    update((d) => {
      const prev = d.annotations.find((x) => x.annotationId === a.annotationId)
      const annotations = prev ? d.annotations.map((x) => (x.annotationId === a.annotationId ? a : x)) : [...d.annotations, a]
      const results = { ...d.results }
      // Keep criterion evidence in sync with the annotation's criterion.
      if (prev?.criterionId && prev.criterionId !== a.criterionId && results[prev.criterionId]) {
        results[prev.criterionId] = {
          ...results[prev.criterionId],
          evidence: results[prev.criterionId].evidence.filter((x) => x !== a.annotationId),
        }
      }
      if (a.criterionId) {
        const r: CriterionResult = results[a.criterionId] ?? {
          answer: 'unanswered',
          evidence: [],
        }
        if (!r.evidence.includes(a.annotationId))
          results[a.criterionId] = {
            ...r,
            evidence: [...r.evidence, a.annotationId],
          }
      }
      setActiveId(a.annotationId)
      return { ...d, annotations, results }
    })

  const deleteAnnotation = (id: string) => {
    update((d) => ({
      ...d,
      annotations: d.annotations.filter((a) => a.annotationId !== id),
      results: Object.fromEntries(Object.entries(d.results).map(([k, r]) => [k, { ...r, evidence: r.evidence.filter((x) => x !== id) }])),
    }))
    setActiveId(null)
  }

  const selectAnnotation = (a: Annotation) => {
    setActiveId(a.annotationId)
    setSelection({ startMs: a.startMs, endMs: a.endMs })
    engine?.seekMs(a.startMs) // move cursor, no autoplay
  }
  // Which observation is playing from its «Escuchar» button (it turns into «Pausar»).
  const [playingId, setPlayingId] = useState<string | null>(null)
  useEffect(() => engine?.subscribePlaying((on) => !on && setPlayingId(null)), [engine])
  const playAnnotation = (a: Annotation) => {
    setPlayingId(a.annotationId)
    void playAnnotationRange(a)
  }
  const playAnnotationRange = (a: Annotation) => engine?.playRange(a.startMs, a.endMs > a.startMs ? a.endMs : Math.min(a.startMs + 3000, analysis?.durationMs ?? a.startMs))

  if (loadError) return <p className="error panel">{loadError}</p>
  if (!view || !recording || !analysis || !peaks) return <p className="panel">Cargando auditoría…</p>

  const audit = view.audit
  const editable = true // ADR-011: sharing never locks the audit
  const m = talkMetrics(analysis)
  const resolved = rolesResolved(analysis) && analysis.turns.length > 0
  const latest = view.versions[view.versions.length - 1]

  /** Saves a frozen version (or reuses it if nothing changed) and copies the
   *  report to the clipboard. Blocked while something is missing. */
  const share = async () => {
    setSharing(true)
    setShared(null)
    try {
      if (!(await flush())) {
        setShared({ error: 'Guarda los cambios pendientes antes de compartir.' })
        return
      }
      const current = await api.audit(auditId)
      setView(current)
      if ((current.publishIssues ?? []).length > 0) {
        setShareBlocked(true)
        return
      }
      const v = await api.publish(auditId, revRef.current)
      setView(v)
      revRef.current = v.audit.draftRevision
      const last = v.versions[v.versions.length - 1]
      try {
        await copyVersion(auditId, last.version)
        setShared({ version: last.version })
      } catch {
        setShared({ error: `Versión ${last.version} guardada. Abre «Ver informe» para volver a copiarla o imprimirla.` })
      }
    } catch (e) {
      const err = e as ApiError
      if (err.code === 'publish_blocked') setShareBlocked(true)
      else setShared({ error: err.message || 'No se pudo compartir el informe.' })
    } finally {
      setSharing(false)
    }
  }

  return (
    <div className="workspace">
      <div className="audit-top">
        {queue && (queue.position || queue.prev || queue.next) && (
          <nav className="queue-strip" aria-label="Avance de la tanda">
            {queue.position && queue.items.length > 1 && (
              <>
                <span className="qs-text tabular">
                  Auditoría {queue.position} de {queue.items.length}
                </span>
                <div
                  className="qs-line"
                  role="progressbar"
                  aria-label={`Auditoría ${queue.position} de ${queue.items.length}`}
                  aria-valuemin={1}
                  aria-valuemax={queue.items.length}
                  aria-valuenow={queue.position}
                >
                  <div className="qs-fill" style={{ width: `${(queue.position / queue.items.length) * 100}%` }} />
                </div>
              </>
            )}
            {!(queue.position && queue.items.length > 1) && <span className="grow" />}
            {queue.prev && (
              <button
                className="next"
                onClick={async () => {
                  if (!(await flush())) return
                  navigate(`#/audits/${queue.prev!.id}`)
                }}
                title={`Anterior: ${queue.prev.agentName} · ${queue.prev.recordingLabel}`}
              >
                <ArrowLeft weight="bold" aria-hidden /> Anterior
              </button>
            )}
            {queue.next && (
              <button
                className="next"
                onClick={async () => {
                  if (!(await flush())) return
                  navigate(`#/audits/${queue.next!.id}`)
                }}
                title={`Siguiente: ${queue.next.agentName} · ${queue.next.recordingLabel}`}
              >
                Siguiente <ArrowRight weight="bold" aria-hidden />
              </button>
            )}
          </nav>
        )}
        <header className="audit-bar">
          <div className="ab-title">
            <h1>
              <AgentName auditId={audit.id} name={audit.agentName} editable={!audit.latestVersion} onSaved={setView} />
            </h1>
            <span className="muted ab-call">
              <span>{recording.label}</span>
              <span className="sep" aria-hidden />
              <span>{audit.id}</span>
              <span className="sep" aria-hidden />
              <ShareState audit={audit} latest={latest} />
              <span className="sep" aria-hidden />
              <SaveIndicator state={saveState} onRetry={() => void flush()} />
            </span>
          </div>
          <span className="grow" />
          {latest && (
            <button onClick={() => navigate(`#/audits/${audit.id}/v/${latest.version}/report`)}>
              <FileText aria-hidden /> Ver informe
            </button>
          )}
          <button className="publish" onClick={() => void share()} disabled={sharing} title="Guarda esta versión y copia el informe para pegarlo en un correo">
            <ShareNetwork weight="fill" aria-hidden /> {sharing ? 'Copiando…' : 'Compartir'}
          </button>
        </header>
      </div>

      {shared && <ShareToast result={shared} onClose={() => setShared(null)} />}

      <section className="rec-head">
        <RolesPanel recording={recording} analysis={analysis} onAnalysis={setAnalysis} engine={engine} selection={selection} file={file} readOnly={false} />
        <span className="grow" />
      </section>

      <div className="stage">
        <div className="stage-main">
          {file ? (
            <Player
              footer={
                resolved && (
                  <>
                    <span className="metrics tabular" title="Actividad acústica atribuida, no habla validada; puede solaparse">
                      <span className="m-dot" style={{ background: 'var(--agent)' }} aria-hidden /> Gestor {pct(m.agentMs, m.durationMs)}
                      <span className="m-dot" style={{ background: 'var(--customer)' }} aria-hidden /> Cliente {pct(m.customerMs, m.durationMs)}
                      <span className="m-dot" style={{ background: 'var(--border)' }} aria-hidden /> Silencio {pct(m.noAttributedSpeechMs, m.durationMs)}
                    </span>
                  </>
                )
              }
              file={file}
              analysis={analysis}
              peaks={peaks}
              annotations={draft.annotations}
              selection={selection}
              onSelection={(r) => {
                setSelection(r)
                if (!r) setActiveId(null)
                // A new selection opens the observation form under the waveform.
                else if (editable) setComposerOpen(true)
              }}
              activeAnnotationId={activeId}
              onAnnotationClick={(id) => {
                const a = draft.annotations.find((x) => x.annotationId === id)
                if (a) selectAnnotation(a)
              }}
              allowSelection={true}
              onEngine={setEngine}
              onQuickNote={
                editable
                  ? () => setComposerOpen(true)
                  : undefined
              }
            />
          ) : skipAudio ? (
            <p className="notice warn">
              Sin audio cargado: la reproducción está desactivada.{' '}
              <button className="ghost" onClick={() => setSkipAudio(false)}>
                Cargar archivo
              </button>
            </p>
          ) : (
            remembered === null ? (
              <p className="muted" role="status">
                Buscando el audio de la grabación…
              </p>
            ) : (
              <FileGate
                fingerprint={recording.fingerprint}
                label={recording.label}
                remembered={remembered.kind === 'ask' ? remembered : undefined}
                onFile={setFile}
                onSkip={() => setSkipAudio(true)}
              />
            )
          )}
        </div>

        {/* Under the waveform: observations on one side, the quality form on the other. */}
        <div className="review-cols">
          <div className="review-col">
            <AnnotationsPanel
              annotations={draft.annotations}
              template={audit.template}
              selection={selection}
              activeId={activeId}
              editable={editable}
              composerOpen={composerOpen}
              setComposerOpen={setComposerOpen}
              onSelect={selectAnnotation}
              onPlay={playAnnotation}
              playingId={playingId}
              onPause={() => engine?.pause()}
              onSave={saveAnnotation}
              onDelete={deleteAnnotation}
            />
          </div>
          <div className="review-col">
            <CriteriaPanel
              template={audit.template}
              results={draft.results}
              annotations={draft.annotations}
              summary={draft.summary}
              score={view.score}
              editable={editable}
              onChange={(results) => update((d) => ({ ...d, results }))}
              onSummary={(summary) => update((d) => ({ ...d, summary }))}
              onEvidenceClick={selectAnnotation}
            />
          </div>
        </div>
      </div>

      {shareBlocked && (
        <ShareBlockedDialog
          view={view}
          draft={draft}
          onRoleException={(t) => update((d) => ({ ...d, roleException: t || undefined }))}
          onRecheck={async () => {
            if (!(await flush())) return
            const v = await api.audit(auditId)
            setView(v)
            // Complete now: share straight away (still inside the click).
            if ((v.publishIssues ?? []).length === 0) {
              setShareBlocked(false)
              await share()
            }
          }}
          onClose={() => setShareBlocked(false)}
        />
      )}
    </div>
  )
}

function SaveIndicator({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  const text = {
    saved: 'Guardado',
    dirty: 'Cambios sin guardar',
    saving: 'Guardando…',
    error: 'Error al guardar',
    conflict: 'Conflicto: recarga la página',
  }[state]
  return (
    <span className={`save-state ${state}`} role="status" aria-live="polite">
      {text}
      {state === 'error' && (
        <button className="link" onClick={onRetry}>
          Reintentar
        </button>
      )}
    </span>
  )
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    d?.showModal()
    return () => d?.close()
  }, [])
  return (
    <dialog ref={ref} className="modal" onCancel={onClose} aria-labelledby="modal-title">
      <h2 id="modal-title">{title}</h2>
      {children}
    </dialog>
  )
}

/** Shown only when something is missing: sharing is blocked until complete. */
function ShareBlockedDialog(props: {
  view: AuditView
  draft: AuditDraft
  onRoleException: (t: string) => void
  onRecheck: () => Promise<void>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const issues = props.view.publishIssues ?? []
  const rolesIssue = issues.some((i) => i.code === 'roles_unresolved') || !!props.draft.roleException
  return (
    <Modal title="Falta algo para compartir" onClose={props.onClose}>
      {issues.length > 0 ? (
        <ul className="issues">
          {issues.map((i, k) => (
            <li key={k}>{i.message}</li>
          ))}
        </ul>
      ) : (
        <p>Ya está todo. Pulsa «Volver a comprobar» para compartir.</p>
      )}
      {rolesIssue && (
        <label className="block">
          Excepción de roles (p. ej. «solo IVR, sin conversación»)
          <input value={props.draft.roleException ?? ''} maxLength={500} onChange={(e) => props.onRoleException(e.target.value)} />
        </label>
      )}
      <div className="modal-foot">
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await props.onRecheck()
            } finally {
              setBusy(false)
            }
          }}
        >
          Volver a comprobar
        </button>
        <span className="grow" />
        <button className="ghost" onClick={props.onClose}>
          Cerrar
        </button>
      </div>
    </Modal>
  )
}

/** Floating card after «Compartir»: copied (or why not). Hides by itself. */
function ShareToast({ result, onClose }: { result: { version: number } | { error: string }; onClose: () => void }) {
  const failed = 'error' in result
  useEffect(() => {
    if (failed) return
    const t = window.setTimeout(onClose, 10_000)
    return () => window.clearTimeout(t)
  }, [result, failed, onClose])
  return (
    <div className={`share-toast no-print ${failed ? 'failed' : ''}`} role={failed ? 'alert' : 'status'} aria-live="polite">
      <span className="share-toast-icon" aria-hidden>
        {failed ? <WarningCircle weight="fill" /> : <CheckCircle weight="fill" />}
      </span>
      <div className="share-toast-text">
        {failed ? (
          <>
            <strong>No se pudo compartir la auditoría</strong>
            <span>{result.error}</span>
          </>
        ) : (
          <>
            <strong>Auditoría copiada correctamente</strong>
            <span>
              Solo falta pegarla en el correo: <span className="nowrap">clic derecho → <b>Pegar</b></span> (⌘V / Ctrl+V).
            </span>
          </>
        )}
      </div>
      <button className="share-toast-close" onClick={onClose} aria-label="Cerrar aviso">
        <X weight="bold" />
      </button>
    </div>
  )
}

/** «Sin compartir» / «Compartida · vN» / «Cambios sin compartir · vN». */
function ShareState({ audit, latest }: { audit: AuditView['audit']; latest?: AuditView['versions'][number] }) {
  if (!latest) return <span className="share-state">Sin compartir</span>
  const ack = latest.acknowledgements[0]
  const title = `Compartida el ${fmtDate(latest.createdAt)}${ack ? ` · recepción confirmada por el gestor el ${fmtDate(ack.at)}` : ''}`
  if (audit.publishedFromRevision !== audit.draftRevision)
    return (
      <span className="share-state warn" title={title}>
        Cambios sin compartir · v{latest.version}
      </span>
    )
  return (
    <span className="share-state ok" title={title}>
      Compartida · v{latest.version}
    </span>
  )
}

