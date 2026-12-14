import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { SUP, ensureForm } from './fixture-form'

// One quality form for every audit; supervisors edit it before auditing (synthetic fixtures only).
const OUT = join(import.meta.dirname, '../../../../fixtures/synthetic/out')

type Form = { id: string; version: number; name: string; criteria: { id: string; section: string; text: string; weight: number; allowPartial: boolean }[] }
let original: Form

test.beforeAll(async ({ request }) => {
  await ensureForm(request)
  original = (await (await request.get('/api/v1/templates', { headers: SUP })).json())[0]
})
// Put the form back so other tests (and the other browser) see the same form.
test.afterAll(async ({ request }) => {
  const current: Form = (await (await request.get('/api/v1/templates', { headers: SUP })).json())[0]
  const r = await request.put(`/api/v1/templates/${current.id}`, {
    headers: SUP,
    data: { name: original.name, baseVersion: current.version, criteria: original.criteria },
  })
  expect(r.ok()).toBeTruthy()
})

test('formulario único: editar, reordenar, guardar, y las auditorías sin publicar siguen el formulario actual', async ({ page, request }) => {
  // An audit opened before the edit.
  await page.goto('/')
  await expect(page.getByLabel('Formulario de calidad')).toHaveCount(0) // no form to choose
  await page.locator('input[type=file]').setInputFiles(join(OUT, 'mono_mix.wav'))
  await page.getByLabel('Gestor auditado').fill('Laura Gestora')
  await page.getByRole('button', { name: 'Empezar a auditar' }).click()
  await expect(page).toHaveURL(/#\/audits\/AUD-\d+$/)
  const auditUrl = page.url()
  // Observations and the quality form sit side by side under the waveform (no tabs).
  await expect(page.getByRole('tab')).toHaveCount(0)
  const cols = page.locator('.review-cols .review-col')
  await expect(cols).toHaveCount(2)
  await expect(cols.nth(0).getByRole('heading', { name: /Observaciones/ })).toBeVisible()
  await expect(cols.nth(1).getByRole('heading', { name: /Formulario de calidad/ })).toBeVisible()
  const [b0, b1] = [await cols.nth(0).boundingBox(), await cols.nth(1).boundingBox()]
  expect(b1!.x).toBeGreaterThan(b0!.x + b0!.width - 1) // side by side
  expect(Math.abs(b1!.y - b0!.y)).toBeLessThan(2)

  await page.getByRole('link', { name: 'Formularios' }).click()
  await expect(page.getByRole('heading', { name: 'Formulario de calidad' })).toBeVisible()
  const first = original.criteria[0].text
  const second = original.criteria[1].text
  await expect(page.getByLabel('Criterio 1', { exact: true })).toHaveValue(first)
  // Reorder: criterion 2 moves up.
  await page.getByRole('button', { name: 'Subir criterio 2' }).click()
  await expect(page.getByLabel('Criterio 1', { exact: true })).toHaveValue(second)
  await expect(page.getByLabel('Criterio 2', { exact: true })).toHaveValue(first)
  // Edit text and weight with the stepper.
  await page.getByLabel('Criterio 1', { exact: true }).fill('Saludo nuevo E2E')
  const weight = page.getByRole('group', { name: 'Peso del criterio 1' })
  const before = Number(await weight.locator('output').textContent())
  await weight.getByRole('button', { name: 'Subir peso' }).click()
  await expect(weight.locator('output')).toHaveText(String(before + 1))
  // Saved automatically, and also with «Guardar formulario» below «Añadir criterio». No name or version shown.
  await expect(page.getByLabel('Nombre del formulario')).toHaveCount(0)
  await page.getByRole('button', { name: 'Guardar formulario' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Guardado' })).toBeVisible()
  const saved: Form = (await (await request.get('/api/v1/templates', { headers: SUP })).json())[0]
  expect(saved.version).toBeGreaterThan(original.version)
  expect(saved.criteria.map((c) => c.text).slice(0, 2)).toEqual(['Saludo nuevo E2E', first])
  expect(saved.criteria[0].weight).toBe(before + 1)

  // The unpublished audit opened earlier now uses the edited form (ADR-009); one criterion at a time.
  // «Auditorías» returns to the same call, as it was left.
  await page.getByRole('link', { name: 'Auditorías' }).click()
  await expect(page).toHaveURL(auditUrl)
  const form = page.locator('section.criteria')
  await expect(form).toContainText('Saludo nuevo E2E')
  await expect(form.getByText(first)).toHaveCount(0)
  await form.getByRole('radio', { name: 'Cumple', exact: true }).click()
  await expect(form.getByText(first)).toBeVisible()
  // An answered criterion collapses to a line and reopens on click.
  await form.getByRole('button', { name: new RegExp(original.criteria[1].section) }).click()
  await expect(form.getByRole('radio', { name: 'Cumple', exact: true }).first()).toBeVisible()
  // The form heading carries no score.
  await expect(page.getByRole('heading', { name: /Formulario de calidad/ })).not.toContainText('/ 100')
})
