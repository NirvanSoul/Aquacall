import { expect, test } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// First run: the app ships with no quality form and asks the supervisor to
// create one before auditing. Uses its own server on an empty data directory
// (the debug binary built by the main webServer). Synthetic data only.
const PORT = 8797
const BASE = `http://127.0.0.1:${PORT}`
const SUP = { 'X-Demo-Actor': 'supervisor:E2E' }
let server: ChildProcess

test.beforeAll(async ({ request }) => {
  server = spawn(join(import.meta.dirname, '../../../../target/debug', process.platform === 'win32' ? 'api.exe' : 'api'), [], {
    env: { ...process.env, CALLREVIEW_PORT: String(PORT), CALLREVIEW_DATA_DIR: mkdtempSync(join(tmpdir(), 'callreview-first-')) },
    stdio: 'ignore',
  })
  await expect.poll(async () => (await request.get(`${BASE}/api/v1/health`).catch(() => null))?.ok() ?? false, { timeout: 20_000 }).toBe(true)
})
test.afterAll(() => {
  server?.kill()
})

test('primer uso: sin formulario no se audita; el supervisor lo crea y empieza', async ({ page, request }) => {
  // No built-in form, and the API refuses to audit without one.
  expect(await (await request.get(`${BASE}/api/v1/templates`, { headers: SUP })).json()).toEqual([])

  await page.goto(BASE)
  // Adding calls stays on top, but analysing waits for the form.
  await expect(page.locator('input[type=file]')).toHaveCount(1)
  await page.locator('input[type=file]').setInputFiles(join(import.meta.dirname, '../../../../fixtures/synthetic/out/mono_mix.wav'))
  await page.getByLabel('Gestor auditado').fill('Laura Gestora')
  await expect(page.getByRole('button', { name: 'Empezar a auditar' })).toBeDisabled()
  await page.getByRole('link', { name: 'crea el formulario de calidad' }).click()

  await expect(page.getByRole('heading', { name: 'Crea el formulario de calidad' })).toBeVisible()
  await expect(page.locator('.fe-card')).toHaveCount(1)
  await page.getByLabel('Sección del criterio 1').fill('Apertura')
  await page.getByLabel('Criterio 1', { exact: true }).fill('Saluda según protocolo')
  await page.getByRole('button', { name: 'Añadir criterio' }).click()
  await page.getByLabel('Criterio 2', { exact: true }).fill('Resuelve la consulta')
  // Saved automatically once every criterion has text.
  await expect(page.getByRole('status').filter({ hasText: 'Guardado' })).toBeVisible()
  await expect
    .poll(async () => (await (await request.get(`${BASE}/api/v1/templates`, { headers: SUP })).json())[0]?.criteria.length)
    .toBe(2)

  await page.getByRole('link', { name: /Empezar a auditar/ }).click()
  await expect(page.getByRole('link', { name: 'crea el formulario de calidad' })).toHaveCount(0)
  await expect(page.locator('input[type=file]')).toHaveCount(1)
  // No local/status line next to «Borrar datos locales».
  await expect(page.getByText(/sin telemetría/)).toHaveCount(0)
})
