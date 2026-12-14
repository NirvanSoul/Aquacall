import { TypeIcon } from '../components/TypeIcon'
import { ArrowLeft, Copy } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { api, ApiError, type VersionView } from '../lib/api'
import { ANSWER_ES, TYPE_ES, TYPE_HEX, fmtRange } from '../lib/format'
import { ReportWave } from '../components/ReportWave'
import { scoreText } from '../components/CriteriaPanel'
import { navigate } from '../App'
import { copyReport } from '../lib/share'

/** Call date and time, e.g. «12/12/2026, 10:31». */
function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** A4 report rendered from the published snapshot only. Printed to PDF with
 *  the browser (demo fallback allowed by biblia §05; Typst planned for MVP). */
export function Report({ auditId, version }: { auditId: string; version: number }) {
  const [v, setV] = useState<VersionView | null>(null)
  const [error, setError] = useState<string | null>(null)
  // «Copiar informe»: this version, to paste in an e-mail.
  const [copy, setCopy] = useState<'idle' | 'copying' | 'done' | 'error'>('idle')
  const copyThis = async () => {
    if (!v) return
    setCopy('copying')
    try {
      await copyReport(v)
      setCopy('done')
    } catch {
      setCopy('error')
    }
  }
  useEffect(() => {
    api.version(auditId, version).then(setV).catch((e: ApiError) => setError(e.message))
  }, [auditId, version])
  useEffect(() => {
    const prev = document.title
    document.title = `${auditId}_v${version}` // default PDF file name
    return () => {
      document.title = prev
    }
  }, [auditId, version])

  if (error) return <p className="error panel">{error}</p>
  if (!v) return <p className="panel">Cargando informe…</p>
  const s = v.snapshot
  const anns = s.annotations


  return (
    <div className="report-page">
      <div className="report-toolbar no-print">
        <button className="ghost" onClick={() => navigate(`#/audits/${auditId}`)}>
          <ArrowLeft aria-hidden /> Volver a la auditoría
        </button>
        <span className="grow" />
        <button className="primary" onClick={() => void copyThis()} disabled={copy === 'copying'}>
          <Copy weight="fill" aria-hidden /> Copiar informe
        </button>
        <button onClick={() => window.print()}>Imprimir / Guardar como PDF</button>
        {copy === 'done' && (
          <span className="small" role="status">
            Copiado. Pégalo en el correo con clic derecho → Pegar.
          </span>
        )}
        {copy === 'error' && (
          <span className="small error" role="alert">
            No se pudo copiar. Vuelve a intentarlo.
          </span>
        )}
      </div>

      <article className="report">
        <header className="r-head">
          <div className="r-who">
            <div className="r-brand">AquaCall · Informe de auditoría de llamada</div>
            <span>Gestor</span>
            <strong className="r-agent">{s.agentName}</strong>
          </div>
          <div className="r-score">
            <span>Resultado</span>
            <strong>{scoreText(s.score)}</strong>
          </div>
        </header>
        {s.isDemo && <p className="r-demo">DEMO local · No es una evaluación oficial.</p>}

        <dl className="r-meta">
          <dt>Supervisor</dt>
          <dd>{s.supervisorName}</dd>
          <dt>Llamada</dt>
          <dd>{s.recordingRef.recordedAt ? fmtDateTime(s.recordingRef.recordedAt) : s.recordingRef.label}</dd>
          <dt>Huella audio</dt>
          <dd className="mono">{s.recordingRef.fingerprint}</dd>
        </dl>

        <h2>Evaluación por criterios</h2>
        <table className="r-table">
          <thead>
            <tr>
              <th>Criterio</th>
              <th>Peso</th>
              <th>Resultado</th>
            </tr>
          </thead>
          <tbody>
            {s.templateSnapshot.criteria.map((c) => {
              const r = s.criteriaResults[c.id] ?? { answer: 'unanswered', evidence: [] }
              return (
                <tr key={c.id}>
                  <td>
                    <b>{c.section}</b>
                    <div className="small">{c.text}</div>
                  </td>
                  <td className="center">{c.weight}</td>
                  <td>
                    {ANSWER_ES[r.answer]}
                    {r.answer === 'na' && r.naReason && <div className="small muted">{r.naReason}</div>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>

        <h2>Observaciones</h2>
        {/* Snapshot of the call's waveform with each observation where it was made. */}
        <ReportWave snapshot={s} />
        <table className="r-table obs">
          <thead>
            <tr>
              <th>Tramo</th>
              <th>Tipo</th>
              <th>Comentario</th>
            </tr>
          </thead>
          <tbody>
            {anns.map((a) => (
              <tr key={a.annotationId}>
                <td className="tabular nowrap">{fmtRange(a.startMs, a.endMs)}</td>
                <td className="nowrap">
                  <TypeIcon type={a.type} color={TYPE_HEX[a.type]} /> {TYPE_ES[a.type]}
                </td>
                <td>{a.comment}</td>
              </tr>
            ))}
            {anns.length === 0 && (
              <tr>
                <td colSpan={3}>Sin observaciones.</td>
              </tr>
            )}
          </tbody>
        </table>

        {s.summary && (
          <>
            <h2>Resumen</h2>
            <p className="pre">{s.summary}</p>
          </>
        )}

        <footer className="r-foot small">
          <p>
            Confidencial · uso interno. SHA-256 de la versión compartida: <span className="mono">{v.snapshotSha256}</span> (permite comprobar que el contenido no ha
            cambiado; no es una firma digital). Escuchar las evidencias requiere la grabación autorizada.
          </p>
        </footer>
      </article>
    </div>
  )
}
