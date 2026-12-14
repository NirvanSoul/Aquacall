import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { ensureForm, SUP } from './fixture-form'

test.beforeAll(async ({ request }) => ensureForm(request))

// Delete from the list in Inicio (ADR-013): first press marks, second confirms.
const OUT = join(import.meta.dirname, '../../../../fixtures/synthetic/out')

test('borrar auditorías: marcar, añadir otra con la casilla y confirmar con la papelera', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles([join(OUT, 'stereo_agent_left.wav'), join(OUT, 'dual_mono.wav'), join(OUT, 'mono_mix.wav')])
  await page.getByLabel('Gestor auditado de stereo_agent_left.wav').fill('Gestor Borrable')
  await page.getByRole('button', { name: 'Empezar a auditar' }).click()
  await expect(page).toHaveURL(/#\/audits\/AUD-\d+$/, { timeout: 30_000 })

  await page.getByRole('link', { name: 'Inicio' }).click()
  const list = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Auditorías', exact: true }) })
  const rows = list.locator('tbody tr').filter({ hasText: 'Gestor Borrable' })
  await expect(rows).toHaveCount(3)
  const ids = await rows.locator('a[href^="#/audits/"]').allTextContents()

  // The gestor cannot delete.
  const agent = await page.request.delete(`/api/v1/audits/${ids[0]}`, { headers: { 'X-Demo-Actor': 'agent:Gestor Borrable', Origin: new URL(page.url()).origin } })
  expect(agent.status()).toBe(403)

  // No checkboxes until the first press.
  await expect(list.getByLabel(/Marcar .* para borrar/)).toHaveCount(0)
  await list.getByRole('button', { name: `Borrar ${ids[0]}` }).click()
  await expect(rows.nth(0)).toHaveClass(/to-delete/)
  await expect(list.getByText('Pulsa otra vez la papelera roja para confirmar')).toBeVisible()
  await expect(list.getByLabel(`Marcar ${ids[1]} para borrar`)).toBeVisible()
  // «Cancelar» leaves everything as it was.
  await list.getByRole('button', { name: 'Cancelar' }).click()
  await expect(list.getByLabel(/Marcar .* para borrar/)).toHaveCount(0)
  await expect(rows).toHaveCount(3)

  // Mark the first, add the second with its checkbox, confirm on the trash.
  await list.getByRole('button', { name: `Borrar ${ids[0]}` }).click()
  await list.getByLabel(`Marcar ${ids[1]} para borrar`).check()
  await expect(list.getByText('2 auditorías marcadas')).toBeVisible()
  await rows.nth(0).getByRole('button', { name: 'Confirmar borrado de 2 auditoría(s)' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText(ids[2])
  expect((await page.request.get(`/api/v1/audits/${ids[0]}`, { headers: SUP })).status()).toBe(404)
  expect((await page.request.get(`/api/v1/audits/${ids[1]}`, { headers: SUP })).status()).toBe(404)
  expect((await page.request.get(`/api/v1/audits/${ids[2]}`, { headers: SUP })).status()).toBe(200)
})
