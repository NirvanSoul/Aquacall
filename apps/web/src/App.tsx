import { Headphones, House, ListChecks } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { api, setApiActor, type Actor } from './lib/api'
import { AgentReview } from './pages/AgentReview'
import { FormPage } from './pages/Forms'
import { Home } from './pages/Home'
import { Report } from './pages/Report'
import { Workspace } from './pages/Workspace'

export function navigate(hash: string) {
  window.location.hash = hash
}

function useHash() {
  const [hash, setHash] = useState(window.location.hash || '#/')
  useEffect(() => {
    const on = () => setHash(window.location.hash || '#/')
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash
}

const ACTOR_KEY = 'callreview.demoActor'
const LAST_AUDIT_KEY = 'callreview.lastAudit'

/** The call kept open in «Auditorías», if any. */
export function lastAuditId() {
  return sessionStorage.getItem(LAST_AUDIT_KEY)
}

/** Forget the call kept open in «Auditorías» (e.g. after deleting local data). */
export function forgetLastAudit() {
  sessionStorage.removeItem(LAST_AUDIT_KEY)
  window.dispatchEvent(new Event('callreview:forget-audit'))
}
function loadActor(): Actor {
  try {
    const a = JSON.parse(sessionStorage.getItem(ACTOR_KEY) ?? '')
    if ((a.kind === 'supervisor' || a.kind === 'agent') && typeof a.name === 'string') return a
  } catch {
    /* default */
  }
  return { kind: 'supervisor', name: 'Supervisor demo' }
}

export default function App() {
  const hash = useHash()
  const [actor, setActorState] = useState<Actor>(() => {
    const a = loadActor()
    setApiActor(a)
    return a
  })
  const setActor = (a: Actor) => {
    setApiActor(a)
    sessionStorage.setItem(ACTOR_KEY, JSON.stringify(a))
    setActorState(a)
    navigate('#/')
  }

  const report = hash.match(/^#\/audits\/([\w-]+)\/v\/(\d+)\/report$/)
  const audit = hash.match(/^#\/audits\/([\w-]+)$/)
  const supervisor = actor.kind === 'supervisor'

  // «Auditorías» is the call being edited. It stays mounted while the
  // supervisor visits Inicio or Formularios, so nothing is lost on the way back.
  const [lastAudit, setLastAudit] = useState<string | null>(() => sessionStorage.getItem(LAST_AUDIT_KEY))
  const openAudit = supervisor && audit ? audit[1] : lastAudit
  useEffect(() => {
    if (supervisor && audit && audit[1] !== lastAudit) {
      sessionStorage.setItem(LAST_AUDIT_KEY, audit[1])
      setLastAudit(audit[1])
    }
  }, [supervisor, audit, lastAudit])
  useEffect(() => {
    const on = () => setLastAudit(null)
    window.addEventListener('callreview:forget-audit', on)
    return () => window.removeEventListener('callreview:forget-audit', on)
  }, [])

  const section = hash.startsWith('#/forms') ? 'forms' : report || audit || hash.startsWith('#/audits') ? 'audits' : 'home'
  let page: React.ReactNode = null
  if (report) page = <Report key={hash} auditId={report[1]} version={Number(report[2])} />
  else if (audit && !supervisor) page = <AgentReview key={`${hash}|${actor.name}`} auditId={audit[1]} />
  else if (audit) page = null // the kept Workspace below
  else if (supervisor && section === 'forms') page = <FormPage />
  else if (supervisor && section === 'audits')
    page = (
      <section className="panel form-first">
        <h2>No hay ninguna llamada abierta</h2>
        <p className="muted">Sube o abre una llamada desde Inicio.</p>
        <a className="button primary" href="#/">
          Ir a Inicio
        </a>
      </section>
    )
  else page = <Home actor={actor} />

  return (
    <div className="app-shell">
      <aside className="sidebar no-print">
        <a href="#/" className="brand">
          AquaCall
          <span className="badge-demo" title="Demo con datos ficticios.">
            DEMO
          </span>
        </a>
        {actor.kind === 'supervisor' && (
          <nav className="sidenav" aria-label="Secciones">
            <a href="#/" aria-current={section === 'home' ? 'page' : undefined}>
              <House size={18} aria-hidden />
              Inicio
            </a>
            <a href={openAudit ? `#/audits/${openAudit}` : '#/audits'} aria-current={section === 'audits' ? 'page' : undefined}>
              <Headphones size={18} aria-hidden />
              Auditorías
            </a>
            <a href="#/forms" aria-current={section === 'forms' ? 'page' : undefined}>
              <ListChecks size={18} aria-hidden />
              Formularios
            </a>
          </nav>
        )}
        <span className="grow" />
        <ActorSwitch actor={actor} onChange={setActor} hash={hash} />
      </aside>
      <main id="main">
        {page}
        {supervisor && openAudit && (
          <div hidden={!audit}>
            <Workspace key={openAudit} auditId={openAudit} active={!!audit} />
          </div>
        )}
      </main>
    </div>
  )
}

const AGENTS_KEY = 'callreview.knownAgents'

/**
 * Simulated "view as" switch (no real login in the local demo). The gestors
 * come from the audits the supervisor already created: nothing to type.
 */
function ActorSwitch({ actor, onChange, hash }: { actor: Actor; onChange: (a: Actor) => void; hash: string }) {
  const [agents, setAgents] = useState<string[]>(() => {
    try {
      const v = JSON.parse(sessionStorage.getItem(AGENTS_KEY) ?? '[]')
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
    } catch {
      return []
    }
  })
  useEffect(() => {
    if (actor.kind !== 'supervisor') return
    api
      .audits()
      .then((list) => {
        const names = [...new Set(list.map((a) => a.agentName))].sort((a, b) => a.localeCompare(b, 'es'))
        setAgents(names)
        sessionStorage.setItem(AGENTS_KEY, JSON.stringify(names))
      })
      .catch(() => {})
  }, [actor.kind, hash])
  const value = actor.kind === 'supervisor' ? 'supervisor' : `agent:${actor.name}`
  const options = actor.kind === 'agent' && !agents.includes(actor.name) ? [...agents, actor.name] : agents
  return (
    <label className="actor" title="Vista simulada: no hay inicio de sesión en la demo local">
      <span className="muted small">Ver como</span>
      <select
        value={value}
        onChange={(e) => {
          const v = e.target.value
          onChange(v === 'supervisor' ? { kind: 'supervisor', name: 'Supervisor demo' } : { kind: 'agent', name: v.slice('agent:'.length) })
        }}
        aria-label="Ver como"
      >
        <option value="supervisor">Supervisor</option>
        {options.length > 0 && (
          <optgroup label="Gestor">
            {options.map((n) => (
              <option key={n} value={`agent:${n}`}>
                {n}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  )
}
