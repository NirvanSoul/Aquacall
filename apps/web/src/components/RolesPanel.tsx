import { useEffect, useMemo, useState } from 'react'
import { ArrowsLeftRight, CaretDown, CaretUp, Check, Headphones, PencilSimple, Play, SpinnerGap, Trash, UserSound, X } from '@phosphor-icons/react'
import type { AudioEngine, Monitor } from '../audio/engine'
import { api, ApiError, type Analysis, type Recording, type Role, type Speaker, type TimeRange, type Turn } from '../lib/api'
import { ROLE_ES, ROLE_HEX } from '../lib/format'
import { rolesResolved } from '../lib/metrics'

const ROLES: Role[] = ['agent', 'customer', 'other', 'unknown']

interface Props {
  recording: Recording
  analysis: Analysis
  onAnalysis: (a: Analysis) => void
  engine: AudioEngine | null
  selection: TimeRange | null
  file: File | null
  readOnly: boolean
}

/** Short, neutral name for an interlocutor ("Canal izquierdo", "Hablante 1"). */
export function speakerName(s: Speaker): string {
  if (s.physicalChannel === 0) return 'Canal izquierdo'
  if (s.physicalChannel === 1) return 'Canal derecho'
  return s.label
}

export function RolesPanel({ recording, analysis, onAnalysis, engine, selection, file, readOnly }: Props) {
  const [speakers, setSpeakers] = useState<Speaker[]>(analysis.speakers)
  const [turns, setTurns] = useState<Turn[]>(analysis.turns)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [numSpeakers, setNumSpeakers] = useState<string>('')
  const [editing, setEditing] = useState(false)
  const [monitor, setMonitor] = useState<Monitor>(engine?.getMonitor() ?? 'both')
  useEffect(() => engine?.subscribeMonitor(setMonitor), [engine])

  // Reset local edits whenever the server version changes.
  useEffect(() => {
    setSpeakers(analysis.speakers)
    setTurns(analysis.turns)
  }, [analysis])

  const dirty = useMemo(
    () => JSON.stringify(speakers) !== JSON.stringify(analysis.speakers) || JSON.stringify(turns) !== JSON.stringify(analysis.turns),
    [speakers, turns, analysis],
  )
  const resolved = rolesResolved({ ...analysis, speakers, turns }) && turns.length > 0
  const savedResolved = rolesResolved(analysis) && analysis.turns.length > 0
  const processing = analysis.status === 'processing'
  const manual = analysis.mode !== 'dual_channel_candidate'

  const setRole = (id: string, role: Role | undefined) =>
    setSpeakers((ss) => ss.map((s) => (s.id === id ? { ...s, confirmedRole: role === 'unknown' ? undefined : role } : s)))

  const sample = (s: Speaker) => {
    const t = turns.find((x) => x.speakerId === s.id && x.endMs - x.startMs >= 1000) ?? turns.find((x) => x.speakerId === s.id)
    if (!t || !engine) return
    if (s.physicalChannel !== undefined) engine.setMonitor(s.physicalChannel)
    void engine.playRange(t.startMs, Math.min(t.endMs, t.startMs + 4000))
  }

  /** Manual correction: attribute the selected interval to a role. */
  const assignSelection = (role: Role) => {
    if (!selection || selection.endMs <= selection.startMs) return
    let target = speakers.find((s) => s.confirmedRole === role && s.physicalChannel === undefined)
    if (!target) {
      target = { id: `M-${role}`, label: ROLE_ES[role], proposedRole: role, confirmedRole: role === 'unknown' ? undefined : role, confidence: 'high', evidence: [] }
      setSpeakers((ss) => [...ss, target!])
    }
    const id = target.id
    setTurns((ts) => [...ts, { startMs: selection.startMs, endMs: selection.endMs, speakerId: id, source: 'manual' as const }].sort((a, b) => a.startMs - b.startMs))
  }

  /** Remove the selected interval from every turn (splitting where needed). */
  const clearSelection = () => {
    if (!selection) return
    const { startMs: s, endMs: e } = selection
    setTurns((ts) =>
      ts.flatMap((t) => {
        if (t.endMs <= s || t.startMs >= e) return [t]
        const parts: Turn[] = []
        if (t.startMs < s) parts.push({ ...t, endMs: s })
        if (t.endMs > e) parts.push({ ...t, startMs: e })
        return parts
      }),
    )
  }

  const save = async (sp: Speaker[] = speakers) => {
    setBusy(true)
    setError(null)
    try {
      onAnalysis(await api.putRoles(analysis.id, analysis.rolesRevision, sp, turns))
      setEditing(false)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  const rerun = async () => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      onAnalysis(await api.reanalyze(recording.id, file, numSpeakers ? Number(numSpeakers) : undefined))
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  const cancel = async () => {
    try {
      onAnalysis(await api.cancelAnalysis(analysis.id))
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  // Two interlocutors: one click picks the agent, the other is the customer.
  const speaking = speakers.filter((s) => !s.id.startsWith('M-') && turns.some((t) => t.speakerId === s.id))
  const twoWay = speaking.length === 2
  const pickAgent = (id: string) => {
    const next = speakers.map((s) => (speaking.some((x) => x.id === s.id) ? { ...s, confirmedRole: (s.id === id ? 'agent' : 'customer') as Role } : s))
    setSpeakers(next)
    void save(next)
  }
  const hasSel = !!selection && selection.endMs > selection.startMs
  const agent = speakers.find((s) => s.confirmedRole === 'agent')

  if (processing) {
    return (
      <section className="panel roles compact" aria-label="Interlocutores" role="status">
        <SpinnerGap className="spin" aria-hidden /> Separando voces…
        {!readOnly && (
          <button className="ghost" onClick={() => void cancel()}>
            Cancelar
          </button>
        )}
      </section>
    )
  }

  // Collapsed summary once roles are confirmed: a colour legend + one-click swap.
  if (savedResolved && !editing && twoWay) {
    const ordered = [...speaking].sort((a, b) => (a.physicalChannel ?? 9) - (b.physicalChannel ?? 9))
    const other = speaking.find((s) => s.confirmedRole !== 'agent')
    return (
      <section className="panel roles compact" aria-label="Interlocutores">
        {/* Colour legend; on stereo, a click listens to that side only. */}
        <div className="role-keys" role="group" aria-label="Escuchar canal">
          {ordered.map((s) => {
            const role = s.confirmedRole ?? 'unknown'
            const ch = s.physicalChannel
            const canSolo = !!engine && (ch === 0 || ch === 1) && engine.dualChannel
            const solo = canSolo && monitor === ch
            const body = (
              <>
                <i style={{ background: solo ? (role === 'customer' ? 'var(--primary)' : '#fff') : ROLE_HEX[role] }} aria-hidden />
                <b>{ROLE_ES[role]}</b>
                <span className="muted">{speakerName(s)}</span>
                {canSolo && <Headphones weight={solo ? 'fill' : 'regular'} aria-hidden />}
              </>
            )
            return canSolo ? (
              <button
                key={s.id}
                className={`role-key ${solo ? 'on' : ''}`}
                data-role={role}
                style={solo ? { background: ROLE_HEX[role], borderColor: ROLE_HEX[role] } : undefined}
                aria-pressed={solo}
                onClick={() => engine!.setMonitor(solo ? 'both' : (ch as Monitor))}
                title={solo ? 'Volver a escuchar ambos' : `Escuchar solo: ${ROLE_ES[role].toLowerCase()}`}
              >
                {body}
              </button>
            ) : (
              <span key={s.id} className="role-key" data-role={role}>
                {body}
              </span>
            )
          })}
          {monitor !== 'both' && engine && (
            <button className="ghost listen-off" onClick={() => engine.setMonitor('both')} aria-label="Escuchar ambos" title="Escuchar ambos">
              <X weight="bold" aria-hidden />
            </button>
          )}
        </div>
        {!readOnly && other && (
          <button className="ghost swap" onClick={() => pickAgent(other.id)} disabled={busy} aria-label="Intercambiar gestor y cliente" title="Intercambiar gestor y cliente">
            <ArrowsLeftRight weight="bold" aria-hidden />
          </button>
        )}
      </section>
    )
  }
  if (savedResolved && !editing) {
    return (
      <section className="panel roles compact" aria-label="Interlocutores">
        <span className="ok-text">
          <Check weight="bold" aria-hidden /> Gestor: <b>{agent ? speakerName(agent) : '—'}</b>
        </span>
        {!readOnly && (
          <button className="ghost" onClick={() => setEditing(true)}>
            <PencilSimple aria-hidden /> Cambiar
          </button>
        )}
      </section>
    )
  }

  const rows = twoWay ? speaking : speakers
  return (
    <section className="panel roles" aria-labelledby="roles-title">
      <header className="panel-head">
        <h2 id="roles-title">{twoWay ? '¿Quién es el gestor?' : 'Interlocutores'}</h2>
        <span className="grow" />
        {savedResolved && (
          <button className="ghost" onClick={() => setEditing(false)} aria-label="Cerrar">
            <CaretUp aria-hidden />
          </button>
        )}
      </header>

      <ul className="speakers">
        {rows.map((s) => {
          const role = s.confirmedRole ?? 'unknown'
          const count = turns.filter((t) => t.speakerId === s.id).length
          return (
            <li key={s.id} className={`speaker ${role === 'agent' ? 'is-agent' : ''}`}>
              <span className="swatch" style={{ background: ROLE_HEX[role] }} aria-hidden />
              <strong className="speaker-name">{speakerName(s)}</strong>
              {s.confirmedRole && <span className="muted small">{ROLE_ES[role]}</span>}
              <button className="ghost icon-text" onClick={() => sample(s)} disabled={!engine || count === 0} aria-label={`Escuchar muestra de ${speakerName(s)}`}>
                <Play weight="fill" aria-hidden /> Muestra
              </button>
              <span className="grow" />
              {twoWay ? (
                !readOnly && (
                  <button className={role === 'agent' ? 'primary' : ''} onClick={() => pickAgent(s.id)} disabled={busy} aria-pressed={role === 'agent'}>
                    <UserSound aria-hidden /> Es el gestor
                  </button>
                )
              ) : (
                <div className="seg" role="radiogroup" aria-label={`Rol de ${speakerName(s)}`}>
                  {ROLES.map((r) => (
                    <button key={r} role="radio" aria-checked={role === r} disabled={readOnly} onClick={() => setRole(s.id, r)}>
                      {r === 'unknown' ? '?' : ROLE_ES[r]}
                    </button>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>

      {!readOnly && !twoWay && (
        <div className="row wrap">
          {manual &&
            (['agent', 'customer'] as Role[]).map((r) => (
              <button key={r} disabled={!hasSel} onClick={() => assignSelection(r)} title="Clic derecho y arrastra sobre la onda">
                Tramo → {ROLE_ES[r].toLowerCase()}
              </button>
            ))}
          {manual && (
            <button className="ghost" disabled={!hasSel} onClick={clearSelection} aria-label="Quitar turnos del tramo seleccionado">
              <Trash aria-hidden /> Quitar tramo
            </button>
          )}
          <span className="grow" />
          <button className="primary" onClick={() => void save()} disabled={busy || !dirty || !resolved}>
            <Check aria-hidden /> Guardar roles
          </button>
        </div>
      )}

      {!readOnly && manual && (
        <details className="small">
          <summary>
            Separar voces automáticamente <CaretDown aria-hidden />
          </summary>
          <div className="row wrap">
            <select value={numSpeakers} onChange={(e) => setNumSpeakers(e.target.value)} aria-label="Número de hablantes">
              <option value="">Hablantes: auto</option>
              <option value="2">2 hablantes</option>
              <option value="3">3 hablantes</option>
            </select>
            <button onClick={() => void rerun()} disabled={!file || busy}>
              Relanzar
            </button>
          </div>
        </details>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
