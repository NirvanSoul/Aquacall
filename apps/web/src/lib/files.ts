// Where the supervisor's audio lives, so it does not have to be picked again.
//
// - In memory (this tab): fingerprint → File.
// - Across visits (ADR-010): fingerprint → FileSystemFileHandle in IndexedDB.
//   A handle is a reference to the file on disk (like its path), never the
//   audio bytes; the audio itself is never stored by the browser app. Reading
//   it again needs the browser's permission and the SHA-256 must still match.
//   «Borrar datos locales» forgets every handle.
// Supported in Chrome and Edge (File System Access API). Elsewhere (Brave by
// default, Safari, Firefox) only the in-memory map is used.

import { hostedDemo, sha256File } from './api'

const byFingerprint = new Map<string, File>()

export function rememberFile(fingerprint: string, file: File) {
  byFingerprint.set(fingerprint, file)
}
export function fileFor(fingerprint: string): File | undefined {
  return byFingerprint.get(fingerprint)
}
export function forgetAllFiles() {
  byFingerprint.clear()
  void withStore('readwrite', (s) => s.clear()).catch(() => {})
}

export const ACCEPT = '.mp3,.wav,audio/mpeg,audio/wav,audio/x-wav'
// Buffered Netlify Functions have a 6 MB limit including base64 transport.
export const MAX_BYTES = (hostedDemo ? 4.25 : 100) * 1024 * 1024

// ---- File System Access API (typed locally: not in every TS DOM lib) ------

type PermissionMode = { mode: 'read' }
export interface AudioHandle {
  kind: 'file'
  name: string
  getFile(): Promise<File>
  queryPermission?(d: PermissionMode): Promise<PermissionState>
  requestPermission?(d: PermissionMode): Promise<PermissionState>
}
type Picker = (o: {
  multiple?: boolean
  id?: string
  types?: { description: string; accept: Record<string, string[]> }[]
}) => Promise<AudioHandle[]>

function picker(): Picker | undefined {
  const w = window as unknown as { showOpenFilePicker?: Picker }
  return typeof w.showOpenFilePicker === 'function' ? w.showOpenFilePicker.bind(window) : undefined
}

/** True when the browser can remember where a file is (Chrome/Edge). */
export const canRememberLocation = () => !!picker()

/** Opens the system picker and returns the files with their handles, or null
 *  when the browser has no picker (use the <input type=file> instead). An
 *  empty array means the user cancelled. */
export async function pickAudio(multiple: boolean): Promise<{ file: File; handle: AudioHandle }[] | null> {
  const open = picker()
  if (!open) return null
  try {
    const handles = await open({
      multiple,
      id: 'aquacall-audio',
      types: [{ description: 'Audio (MP3 o WAV)', accept: { 'audio/mpeg': ['.mp3'], 'audio/wav': ['.wav'] } }],
    })
    return Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })))
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return []
    throw e
  }
}

/** Handles of dropped files. Must be called synchronously inside the drop
 *  event (the DataTransfer is emptied afterwards). */
export function droppedHandles(dt: DataTransfer): Promise<(AudioHandle | null)[]> {
  const items = Array.from(dt.items).filter((i) => i.kind === 'file')
  return Promise.all(
    items.map((i) => {
      const get = (i as unknown as { getAsFileSystemHandle?: () => Promise<AudioHandle | null> }).getAsFileSystemHandle
      return get ? get.call(i).catch(() => null) : Promise.resolve(null)
    }),
  )
}

// ---- IndexedDB store: fingerprint → handle --------------------------------

const DB = 'aquacall'
const STORE = 'audioHandles'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

export function rememberHandle(fingerprint: string, handle: AudioHandle | null | undefined) {
  if (!handle || handle.kind !== 'file') return
  void withStore('readwrite', (s) => s.put(handle, fingerprint)).catch(() => {})
}
function forgetHandle(fingerprint: string) {
  void withStore('readwrite', (s) => s.delete(fingerprint)).catch(() => {})
}

/** What we know about the audio of a recording from a previous visit. */
export type Remembered =
  | { kind: 'ready'; file: File }
  | { kind: 'ask'; name: string; open: () => Promise<File | 'mismatch' | 'missing' | 'denied'> }
  | { kind: 'none' }

/** Reads a file through its handle and checks it is still the audited one. */
async function readChecked(fingerprint: string, handle: AudioHandle): Promise<File | 'mismatch' | 'missing'> {
  let file: File
  try {
    file = await handle.getFile()
  } catch {
    return 'missing' // moved, renamed or deleted
  }
  if ((await sha256File(file)) !== fingerprint) return 'mismatch'
  rememberFile(fingerprint, file)
  return file
}

/**
 * Looks for the recording where the supervisor opened it before. If the
 * browser still has permission it is read straight away; otherwise the
 * caller shows a one-click «Abrir» (permission prompts need a user gesture).
 */
export async function recallFile(fingerprint: string): Promise<Remembered> {
  const inMemory = fileFor(fingerprint)
  if (inMemory) return { kind: 'ready', file: inMemory }
  let handle: AudioHandle | undefined
  try {
    handle = await withStore<AudioHandle | undefined>('readonly', (s) => s.get(fingerprint))
  } catch {
    return { kind: 'none' }
  }
  if (!handle) return { kind: 'none' }
  const h = handle
  const permission = (await h.queryPermission?.({ mode: 'read' }).catch(() => 'prompt' as const)) ?? 'granted'
  if (permission === 'granted') {
    const r = await readChecked(fingerprint, h)
    if (typeof r !== 'string') return { kind: 'ready', file: r }
    if (r === 'mismatch') forgetHandle(fingerprint)
    return { kind: 'none' }
  }
  return {
    kind: 'ask',
    name: h.name,
    open: async () => {
      const p = (await h.requestPermission?.({ mode: 'read' }).catch(() => 'denied' as const)) ?? 'granted'
      if (p !== 'granted') return 'denied'
      const r = await readChecked(fingerprint, h)
      if (r === 'mismatch' || r === 'missing') forgetHandle(fingerprint)
      return r
    },
  }
}
