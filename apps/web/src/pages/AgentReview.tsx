import { ArrowLeft } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import type { AudioEngine } from '../audio/engine'
import { AnnotationsPanel } from '../components/AnnotationsPanel'
import { CriteriaPanel } from '../components/CriteriaPanel'
import { FileGate } from '../components/FileGate'
import { Player } from '../components/Player'
import { api, ApiError, type Analysis, type Annotation, type AuditView, type TimeRange, type VersionView } from '../lib/api'
import { fileFor } from '../lib/files'
import { fmtDate, fmtTime } from '../lib/format'
import { navigate } from '../App'

/** Agent (gestor) view of a published version: read-only, jump to evidence,
 *  acknowledge receipt (≠ agreement). SIMULATED identity in the demo. */
export function AgentReview({ auditId }: { auditId: string }) {
  const [view, setView] = useState<AuditView | null>(null)
  const [version, setVersion] = useState<VersionView | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [peaks, setPeaks] = useState<number[][] | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [skip, setSkip] = useState(false)
  const [selection, setSelection] = useState<TimeRange | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [engine, setEngine] = useState<AudioEngine | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    ;(async () => {
      try {
        const v = await api.audit(auditId)
        const latest = v.versions[v.versions.length - 1]
        const vv = await api.version(auditId, latest.version)
        const { analysis: a } = await api.recording(v.audit.recordingId)
        const pk = await api.peaks(v.audit.recordingId)
        setView(v)
        setVersion(vv)
        // Use the role assignment frozen in the snapshot, not later edits.
        setAnalysis({ ...a, speakers: vv.snapshot.roleAssignments })
        setPeaks(pk.channels)
        setFile(fileFor(vv.snapshot.recordingRef.fingerprint) ?? null)
      } catch (e) {
        setError((e as ApiError).message)
      }
    })()
  }, [auditId])

  if (error) return <p className="error panel">{error}</p>
  if (!view || !version || !analysis || !peaks) return <p className="panel">Cargando…</p>
  const s = version.snapshot
  const acked = version.acknowledgements.length > 0
  const select = (a: Annotation) => {
    setActiveId(a.annotationId)
    setSelection({ startMs: a.startMs, endMs: a.endMs })
    engine?.seekMs(a.startMs)
  }

  return (
    <div className="workspace">
      <header className="audit-bar">
        <button className="ghost" onClick={() => navigate('#/')}>
          <ArrowLeft aria-hidden /> Mis auditorías
        </button>
        <h1>
          {s.auditId} <span className="muted">· v{s.version} · {s.recordingRef.label}</span>
        </h1>
        <span className="muted">
          Compartida {fmtDate(s.publishedAt)} · {fmtTime(s.recordingRef.durationMs)}
        </span>
        <span className="grow" />
        <button onClick={() => navigate(`#/audits/${auditId}/v/${s.version}/report`)}>Informe PDF / JSON</button>
        {acked ? (
          <span className="chip ok">Recepción confirmada {fmtDate(version.acknowledgements[0].at)}</span>
        ) : (
          <button
            className="primary"
            onClick={async () => {
              await api.acknowledge(auditId, s.version)
              setVersion(await api.version(auditId, s.version))
            }}
            title="Confirmar recepción no implica estar de acuerdo con la evaluación"
          >
            Confirmar recepción
          </button>
        )}
      </header>
      {!acked && <p className="notice small">Confirmar la recepción indica que has recibido el feedback; no implica conformidad con la evaluación.</p>}
      {s.supersedes && <p className="notice warn">Esta versión sustituye a la v{s.supersedes}. Motivo: {s.revisionReason}</p>}

      {file ? (
        <Player
          file={file}
          analysis={analysis}
          peaks={peaks}
          annotations={s.annotations}
          selection={selection}
          onSelection={setSelection}
          activeAnnotationId={activeId}
          onAnnotationClick={(id) => {
            const a = s.annotations.find((x) => x.annotationId === id)
            if (a) select(a)
          }}
          allowSelection={false}
          onEngine={setEngine}
        />
      ) : skip ? (
        <p className="notice warn">Reproducción desactivada: no se ha cargado la grabación. Los comentarios y el informe siguen disponibles.</p>
      ) : (
        <FileGate fingerprint={s.recordingRef.fingerprint} label={s.recordingRef.label} onFile={setFile} onSkip={() => setSkip(true)} />
      )}

      <div className="split">
        <AnnotationsPanel
          annotations={s.annotations}
          template={s.templateSnapshot}
          selection={selection}
          activeId={activeId}
          editable={false}
          composerOpen={false}
          setComposerOpen={() => {}}
          onSelect={select}
          onPlay={(a) => void engine?.playRange(a.startMs, a.endMs > a.startMs ? a.endMs : a.startMs + 3000)}
          onSave={() => {}}
          onDelete={() => {}}
        />
        <CriteriaPanel
          template={s.templateSnapshot}
          results={s.criteriaResults}
          annotations={s.annotations}
          summary={s.summary}
          score={s.score}
          editable={false}
          onChange={() => {}}
          onSummary={() => {}}
          onEvidenceClick={select}
        />
      </div>
    </div>
  )
}
