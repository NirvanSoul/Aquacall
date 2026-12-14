import { expect, test, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureForm } from './fixture-form'

// ADR-010: the app remembers where the audio was opened (a file handle in
// IndexedDB, never the audio) and opens it again in a new tab without asking.
// The system file picker cannot be driven by Playwright, so the handle comes
// from the origin-private file system, which the browser always lets the page
// read (same as a handle whose permission was granted). Synthetic data only.
const OUT = join(import.meta.dirname, '../../../../fixtures/synthetic/out')
const bytes = readFileSync(join(OUT, 'mono_mix_8k_vbr.mp3'))
const fingerprint = createHash('sha256').update(bytes).digest('hex')

/** Puts `data` in a private file and stores its handle as the app does. */
async function storeHandle(page: Page, data: Buffer) {
  await page.evaluate(
    async ({ b64, fp }) => {
      const root = await navigator.storage.getDirectory()
      const handle = await root.getFileHandle('call.mp3', { create: true })
      const w = await handle.createWritable()
      await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
      await w.close()
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('aquacall', 1)
        req.onupgradeneeded = () => req.result.createObjectStore('audioHandles')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('audioHandles', 'readwrite')
        tx.objectStore('audioHandles').put(handle, fp)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
      db.close()
    },
    { b64: data.toString('base64'), fp: fingerprint },
  )
}

test('recuerda dónde estaba el audio: al volver a abrir la auditoría no lo pide otra vez', async ({ page, context, request, browserName }) => {
  await ensureForm(request)
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(join(OUT, 'mono_mix_8k_vbr.mp3'))
  await page.getByLabel('Gestor auditado').fill('Gestor Recordado')
  await page.getByRole('button', { name: 'Empezar a auditar' }).click()
  await expect(page).toHaveURL(/#\/audits\/AUD-\d+$/)
  const auditUrl = page.url()
  test.skip(
    !(await page.evaluate(() => 'getDirectory' in navigator.storage && 'createWritable' in FileSystemFileHandle.prototype)),
    `${browserName}: sin acceso a archivos del navegador`,
  )
  await storeHandle(page, bytes)
  await page.close()

  // A new tab: nothing in memory, only the remembered handle.
  const again = await context.newPage()
  await again.goto(auditUrl)
  await expect(again.locator('.transport')).toBeVisible()
  await expect(again.getByText('Seleccionar archivo…')).toHaveCount(0)

  // The file at that place changed: never played, the app asks for it and forgets the handle.
  await storeHandle(again, Buffer.from('no es la grabación'))
  await again.close()
  const changed = await context.newPage()
  await changed.goto(auditUrl)
  await expect(changed.getByText('Seleccionar archivo…')).toBeVisible()
  await expect(changed.locator('.transport')).toHaveCount(0)
  const left = await changed.evaluate(
    (fp) =>
      new Promise<number>((resolve) => {
        const req = indexedDB.open('aquacall', 1)
        req.onsuccess = () => {
          const r = req.result.transaction('audioHandles').objectStore('audioHandles').count(fp)
          r.onsuccess = () => resolve(r.result)
        }
      }),
    fingerprint,
  )
  expect(left).toBe(0)
})
