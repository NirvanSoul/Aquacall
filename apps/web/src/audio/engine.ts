// AudioEngine adapter (biblia §02 «Playback»): ONE <audio> element is the
// clock; WaveSurfer only renders precomputed peaks and regions on top of it.
// Channel solo uses native Web Audio routing on the same element — never two
// players. Timestamps are always ms on the original timeline; playback rate,
// zoom or loop never change them.

import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'

export type Monitor = 'both' | 0 | 1

/** Speech ranges per physical channel (ms), used to gate crosstalk in solo. */
export type ChannelTurns = [{ startMs: number; endMs: number }[], { startMs: number; endMs: number }[]]

// Solo gate: outside the soloed speaker's own turns the channel drops ~24 dB,
// so voice leaking from the other side (crosstalk) is no longer heard. Never a
// hard mute: quiet speech the detector missed stays faintly audible.
const GATE_FLOOR = 0.06
const GATE_PAD_MS = 200

export interface EngineOptions {
  container: HTMLElement
  file: File
  peaks: number[][]
  durationMs: number
  /** Physically independent channels → split display + solo allowed. */
  dualChannel: boolean
  channelColors: string[]
  height: number
}

export class AudioEngine {
  readonly media: HTMLAudioElement
  readonly ws: WaveSurfer
  readonly regions: ReturnType<typeof RegionsPlugin.create>
  private url: string
  private ctx?: AudioContext
  private routeGains?: { ll: GainNode; lr: GainNode; rl: GainNode; rr: GainNode }
  private gates?: [GainNode, GainNode]
  private gateTimer?: number
  private channelTurns: ChannelTurns = [[], []]
  private monitor: Monitor = 'both'
  private monitorListeners = new Set<(m: Monitor) => void>()
  readonly dualChannel: boolean
  readonly durationMs: number
  routingError?: string
  /** Duration as decoded by the browser (may differ from the server for some MP3s). */
  mediaDurationMs?: number
  onMediaDuration?: (ms: number) => void

  constructor(o: EngineOptions) {
    this.url = URL.createObjectURL(o.file)
    this.media = new Audio()
    this.media.preload = 'auto'
    this.media.src = this.url
    this.media.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(this.media.duration)) {
        this.mediaDurationMs = Math.round(this.media.duration * 1000)
        this.onMediaDuration?.(this.mediaDurationMs)
      }
    })
    this.dualChannel = o.dualChannel
    this.durationMs = o.durationMs
    this.regions = RegionsPlugin.create()
    const channels = o.dualChannel ? o.peaks : [o.peaks[0]]
    this.ws = WaveSurfer.create({
      container: o.container,
      media: this.media,
      peaks: channels,
      duration: o.durationMs / 1000,
      height: o.dualChannel ? Math.round(o.height / 2) : o.height,
      splitChannels: o.dualChannel
        ? o.channelColors.map((c) => ({ waveColor: c, progressColor: c, overlay: false }))
        : undefined,
      waveColor: o.channelColors[0],
      progressColor: o.channelColors[0],
      cursorColor: '#172536',
      cursorWidth: 2,
      normalize: true,
      minPxPerSec: 0,
      fillParent: true,
      autoScroll: true,
      autoCenter: false,
      dragToSeek: true, // left button: click or hold and drag to move through the call
      hideScrollbar: false,
      plugins: [this.regions],
    })
  }

  /** Must be called from a user gesture (play click/keypress). */
  private ensureRouting() {
    if (!this.dualChannel || this.ctx || this.routingError) return
    try {
      const ctx = new AudioContext()
      const src = ctx.createMediaElementSource(this.media)
      const split = ctx.createChannelSplitter(2)
      const merge = ctx.createChannelMerger(2)
      const g = () => ctx.createGain()
      const r = { ll: g(), lr: g(), rl: g(), rr: g() }
      const gates: [GainNode, GainNode] = [g(), g()]
      src.connect(split)
      split.connect(gates[0], 0)
      split.connect(gates[1], 1)
      gates[0].connect(r.ll).connect(merge, 0, 0)
      gates[0].connect(r.lr).connect(merge, 0, 1)
      gates[1].connect(r.rl).connect(merge, 0, 0)
      gates[1].connect(r.rr).connect(merge, 0, 1)
      merge.connect(ctx.destination)
      this.ctx = ctx
      this.routeGains = r
      this.gates = gates
      this.applyMonitor(true)
    } catch {
      this.routingError = 'Este navegador no permite escuchar los canales por separado; se reproduce la mezcla.'
    }
  }

  private applyMonitor(immediate = false) {
    const r = this.routeGains
    if (!r || !this.ctx) return
    // both: L→L, R→R. solo c: channel c to both ears (no volume boost).
    const target =
      this.monitor === 'both'
        ? { ll: 1, lr: 0, rl: 0, rr: 1 }
        : this.monitor === 0
          ? { ll: 1, lr: 1, rl: 0, rr: 0 }
          : { ll: 0, lr: 0, rl: 1, rr: 1 }
    const t = this.ctx.currentTime
    for (const k of ['ll', 'lr', 'rl', 'rr'] as const) {
      const p = r[k].gain
      if (immediate) p.value = target[k]
      else p.setTargetAtTime(target[k], t, 0.015) // short ramp, no clicks
    }
  }

  setMonitor(m: Monitor) {
    if (!this.dualChannel) return
    this.monitor = m
    this.ensureRouting()
    this.applyMonitor()
    window.clearInterval(this.gateTimer)
    this.gateTimer = undefined
    if (m !== 'both' && this.gates) this.gateTimer = window.setInterval(() => this.updateGate(), 30)
    this.updateGate(true)
    this.monitorListeners.forEach((fn) => fn(m))
  }

  /** Notified whenever the monitor changes (player, legend, role samples). */
  subscribeMonitor(fn: (m: Monitor) => void): () => void {
    this.monitorListeners.add(fn)
    return () => this.monitorListeners.delete(fn)
  }

  setChannelTurns(t: ChannelTurns) {
    this.channelTurns = t
    this.updateGate()
  }

  private updateGate(immediate = false) {
    if (!this.gates || !this.ctx) return
    let target = [1, 1]
    if (this.monitor !== 'both') {
      const c = this.monitor
      // Look slightly ahead so the gate is open when speech starts.
      const t = this.currentMs() + 60
      const ranges = this.channelTurns[c]
      const speaking = ranges.length === 0 || ranges.some((r) => t >= r.startMs - GATE_PAD_MS && t < r.endMs + GATE_PAD_MS)
      target = c === 0 ? [speaking ? 1 : GATE_FLOOR, 1] : [1, speaking ? 1 : GATE_FLOOR]
    }
    const now = this.ctx.currentTime
    this.gates.forEach((gn, i) => {
      if (immediate) gn.gain.value = target[i]
      else if (Math.abs(gn.gain.value - target[i]) > 0.001) gn.gain.setTargetAtTime(target[i], now, 0.02)
    })
  }

  getMonitor() {
    return this.monitor
  }

  async play() {
    this.ensureRouting()
    if (this.ctx?.state === 'suspended') await this.ctx.resume()
    await this.ws.play()
  }
  pause() {
    this.ws.pause()
  }
  async toggle() {
    if (this.ws.isPlaying()) this.pause()
    else await this.play()
  }
  /** Notified with true/false when playback starts or stops. Returns unsubscribe. */
  subscribePlaying(fn: (playing: boolean) => void): () => void {
    const offs = [this.ws.on('play', () => fn(true)), this.ws.on('pause', () => fn(false)), this.ws.on('finish', () => fn(false))]
    return () => offs.forEach((off) => off())
  }
  isPlaying() {
    return this.ws.isPlaying()
  }
  /** Current position from the media clock, in ms. */
  currentMs() {
    return Math.round(this.media.currentTime * 1000)
  }
  seekMs(ms: number) {
    this.ws.setTime(Math.min(Math.max(0, ms), this.durationMs) / 1000)
  }
  skip(deltaMs: number) {
    this.seekMs(this.currentMs() + deltaMs)
  }
  /** Play [start, end) once and stop (pause) at end. */
  async playRange(startMs: number, endMs: number) {
    this.ensureRouting()
    if (this.ctx?.state === 'suspended') await this.ctx.resume()
    await this.ws.play(startMs / 1000, endMs / 1000)
  }
  setRate(rate: number) {
    this.ws.setPlaybackRate(rate, true)
  }
  zoom(pxPerSec: number) {
    this.ws.zoom(pxPerSec)
  }

  destroy() {
    window.clearInterval(this.gateTimer)
    try {
      this.ws.destroy()
    } catch {
      /* already destroyed */
    }
    this.media.pause()
    this.media.removeAttribute('src')
    this.media.load()
    void this.ctx?.close()
    URL.revokeObjectURL(this.url)
  }
}
