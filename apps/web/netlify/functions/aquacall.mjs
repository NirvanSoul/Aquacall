// A short-lived Axum request operates on an isolated SQLite copy. Publish all
// its writes together only if no concurrent request has replaced that copy.
import { getStore } from '@netlify/blobs'
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, chmod, copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const config = { path: '/api/v1/*' }

function failure(status, code, message) {
  return Response.json({ code, message }, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function run(binary, dataDir, args, body) {
  const child = spawn(binary, ['--oneshot', ...args], {
    env: { CALLREVIEW_DATA_DIR: dataDir, CALLREVIEW_ROOT: dataDir, TOKIO_WORKER_THREADS: '1' },
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 45_000,
  })
  const output = []
  child.stdout.on('data', chunk => output.push(chunk))
  const finished = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(new Error('API process exited with code ' + code)))
    child.stdin.on('error', reject)
  })
  child.stdin.end(body)
  await finished
  const buffer = Buffer.concat(output)
  const newline = buffer.indexOf(10)
  const { status, headers } = JSON.parse(buffer.toString('utf8', 0, newline))
  return new Response(status === 204 ? null : buffer.subarray(newline + 1), { status, headers })
}

export async function handle(request, store, binary, key) {
  const url = new URL(request.url)
  const path = url.pathname
  if (!path.startsWith('/api/v1/')) return failure(404, 'not_found', 'Ruta desconocida.')
  if (request.method !== 'GET' && request.headers.get('origin') !== url.origin) {
    return failure(403, 'origin', 'Origen no permitido.')
  }
  if (path === '/api/v1/local-data') return failure(403, 'forbidden', 'El borrado general está desactivado en la demo compartida.')
  const body = Buffer.from(await request.arrayBuffer())
  if (body.length > 4.4 * 1024 * 1024) return failure(413, 'too_large', 'El archivo supera el límite de la demo alojada.')
  const dir = await mkdtemp(join(tmpdir(), 'aquacall-'))
  try {
    const db = join(dir, 'callreview.sqlite3')
    const previous = await store.getWithMetadata(key, { type: 'arrayBuffer' })
    const before = previous && Buffer.from(previous.data)
    if (before) await writeFile(db, before)
    const result = await run(binary, dir, [
      request.method, path + url.search, request.headers.get('x-demo-actor') ?? 'supervisor:Supervisor demo',
      request.headers.get('content-type') ?? 'application/json',
    ], body)
    if (!result.ok) return result
    const after = await readFile(db)
    if (!before?.equals(after)) {
      // The first GET can build an empty DB without needing to create a blob.
      if (!previous && request.method === 'GET') return result
      const condition = previous ? { onlyIfMatch: previous.etag } : { onlyIfNew: true }
      const { modified } = await store.set(key, new Blob([after]), condition)
      if (!modified) return failure(409, 'revision_conflict', 'Otra pestaña ha guardado cambios. Recarga y vuelve a intentarlo.')
    }
    return result
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// included_files may land relative to the base directory or to the repo root,
// and the zip may drop the executable bit: find the binary and make it runnable.
let binaryPath
async function apiBinary() {
  if (binaryPath) return binaryPath
  const name = 'api-' + process.arch
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    join(process.cwd(), 'netlify-bin', name),
    join(process.cwd(), 'apps', 'web', 'netlify-bin', name),
    join(here, 'netlify-bin', name),
    join(here, '..', '..', 'netlify-bin', name),
  ]
  for (const candidate of candidates) {
    try { await access(candidate, constants.R_OK) } catch { continue }
    try {
      await access(candidate, constants.X_OK)
      binaryPath = candidate
    } catch {
      const copy = join(tmpdir(), name)
      await copyFile(candidate, copy)
      await chmod(copy, 0o755)
      binaryPath = copy
    }
    return binaryPath
  }
  throw new Error('API binary ' + name + ' not found in ' + candidates.join(', '))
}

export default async function aquacall(request) {
  try {
    const store = getStore({ name: 'aquacall-demo', consistency: 'strong' })
    return await handle(request, store, await apiBinary(), 'trial.sqlite3')
  } catch (error) {
    // Only the technical cause reaches the function log, never request data.
    console.error('aquacall function failed:', error?.message ?? error)
    return failure(503, 'unavailable', 'El servidor de pruebas no ha podido completar la operación. Vuelve a intentarlo.')
  }
}
