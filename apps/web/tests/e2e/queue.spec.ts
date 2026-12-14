import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { ensureForm } from './fixture-form'

test.beforeAll(async ({ request }) => ensureForm(request))

// Batch upload → work queue → "Siguiente" (synthetic fixtures only).
const OUT = join(import.meta.dirname, '../../../../fixtures/synthetic/out')

test('cola: subir varias grabaciones de una vez y pasar a la siguiente', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles([join(OUT, 'stereo_agent_left.wav'), join(OUT, 'stereo_agent_right.wav'), join(OUT, 'dual_mono.wav')])
  const rows = page.locator('.queue-table tbody tr')
  await expect(rows).toHaveCount(3)
  // A decorative tile per call inside the drop zone.
  await expect(page.locator('.call-tile')).toHaveCount(3)
  // No common gestor field any more: one per call.
  await expect(page.getByLabel('Gestor auditado', { exact: true })).toHaveCount(0)
  const start = page.getByRole('button', { name: 'Empezar a auditar' })
  await expect(start).toBeDisabled()
  // The new calls come selected: typing one gestor fills all of them…
  await page.getByLabel('Gestor auditado de stereo_agent_left.wav').fill('Laura Gestora')
  await expect(page.getByLabel('Gestor auditado de dual_mono.wav')).toHaveValue('Laura Gestora')
  // …but an unselected call keeps its own gestor.
  await page.getByLabel('Seleccionar stereo_agent_right.wav').uncheck()
  await page.getByLabel('Gestor auditado de stereo_agent_right.wav').fill('Alan Gestor')
  await expect(page.getByLabel('Gestor auditado de stereo_agent_left.wav')).toHaveValue('Laura Gestora')
  await expect(page.getByLabel('Gestor auditado de dual_mono.wav')).toHaveValue('Laura Gestora')
  await start.click()
  // The first call opens by itself, ready to be audited.
  await expect(page).toHaveURL(/#\/audits\/AUD-\d+$/, { timeout: 30_000 })
  const first = page.url().match(/AUD-\d+/)![0]
  await expect(page.locator('section.player')).toBeVisible()
  await expect(page.locator('.ab-title h1')).toHaveText('Laura Gestora')
  // Progress through the batch next to «Compartir»; no «Anterior» on the first.
  // Batch progress: a line at the very top, «Auditoría n de m» on its left.
  const progress = page.locator('.queue-strip')
  await expect(progress).toContainText('Auditoría 1 de 3')
  await expect(page.locator('.audit-bar .share-state')).toHaveText('Sin compartir')
  await expect(page.getByRole('button', { name: 'Anterior', exact: true })).toHaveCount(0)
  // «Siguiente» shows the second call of the batch, its audio already loaded.
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
  await expect(page).not.toHaveURL(new RegExp(`#/audits/${first}$`))
  const second = page.url().match(/AUD-\d+/)![0]
  expect(Number(second.replace(/\D/g, ''))).toBeGreaterThan(Number(first.replace(/\D/g, '')))
  await expect(page.locator('section.player')).toBeVisible()
  await expect(page.locator('.ab-title h1')).toHaveText('Alan Gestor')
  await expect(progress).toContainText('Auditoría 2 de 3')
  // «Anterior» goes back to the first call.
  await page.getByRole('button', { name: 'Anterior', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`#/audits/${first}$`))
  await expect(progress).toContainText('Auditoría 1 de 3')
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`#/audits/${second}$`))

  // Back to Inicio through the menu (same tab, files kept in memory).
  await page.getByRole('link', { name: 'Inicio' }).click()
  await expect(page.getByRole('heading', { name: 'Cola de trabajo' })).toBeVisible()
  // No reference typed: the call is named by its date, never by file name.
  const list = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'Auditorías', exact: true }) })
  await expect(list).toContainText(/\d{2}\/\d{2}\/\d{4}/)
  await expect(list).not.toContainText('stereo_agent')
  // Status in the list: only «Borrador» or «Compartida».
  await expect(list.locator('tbody tr').first()).toContainText('Borrador')
  // The gestor can be fixed from the list while not yet published.
  await expect(list.getByRole('button', { name: new RegExp(`Gestor de ${second}: Alan Gestor`) })).toBeVisible()
  await list.getByRole('button', { name: new RegExp(`Gestor de ${second}`) }).click()
  await list.getByLabel(`Gestor de ${second}`).fill('Pablo Gestor')
  await list.getByLabel(`Gestor de ${second}`).press('Enter')
  await expect(list.getByRole('button', { name: new RegExp(`Gestor de ${second}: Pablo Gestor`) })).toBeVisible()

  await page.goto(`/#/audits/${second}`)
  // The gestor heads the audit, above the call, editable in place.
  await expect(page.locator('.ab-title h1')).toHaveText('Pablo Gestor')
  await page.getByRole('button', { name: new RegExp(`Gestor de ${second}`) }).click()
  await page.getByLabel(`Gestor de ${second}`).fill('Pablo Gestor B')
  await page.getByLabel(`Gestor de ${second}`).press('Enter')
  await expect(page.locator('.ab-title h1')).toHaveText('Pablo Gestor B')
  // The file is still in memory for this tab: no need to pick it again.
  await expect(page.locator('section.player')).toBeVisible()
})
