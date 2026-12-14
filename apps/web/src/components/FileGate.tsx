import { useState } from 'react'
import { sha256File } from '../lib/api'
import { ACCEPT, canRememberLocation, pickAudio, rememberFile, rememberHandle, type AudioHandle, type Remembered } from '../lib/files'

/** Asks for the local audio file and verifies it is the audited recording
 *  (SHA-256 fingerprint). A different file is never played (biblia T16).
 *  When the browser remembers where it was opened before, one click opens it
 *  again from the same place (ADR-010). */
export function FileGate(props: {
  fingerprint: string
  label: string
  remembered?: Extract<Remembered, { kind: 'ask' }>
  onFile: (f: File) => void
  onSkip?: () => void
}) {
  const [state, setState] = useState<'idle' | 'checking' | 'mismatch' | 'missing' | 'denied'>('idle')
  const [remembered, setRemembered] = useState(props.remembered)
  const check = async (f: File | undefined, handle?: AudioHandle) => {
    if (!f) return
    setState('checking')
    const h = await sha256File(f)
    if (h !== props.fingerprint) return setState('mismatch')
    rememberFile(h, f)
    rememberHandle(h, handle)
    props.onFile(f)
  }
  const openRemembered = async () => {
    if (!remembered) return
    setState('checking')
    const r = await remembered.open()
    if (typeof r !== 'string') return props.onFile(r)
    setState(r)
    if (r !== 'denied') setRemembered(undefined)
  }
  const choose = async (e: React.MouseEvent) => {
    // Chrome/Edge: the system picker gives a handle we can remember.
    // Elsewhere the <input> inside the label handles the click.
    if (!canRememberLocation()) return
    e.preventDefault()
    const picked = await pickAudio(false).catch(() => [])
    if (picked?.[0]) await check(picked[0].file, picked[0].handle)
  }
  return (
    <div className="panel file-gate">
      <h2>Audio de la grabación {props.label}</h2>
      {remembered ? (
        <>
          <p>
            La última vez abriste esta grabación desde tu equipo. Ábrela desde el mismo sitio; se comprueba su huella SHA-256 antes de
            reproducirla.
          </p>
          <p className="file-gate-actions">
            <button className="primary" onClick={() => void openRemembered()} disabled={state === 'checking'}>
              Abrir «{remembered.name}»
            </button>
            <FilePicker onClick={choose} onFile={(f) => void check(f)} text="Elegir otro archivo…" ghost />
          </p>
        </>
      ) : (
        <>
          <p>
            AquaCall no guarda el audio. Para escuchar, selecciona el archivo original en tu equipo; se comprueba su huella SHA-256 antes de
            reproducirlo.
          </p>
          <FilePicker onClick={choose} onFile={(f) => void check(f)} text="Seleccionar archivo…" />
          {!canRememberLocation() && <CannotRemember />}
        </>
      )}
      {state === 'checking' && <p role="status">Comprobando huella…</p>}
      {state === 'mismatch' && (
        <p className="error" role="alert">
          Ese archivo no es la grabación auditada (huella distinta). No se reproducirá.
        </p>
      )}
      {state === 'missing' && (
        <p className="error" role="alert">
          El archivo ya no está donde estaba (se movió, se renombró o se borró). Selecciónalo de nuevo.
        </p>
      )}
      {state === 'denied' && (
        <p className="error" role="alert">
          El navegador no ha dado permiso para leer el archivo. Vuelve a intentarlo o selecciónalo a mano.
        </p>
      )}
      {props.onSkip && (
        <p>
          <button className="ghost" onClick={props.onSkip}>
            Continuar sin audio (solo comentarios y evaluación)
          </button>
        </p>
      )}
    </div>
  )
}

function FilePicker(props: { text: string; ghost?: boolean; onClick: (e: React.MouseEvent) => void; onFile: (f: File | undefined) => void }) {
  return (
    <label className={`button ${props.ghost ? 'ghost' : 'primary'}`} onClick={props.onClick}>
      {props.text}
      <input type="file" accept={ACCEPT} className="sr-only" onChange={(e) => props.onFile(e.target.files?.[0])} />
    </label>
  )
}

/** Brave ships the File System Access API disabled; Safari and Firefox lack it. */
function CannotRemember() {
  const brave = 'brave' in navigator
  return (
    <p className="muted small">
      Este navegador no permite recordar dónde está el archivo, así que hay que seleccionarlo cada vez.{' '}
      {brave ? (
        <>
          En Brave se activa en <code>brave://flags/#file-system-access-api</code> → «Enabled» y reiniciando Brave.
        </>
      ) : (
        <>Usa Chrome o Edge.</>
      )}
    </p>
  )
}
