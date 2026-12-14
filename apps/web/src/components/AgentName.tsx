import { PencilSimple } from '@phosphor-icons/react'
import { useRef, useState } from 'react'
import { api, type ApiError, type AuditView } from '../lib/api'

/**
 * The audited agent's name, editable in place (click → type → Enter; Esc
 * cancels) until the audit is first published. Used in the audit list and in
 * the audit header.
 */
export function AgentName(p: {
  auditId: string
  name: string
  editable: boolean
  className?: string
  onSaved?: (v: AuditView) => void
  onError?: (e: string | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(p.name)
  const [busy, setBusy] = useState(false)
  const done = useRef(false)

  if (!p.editable)
    return (
      <span className={p.className} title="Ya compartida con su gestor: no se puede cambiar">
        {p.name}
      </span>
    )

  const save = async () => {
    if (done.current) return
    done.current = true
    const name = value.trim()
    if (!name || name === p.name) {
      setEditing(false)
      return
    }
    setBusy(true)
    try {
      const v = await api.setAgent(p.auditId, name)
      p.onError?.(null)
      p.onSaved?.(v)
    } catch (e) {
      p.onError?.((e as ApiError).message)
    } finally {
      setBusy(false)
      setEditing(false)
    }
  }

  if (!editing)
    return (
      <button
        type="button"
        className={`agent-edit ${p.className ?? ''}`}
        title="Cambiar gestor"
        aria-label={`Gestor de ${p.auditId}: ${p.name}. Cambiar`}
        onClick={() => {
          done.current = false
          setValue(p.name)
          setEditing(true)
        }}
      >
        <span>{p.name}</span>
        <PencilSimple aria-hidden />
      </button>
    )
  return (
    <input
      className={`agent-input ${p.className ?? ''}`}
      autoFocus
      value={value}
      maxLength={80}
      disabled={busy}
      aria-label={`Gestor de ${p.auditId}`}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') void save()
        if (e.key === 'Escape') {
          done.current = true
          setEditing(false)
        }
      }}
    />
  )
}
