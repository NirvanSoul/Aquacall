import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowsInLineHorizontal, CaretLeft, CaretRight, MagnifyingGlassMinus, MagnifyingGlassPlus, Pause, Play, Repeat, X } from '@phosphor-icons/react'
import { AudioEngine, type Monitor } from '../audio/engine'
import type { Analysis, Annotation, AnnotationType, Role, Speaker, TimeRange, Turn } from '../lib/api'

const ANN_TYPES: AnnotationType[] = ['positive', 'error', 'improvement', 'neutral']
import { ROLE_ES, ROLE_HEX, TYPE_HEX, TYPE_INK, fmtTime, parseTime } from '../lib/format'
import { TypeIcon } from './TypeIcon'
import { rangesForRole, silences, waitStretches } from '../lib/metrics'

export interface PlayerProps {
  /** Small, low-key line at the bottom of the card (talk-time shares). */
  footer?: React.ReactNode
  file: File
  analysis: Analysis
  peaks: number[][]
  annotations: Annotation[]
  selection: TimeRange | null
  onSelection: (r: TimeRange | null) => void
  activeAnnotationId: string | null
  onAnnotationClick: (id: string) => void
  allowSelection: boolean
  onEngine?: (e: AudioEngine | null) => void
  onQuickNote?: () => void
}

const RATES = [1, 1.25, 1.5, 2, 0.75]
const MAX_PX_PER_SEC = 400
const SKIP_CHOICES = [2, 3, 5, 10, 15, 30]
const SKIP_KEY = 'callreview.skipSeconds'
const SKIP_SILENCE_KEY = 'callreview.skipSilence'
// «Sin silencios»: jump over stretches where nobody speaks (neither agent nor customer)
// longer than SILENCE_MIN_MS, keeping SILENCE_KEEP_MS at each edge so cuts never clip a word.
const SILENCE_MIN_MS = 400
const SILENCE_KEEP_MS = 150

function loadSkip(): [number, number] {
  try {
    const v = JSON.parse(localStorage.getItem(SKIP_KEY) ?? '')
    if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && x > 0 && x <= 300)) return v as [number, number]
  } catch {
    /* default */
  }
  return [5, 5]
}
const SEL_COLOR = 'rgba(0, 174, 239, 0.16)'

export function speakerRole(s: Speaker | undefined): Role {
  return s?.confirmedRole ?? 'unknown'
}
export function turnRole(t: Turn, speakers: Speaker[]): Role {
  return t.roleOverride ?? speakerRole(speakers.find((s) => s.id === t.speakerId))
}

function isEditable(el: EventTarget | null) {
  const e = el as HTMLElement | null
  if (!e) return false
  return e.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName) || !!e.closest('dialog[open]')
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

export function Player(p: PlayerProps) {
  const waveRef = useRef<HTMLDivElement>(null)
  const iconStore = useRef<HTMLDivElement>(null)
  const engineRef = useRef<AudioEngine | null>(null)
  const syncing = useRef(false)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [now, setNow] = useState(0)
  const [rate, setRate] = useState(1)
  const [zoomPos, setZoomPos] = useState(0) // 0 = whole call; 100 = max zoom
  const [skipS, setSkipS] = useState<[number, number]>(loadSkip) // [back, forward] seconds
  const [skipMenu, setSkipMenu] = useState<0 | 1 | null>(null)
  const [loop, setLoop] = useState(false)
  const [skipSilence, setSkipSilence] = useState(() => localStorage.getItem(SKIP_SILENCE_KEY) === '1')
  const [monitor, setMonitorState] = useState<Monitor>('both')
  const [view, setView] = useState<[number, number]>([0, p.analysis.durationMs])
  const [notice, setNotice] = useState<string | null>(null)
  const [mediaDurationMs, setMediaDurationMs] = useState<number | null>(null)
  const durationMs = p.analysis.durationMs
  const dual = p.analysis.mode === 'dual_channel_candidate'

  // Latest props for event handlers registered once.
  const live = useRef(p)
  live.current = p
  const loopRef = useRef(loop)
  loopRef.current = loop
  const skipRef = useRef(skipS)
  skipRef.current = skipS
  const silenceGaps = useMemo(() => silences(p.analysis, SILENCE_MIN_MS + 2 * SILENCE_KEEP_MS), [p.analysis])
  const skipSilenceRef = useRef<typeof silenceGaps | null>(null)
  // Last silence jumped over while playing: shown under the waveform for a moment.
  const [skipped, setSkipped] = useState<{ startMs: number; ms: number } | null>(null)
  useEffect(() => {
    if (!skipped) return
    const id = window.setTimeout(() => setSkipped(null), 3000)
    return () => window.clearTimeout(id)
  }, [skipped])
  const silenceTotalMs = silenceGaps.reduce((n, g) => n + g.endMs - g.startMs, 0)
  skipSilenceRef.current = skipSilence ? silenceGaps : null

  const channelColors = useMemo(() => {
    if (!dual) return ['#8A99AD']
    return [0, 1].map((ch) => {
      const s = p.analysis.speakers.find((x) => x.physicalChannel === ch)
      return ROLE_HEX[speakerRole(s)]
    })
  }, [dual, p.analysis.speakers])

  // Create the engine once per file/peaks. Never recreated by notes or form edits.
  useEffect(() => {
    if (!waveRef.current) return
    const engine = new AudioEngine({
      container: waveRef.current,
      file: p.file,
      peaks: p.peaks,
      durationMs,
      dualChannel: dual,
      channelColors,
      height: dual ? 150 : 110,
    })
    engineRef.current = engine
    engine.onMediaDuration = setMediaDurationMs
    const unsubscribe = engine.subscribeMonitor((m) => {
      setMonitorState(m)
      if (engine.routingError) setNotice(engine.routingError)
    })
    if (engine.mediaDurationMs) setMediaDurationMs(engine.mediaDurationMs)
    const ws = engine.ws
    const computeView = () => {
      const width = ws.getWidth()
      const px = ws.options.minPxPerSec
      const total = Math.max(width, (durationMs / 1000) * px)
      const scroll = ws.getScroll()
      setView([(scroll / total) * durationMs, Math.min(durationMs, ((scroll + width) / total) * durationMs)])
    }
    ws.on('ready', () => {
      setReady(true)
      computeView()
    })
    ws.on('play', () => setPlaying(true))
    ws.on('pause', () => setPlaying(false))
    ws.on('finish', () => setPlaying(false))
    ws.on('scroll', (s, e) => setView([s * 1000, e * 1000]))
    ws.on('zoom', () => requestAnimationFrame(computeView))
    ws.on('resize', () => requestAnimationFrame(computeView))
    ws.on('error', () => setNotice('No se pudo reproducir el archivo en este navegador.'))

    // User drag on the waveform creates a new selection.
    const regions = engine.regions
    // Mouse model: left button = click or hold-and-drag to move through the
    // call (WaveSurfer dragToSeek). Right button (or Shift + left, for
    // trackpads) held and dragged = select a range for a new observation.
    const host = waveRef.current
    const msAt = (clientX: number) => {
      const rect = host.getBoundingClientRect()
      const width = ws.getWidth() || rect.width
      const total = Math.max(width, (durationMs / 1000) * ws.options.minPxPerSec)
      const x = clientX - rect.left + ws.getScroll()
      return Math.round(Math.min(durationMs, Math.max(0, (x / total) * durationMs)))
    }
    let selStart: number | null = null
    let selX = 0
    let selRaf = 0
    const emit = (clientX: number) => {
      if (selStart === null || Math.abs(clientX - selX) < 3) return
      const t = msAt(clientX)
      live.current.onSelection({ startMs: Math.min(selStart, t), endMs: Math.max(selStart, t) })
    }
    const onDown = (ev: PointerEvent) => {
      const selecting = ev.button === 2 || (ev.button === 0 && ev.shiftKey)
      if (!selecting || !live.current.allowSelection) return
      // Capture phase on the host: WaveSurfer (inside its shadow root) never sees it.
      ev.preventDefault()
      ev.stopPropagation()
      selStart = msAt(ev.clientX)
      selX = ev.clientX
      host.setPointerCapture(ev.pointerId)
    }
    const onMove = (ev: PointerEvent) => {
      if (selStart === null) return
      ev.stopPropagation()
      cancelAnimationFrame(selRaf)
      const x = ev.clientX
      selRaf = requestAnimationFrame(() => emit(x))
    }
    const onUp = (ev: PointerEvent) => {
      if (selStart === null) return
      ev.stopPropagation()
      cancelAnimationFrame(selRaf)
      emit(ev.clientX)
      selStart = null
      if (host.hasPointerCapture(ev.pointerId)) host.releasePointerCapture(ev.pointerId)
    }
    const noMenu = (ev: Event) => ev.preventDefault()
    host.addEventListener('pointerdown', onDown, true)
    host.addEventListener('pointermove', onMove, true)
    host.addEventListener('pointerup', onUp, true)
    host.addEventListener('contextmenu', noMenu)
    regions.on('region-created', (r) => {
      if (syncing.current) return
      const s = Math.round(r.start * 1000)
      const e = Math.round(r.end * 1000)
      r.remove()
      live.current.onSelection({ startMs: s, endMs: Math.max(e, s) })
    })
    regions.on('region-updated', (r) => {
      if (r.id === 'selection') live.current.onSelection({ startMs: Math.round(r.start * 1000), endMs: Math.round(r.end * 1000) })
    })
    regions.on('region-clicked', (r, ev) => {
      if (r.id === 'selection' || r.id.startsWith('sil-')) return
      ev.stopPropagation()
      live.current.onAnnotationClick(r.id)
    })

    // Visual clock + loop on requestAnimationFrame, reading the media clock.
    let raf = 0
    const tick = () => {
      let t = engine.currentMs()
      const gapsToSkip = skipSilenceRef.current
      if (gapsToSkip && engine.isPlaying()) {
        const g = gapsToSkip.find((x) => t >= x.startMs + SILENCE_KEEP_MS && t < x.endMs - SILENCE_KEEP_MS)
        if (g) {
          t = g.endMs - SILENCE_KEEP_MS
          engine.seekMs(t)
          setSkipped({ startMs: g.startMs, ms: g.endMs - g.startMs })
        }
      }
      setNow(t)
      const sel = live.current.selection
      if (loopRef.current && sel && sel.endMs > sel.startMs && engine.isPlaying() && t >= sel.endMs) engine.seekMs(sel.startMs)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    p.onEngine?.(engine)
    if (engine.routingError) setNotice(engine.routingError)
    return () => {
      host.removeEventListener('pointerdown', onDown, true)
      host.removeEventListener('pointermove', onMove, true)
      host.removeEventListener('pointerup', onUp, true)
      host.removeEventListener('contextmenu', noMenu)
      cancelAnimationFrame(selRaf)
      unsubscribe()
      cancelAnimationFrame(raf)
      p.onEngine?.(null)
      engine.destroy()
      engineRef.current = null
      setReady(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.file, p.peaks, durationMs, dual])

  // Recolor channels when roles change, without recreating the player.
  useEffect(() => {
    const e = engineRef.current
    if (!e || !ready || !dual) return
    e.ws.setOptions({ splitChannels: channelColors.map((c) => ({ waveColor: c, progressColor: c, overlay: false })) })
  }, [channelColors, ready, dual])

  // Sync regions (annotations + selection) from domain state.
  useEffect(() => {
    const e = engineRef.current
    if (!e || !ready) return
    syncing.current = true
    e.regions.clearRegions()
    const sorted = [...p.annotations].sort((a, b) => a.startMs - b.startMs)
    sorted.forEach((a, i) => {
      const active = a.annotationId === p.activeAnnotationId
      const label = document.createElement('span')
      label.className = 'region-label'
      // Inline styles: the label lives in WaveSurfer's shadow DOM, page CSS can't reach it.
      Object.assign(label.style, {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '3px',
        margin: '3px',
        padding: '2px 7px 2px 3px',
        borderRadius: '999px',
        fontSize: '12px',
        fontWeight: '700',
        lineHeight: '15px',
        color: TYPE_INK[a.type],
        fontFamily: 'inherit',
        background: TYPE_HEX[a.type],
        boxShadow: '0 0 0 1.5px #fff, 0 1px 3px rgba(23, 37, 54, 0.3)',
      })
      // Same Phosphor icon as the list (pre-rendered in a hidden store) + number.
      label.innerHTML = iconStore.current?.querySelector(`[data-type="${a.type}"]`)?.innerHTML ?? ''
      label.querySelector('svg')?.setAttribute('style', 'width:15px;height:15px;flex:none')
      label.append(String(i + 1))
      e.regions.addRegion({
        id: a.annotationId,
        start: a.startMs / 1000,
        end: a.kind === 'point' ? undefined : a.endMs / 1000,
        color: hexA(TYPE_HEX[a.type], active ? 0.32 : 0.14),
        content: label,
        drag: false,
        resize: false,
      })
    })
    // «Sin silencios» on: every silence that will be skipped, hatched, with its length.
    if (skipSilence) {
      silenceGaps.forEach((g, i) => {
        const label = document.createElement('span')
        Object.assign(label.style, {
          display: 'inline-block',
          margin: '3px',
          padding: '1px 5px',
          borderRadius: '4px',
          fontSize: '11px',
          fontWeight: '700',
          lineHeight: '14px',
          color: '#3d4b5c',
          background: 'rgba(255, 255, 255, 0.9)',
          fontFamily: 'inherit',
          whiteSpace: 'nowrap',
        })
        label.textContent = fmtSecs(g.endMs - g.startMs)
        const r = e.regions.addRegion({
          id: `sil-${i}`,
          start: g.startMs / 1000,
          end: g.endMs / 1000,
          color: 'rgba(138, 153, 173, 0.10)',
          content: g.endMs - g.startMs >= 1500 ? label : undefined,
          drag: false,
          resize: false,
        })
        const el = (r as unknown as { element?: HTMLElement }).element
        if (el) {
          el.style.backgroundImage = 'repeating-linear-gradient(-45deg, rgba(138, 153, 173, 0.45) 0 2px, transparent 2px 7px)'
          el.style.borderLeft = el.style.borderRight = '1px solid rgba(138, 153, 173, 0.7)'
          el.title = `Silencio de ${fmtSecs(g.endMs - g.startMs)} (${fmtTime(g.startMs)}–${fmtTime(g.endMs)})`
          // Display only: clicks and drags go through to the waveform (seek/scrub).
          el.style.pointerEvents = 'none'
        }
      })
    }
    if (p.selection) {
      e.regions.addRegion({
        id: 'selection',
        start: p.selection.startMs / 1000,
        end: p.selection.endMs > p.selection.startMs ? p.selection.endMs / 1000 : undefined,
        color: SEL_COLOR,
        drag: false, // dragging inside moves the playhead; edges still resize
        resize: p.allowSelection,
      })
    }
    syncing.current = false
  }, [p.annotations, p.selection, p.activeAnnotationId, ready, p.allowSelection, skipSilence, silenceGaps])

  const engine = engineRef.current

  const changeRate = (r: number) => {
    setRate(r)
    engineRef.current?.setRate(r)
  }
  // Continuous zoom: slider position → px/s on a log scale from "whole call" to max.
  const zoomRaf = useRef(0)
  const changeZoom = (pos: number) => {
    setZoomPos(pos)
    cancelAnimationFrame(zoomRaf.current)
    zoomRaf.current = requestAnimationFrame(() => {
      const e = engineRef.current
      if (!e) return
      const width = e.ws.getWidth() || 1
      const fit = width / (durationMs / 1000)
      const px = pos <= 0 || fit >= MAX_PX_PER_SEC ? 0 : fit * Math.pow(MAX_PX_PER_SEC / fit, pos / 100)
      const anchor = p.selection?.startMs ?? e.currentMs()
      e.zoom(px)
      // Keep the selection/playhead centred while zooming.
      if (px > 0) requestAnimationFrame(() => e.ws.setScrollTime(Math.max(0, anchor / 1000 - width / px / 2)))
    })
  }

  const setSkip = (dir: 0 | 1, seconds: number) => {
    const v: [number, number] = [...skipS]
    v[dir] = Math.min(300, Math.max(1, Math.round(seconds)))
    setSkipS(v)
    localStorage.setItem(SKIP_KEY, JSON.stringify(v))
  }

  // Tell the engine where each physical channel actually speaks (solo gate).
  useEffect(() => {
    const e = engineRef.current
    if (!e || !dual) return
    const by: [TimeRange[], TimeRange[]] = [[], []]
    for (const t of p.analysis.turns) {
      const ch = p.analysis.speakers.find((x) => x.id === t.speakerId)?.physicalChannel
      if (ch === 0 || ch === 1) by[ch].push({ startMs: t.startMs, endMs: t.endMs })
    }
    e.setChannelTurns(by)
  }, [p.analysis, dual, ready])

  const quickNote = useCallback(() => {
    const e = engineRef.current
    if (!e) return
    const end = e.currentMs()
    live.current.onSelection({ startMs: Math.max(0, end - 5000), endMs: Math.max(end, 1) })
    live.current.onQuickNote?.()
  }, [])

  // Keyboard shortcuts (biblia §04), ignored inside editable fields/dialogs.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (isEditable(ev.target) || ev.metaKey || ev.ctrlKey || ev.altKey) return
      // The workspace stays mounted (hidden) on other pages: no shortcuts there.
      if (!waveRef.current?.offsetParent) return
      const e = engineRef.current
      if (!e) return
      if (ev.code === 'Space') {
        ev.preventDefault()
        void e.toggle()
      } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
        ev.preventDefault()
        const back = ev.key === 'ArrowLeft'
        e.skip((back ? -1 : 1) * skipRef.current[back ? 0 : 1] * 1000 * (ev.shiftKey ? 2 : 1))
      } else if ((ev.key === 'm' || ev.key === 'M') && live.current.allowSelection) {
        ev.preventDefault()
        quickNote()
      } else if (ev.key === 'l' || ev.key === 'L') {
        if (live.current.selection) setLoop((v) => !v)
      } else if (ev.key === 'Escape') {
        live.current.onSelection(null)
        setLoop(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [quickNote])

  const sel = p.selection
  const selRange = sel && sel.endMs > sel.startMs

  return (
    <section className="player" aria-label="Reproductor y línea temporal" data-media-duration-ms={mediaDurationMs ?? undefined} data-audio-mode={p.analysis.mode}>
      <div className="wave-wrap">
        {dual && monitor !== 'both' && (
          <div className="channel-tags" aria-hidden>
            {/* The channel not being listened to fades out. */}
            <div className="channel muted-ch" style={{ top: monitor === 0 ? '50%' : 0 }} />
          </div>
        )}
        <div ref={waveRef} className="wave" title="Arrastra para moverte · clic derecho y arrastra para seleccionar un tramo" />
        <div hidden ref={iconStore}>
          {ANN_TYPES.map((t) => (
            <span key={t} data-type={t}>
              <TypeIcon type={t} />
            </span>
          ))}
        </div>
        {!ready && <div className="wave-loading">Cargando audio…</div>}
      </div>

      <Lanes analysis={p.analysis} view={view} now={now} onSeek={(ms) => engineRef.current?.seekMs(ms)} />

      <div className="transport" role="toolbar" aria-label="Controles de reproducción">
        <span className="time tabular" aria-live="off">
          <strong>{fmtTime(now, true)}</strong> / {fmtTime(durationMs)}
        </span>
        <div className="transport-center">
          {([0, 1] as const).map((dir) => {
            const n = skipS[dir]
            const btn = (
              <button
                key={dir}
                className="skip"
                onClick={() => engine?.skip((dir === 0 ? -1 : 1) * n * 1000)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setSkipMenu(dir)
                }}
                aria-label={`${dir === 0 ? 'Retroceder' : 'Avanzar'} ${n} segundos`}
                title={`${dir === 0 ? 'Retroceder' : 'Avanzar'} ${n} s · clic derecho para cambiar`}
              >
                {dir === 0 && <CaretLeft weight="bold" aria-hidden />}
                <span className="skip-n tabular">{n}</span>
                {dir === 1 && <CaretRight weight="bold" aria-hidden />}
              </button>
            )
            const menu = skipMenu === dir && <SkipMenu key={`m${dir}`} dir={dir} value={n} onPick={(v) => setSkip(dir, v)} onClose={() => setSkipMenu(null)} />
            const play = (
              <button key="play" className="play" onClick={() => void engine?.toggle()} disabled={!ready} aria-label={playing ? 'Pausar' : 'Reproducir'} title="Espacio">
                {playing ? <Pause weight="fill" aria-hidden /> : <Play weight="fill" aria-hidden />}
              </button>
            )
            return dir === 0 ? (
              <span key={dir} className="skip-wrap">
                {btn}
                {menu}
              </span>
            ) : (
              <span key={dir} className="skip-wrap">
                {play}
                {btn}
                {menu}
              </span>
            )
          })}
        </div>
        <div className="transport-corner">
          <button
            className="rate tabular"
            onClick={() => changeRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])}
            title="Velocidad (clic para cambiar)"
            aria-label={`Velocidad ${rate}×`}
          >
            {rate}×
          </button>
          <label className="zoom" title="Zoom de la onda">
            <MagnifyingGlassMinus aria-hidden />
            <input type="range" min={0} max={100} step={1} value={zoomPos} onChange={(e) => changeZoom(Number(e.target.value))} aria-label="Zoom de la onda" />
            <MagnifyingGlassPlus aria-hidden />
          </label>
        </div>
      </div>

      {sel && (
        <SelectionBar
          selection={sel}
          durationMs={durationMs}
          editable={p.allowSelection}
          loop={loop}
          onLoop={() => setLoop((v) => !v)}
          onPlay={() => void engine?.playRange(sel.startMs, selRange ? sel.endMs : Math.min(durationMs, sel.startMs + 3000))}
          onChange={p.onSelection}
        />
      )}
      {mediaDurationMs !== null && Math.abs(mediaDurationMs - durationMs) > 150 && (
        <p className="notice warn" role="alert">
          El navegador reproduce {fmtTime(mediaDurationMs, true)} y el análisis mide {fmtTime(durationMs, true)} (diferencia {Math.abs(mediaDurationMs - durationMs)} ms). Las
          marcas de tiempo pueden no coincidir exactamente con lo que se oye: verifica escuchando antes de usar una evidencia.
        </p>
      )}
      {notice && (
        <p className="notice warn" role="status">
          {notice}
        </p>
      )}
      <div className="player-foot">
        {p.footer}
          <div className="silence-ctl">
            <span className="skip-note small tabular" role="status" aria-live="polite">
              {skipped && (
                <span key={skipped.startMs} className="skip-toast">
                  <span className="wait-swatch" aria-hidden /> Silencio de {fmtSecs(skipped.ms)} saltado · {fmtTime(skipped.startMs)}
                </span>
              )}
            </span>
            <span className="muted small tabular">
              {silenceGaps.length === 0
                ? 'No hay tramos en los que no hable nadie'
                : `${silenceGaps.length} ${silenceGaps.length === 1 ? 'silencio' : 'silencios'} · ${fmtSecs(silenceTotalMs)} en total`}
            </span>
            <button
              className="skip-silence"
              aria-pressed={skipSilence && silenceGaps.length > 0}
              disabled={silenceGaps.length === 0}
              onClick={() => {
                const v = !skipSilence
                setSkipSilence(v)
                localStorage.setItem(SKIP_SILENCE_KEY, v ? '1' : '0')
              }}
              title="Al reproducir, omite los tramos en los que no habla nadie (ni el gestor ni el cliente)"
            >
              <ArrowsInLineHorizontal weight={skipSilence ? 'bold' : 'regular'} aria-hidden /> Sin silencios
            </button>
          </div>
      </div>
    </section>
  )
}

function fmtSecs(ms: number) {
  return `${(ms / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} s`
}

function SelectionBar(props: {
  selection: TimeRange
  durationMs: number
  editable: boolean
  loop: boolean
  onLoop: () => void
  onPlay: () => void
  onChange: (r: TimeRange | null) => void
}) {
  const { selection: s } = props
  const [start, setStart] = useState(fmtTime(s.startMs, true))
  const [end, setEnd] = useState(fmtTime(s.endMs, true))
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    setStart(fmtTime(s.startMs, true))
    setEnd(fmtTime(s.endMs, true))
    setErr(null)
  }, [s.startMs, s.endMs])
  const commit = () => {
    const a = parseTime(start)
    const b = parseTime(end)
    if (a === null || b === null) return setErr('Formato mm:ss.mmm')
    if (b < a) return setErr('El fin debe ser posterior al inicio')
    if (b > props.durationMs) return setErr('Supera la duración')
    setErr(null)
    props.onChange({ startMs: a, endMs: b })
  }
  return (
    // Same colour as the selected region on the waveform: this bar *is* that selection.
    <div className="selection-bar" role="group" aria-label="Selección actual" style={{ background: SEL_COLOR }}>
      {props.editable ? (
        <span className="sel-range">
          <input
            className="time-input tabular"
            aria-label="Inicio"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
          <span aria-hidden>–</span>
          <input
            className="time-input tabular"
            aria-label="Fin"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
        </span>
      ) : (
        <span className="tabular">
          {fmtTime(s.startMs, true)} – {fmtTime(s.endMs, true)}
        </span>
      )}
      <span className="sel-len tabular">{((s.endMs - s.startMs) / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} s</span>
      <span className="grow" />
      <button className="sel-btn" onClick={props.onPlay}>
        <Play weight="fill" aria-hidden /> Escuchar
      </button>
      <button className="sel-btn" aria-pressed={props.loop} onClick={props.onLoop} title="L">
        <Repeat aria-hidden /> Repetir
      </button>
      {props.editable && (
        <button className="sel-btn sel-close" onClick={() => props.onChange(null)} title="Esc" aria-label="Quitar selección">
          <X aria-hidden />
        </button>
      )}
      {err && <span className="error small">{err}</span>}
    </div>
  )
}

function SkipMenu({ dir, value, onPick, onClose }: { dir: 0 | 1; value: number; onPick: (s: number) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const off = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('pointerdown', off)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', off)
      document.removeEventListener('keydown', esc)
    }
  }, [onClose])
  return (
    <div ref={ref} className="skip-menu" role="dialog" aria-label={dir === 0 ? 'Segundos al retroceder' : 'Segundos al avanzar'}>
      <div className="skip-choices">
        {SKIP_CHOICES.map((c) => (
          <button
            key={c}
            aria-pressed={c === value}
            onClick={() => {
              onPick(c)
              onClose()
            }}
          >
            {c} s
          </button>
        ))}
      </div>
      <label className="small">
        Otro:{' '}
        <input
          type="number"
          min={1}
          max={300}
          defaultValue={value}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const v = Number((e.target as HTMLInputElement).value)
              if (v > 0) onPick(v)
              onClose()
            }
          }}
        />{' '}
        s
      </label>
    </div>
  )
}

function Lanes({ analysis, view, now, onSeek }: { analysis: Analysis; view: [number, number]; now: number; onSeek: (ms: number) => void }) {
  const [v0, v1] = view
  const span = Math.max(1, v1 - v0)
  const speakers = analysis.speakers
  const wait = waitStretches(rangesForRole(analysis, 'agent'), rangesForRole(analysis, 'customer'))
  const lanes = speakers.filter((s) => analysis.turns.some((t) => t.speakerId === s.id) || s.id.startsWith('M-'))
  const ticks = useMemo(() => {
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].map((x) => x * 1000)
    const step = steps.find((st) => span / st <= 10) ?? 600_000
    const out: number[] = []
    for (let t = Math.ceil(v0 / step) * step; t <= v1; t += step) out.push(t)
    return out
  }, [v0, v1, span])
  const x = (ms: number) => `${((ms - v0) / span) * 100}%`
  return (
    <div className="lanes">
      <div className="lane axis" aria-hidden>
        <div className="lane-track">
          {ticks.map((t) => (
            <span key={t} className="tick tabular" style={{ left: x(t), transform: t <= v0 ? 'none' : undefined }}>
              {fmtTime(t)}
            </span>
          ))}
        </div>
      </div>
      {lanes.map((s) => {
        const proposed = !s.confirmedRole && s.proposedRole !== 'unknown'
        return (
          <div className="lane" key={s.id}>
            <div className="lane-track">
              {analysis.turns
                .filter((t) => t.speakerId === s.id && t.endMs > v0 && t.startMs < v1)
                .map((t, i) => {
                  const r = turnRole(t, speakers)
                  return (
                    <button
                      key={`${t.startMs}-${i}`}
                      className={`turn ${proposed ? 'proposed' : ''}`}
                      style={{ left: x(Math.max(v0, t.startMs)), width: `${((Math.min(v1, t.endMs) - Math.max(v0, t.startMs)) / span) * 100}%`, background: ROLE_HEX[r] }}
                      onClick={() => onSeek(t.startMs)}
                      aria-label={`Turno de ${ROLE_ES[r]} ${fmtTime(t.startMs)} a ${fmtTime(t.endMs)}`}
                      title={`${fmtTime(t.startMs)}–${fmtTime(t.endMs)}`}
                    />
                  )
                })}
              {/* Customer waiting (nobody speaks > 3 s), drawn on the agent's lane. */}
              {s.confirmedRole === 'agent' &&
                wait
                  .filter((w) => w.endMs > v0 && w.startMs < v1)
                  .map((w) => (
                    <span
                      key={`w${w.startMs}`}
                      className="wait"
                      style={{ left: x(Math.max(v0, w.startMs)), width: `${((Math.min(v1, w.endMs) - Math.max(v0, w.startMs)) / span) * 100}%` }}
                      title={`Espera del cliente ${fmtTime(w.startMs)}–${fmtTime(w.endMs)}`}
                    />
                  ))}
              {now >= v0 && now <= v1 && <span className="lane-cursor" style={{ left: x(now) }} />}
            </div>
          </div>
        )
      })}
      {lanes.length === 0 && (
        <div className="lane">
          <div className="lane-track empty muted small">Sin turnos marcados.</div>
        </div>
      )}
    </div>
  )
}
