import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { ensureForm } from './fixture-form'

// Full demo flow on SYNTHETIC fixtures (fixtures/synthetic/generate.py).
// Acceptance IDs: T01, T05, T08, T09, T10, T11 (biblia §07).
const FIXTURES = join(import.meta.dirname, '../../../../fixtures/synthetic/out')
const SHOTS = process.env.SHOTS_DIR

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })
}

// Uploads are idempotent by fingerprint: start each browser project from an
// empty local database so roles/audits from a previous project don't leak in.
test.beforeAll(async ({ request }) => {
  const r = await request.delete('/api/v1/local-data', { headers: { 'X-Demo-Actor': 'supervisor:E2E' } })
  expect(r.status()).toBe(204)
  await ensureForm(request)
})

test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

async function setSelection(page: Page, start: string, end: string) {
  // Right-button drag on the waveform creates a selection; then type exact times.
  const wave = page.locator('.wave')
  const box = (await wave.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up({ button: 'right' })
  const bar = page.getByRole('group', { name: 'Selección actual' })
  await expect(bar).toBeVisible()
  await bar.getByLabel('Inicio').fill(start)
  await bar.getByLabel('Inicio').press('Enter')
  await bar.getByLabel('Fin').fill(end)
  await bar.getByLabel('Fin').press('Enter')
  await expect(bar.getByLabel('Inicio')).toHaveValue(start)
  await expect(bar.getByLabel('Fin')).toHaveValue(end)
}

test('supervisor audits a stereo call, shares v1, agent acknowledges', async ({ page, browserName }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(join(FIXTURES, 'stereo_agent_left.wav'))
  await page.getByLabel('Gestor auditado').fill('Laura Gestora')
  // Per-file reference appears once the file is in the list.
  await page.locator('.queue-table').getByLabel('Referencia de la llamada').fill('CALL-0042')
  await page.getByRole('button', { name: 'Empezar a auditar' }).click()

  await expect(page).toHaveURL(/#\/audits\/AUD-\d+$/)
  const id = page.url().match(/AUD-\d+/)![0]
  await expect(page.locator('.wave-loading')).toHaveCount(0, { timeout: 20_000 })
  // T01: two physical channels detected, proposals shown, not confirmed yet.
  await expect(page.locator('section.player')).toHaveAttribute('data-audio-mode', 'dual_channel_candidate')
  // Roles are never assumed: the supervisor just picks who the agent is.
  await expect(page.getByRole('heading', { name: '¿Quién es el gestor?' })).toBeVisible()
  await shot(page, '01-roles')

  // One click: left channel is the agent → right becomes the customer.
  await page.locator('.speaker').filter({ hasText: 'Canal izquierdo' }).getByRole('button', { name: 'Es el gestor' }).click()
  await expect(page.locator('.role-key[data-role=agent]')).toContainText('Canal izquierdo')
  // The swap arrows flip agent/customer in one click (and back).
  await page.getByRole('button', { name: 'Intercambiar gestor y cliente' }).click()
  await expect(page.locator('.role-key[data-role=agent]')).toContainText('Canal derecho')
  await page.getByRole('button', { name: 'Intercambiar gestor y cliente' }).click()
  await expect(page.locator('.role-key[data-role=agent]')).toContainText('Canal izquierdo')
  await expect(page.locator('.role-key[data-role=customer]')).toContainText('Canal derecho')
  // No role pills over the waveform: the legend above is enough.
  await expect(page.locator('.player .legend')).toHaveCount(0)
  // Clicking a legend entry listens to that side only; clicking again restores both.
  const listen = page.getByRole('group', { name: 'Escuchar canal' })
  await listen.getByRole('button', { name: /Gestor/ }).click()
  await expect(listen.getByRole('button', { name: /Gestor/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.channel.muted-ch')).toHaveCount(1)
  await listen.getByRole('button', { name: /Gestor/ }).click()
  await expect(page.locator('.channel.muted-ch')).toHaveCount(0)
  // Right-click on a skip button customises its seconds (remembered).
  await page.getByRole('button', { name: 'Avanzar 5 segundos' }).click({ button: 'right' })
  await page.getByRole('dialog', { name: 'Segundos al avanzar' }).getByRole('button', { name: '10 s' }).click()
  await expect(page.getByRole('button', { name: 'Avanzar 10 segundos' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retroceder 5 segundos' })).toBeVisible()
  // «Sin silencios» toggle (remembered), in the footer's corner where «Espera del cliente» used to be.
  await expect(page.locator('.player-foot .wait')).toHaveCount(0)
  const skipSilence = page.getByRole('button', { name: 'Sin silencios' })
  await expect(skipSilence).toHaveAttribute('aria-pressed', 'false')
  // The toggle sits in the player footer, not among the transport controls.
  await expect(page.locator('.player-foot .silence-ctl').getByRole('button', { name: 'Sin silencios' })).toBeVisible()
  await expect(page.locator('.transport').getByRole('button', { name: 'Sin silencios' })).toHaveCount(0)
  await expect(page.locator('.wave [part~="sil-0"]')).toHaveCount(0)
  await skipSilence.click()
  await expect(skipSilence).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => localStorage.getItem('callreview.skipSilence'))).toBe('1')
  // Each silence is drawn on the waveform (hatched) with its length…
  // (long ones labelled; short ones only hatched, to keep the waveform readable)
  const labelled = page.locator('.wave [part*="sil-"]').filter({ hasText: /\d s$/ }).first()
  await expect(labelled).toBeVisible()
  // …and playing over one jumps it and tells the supervisor how long it was.
  // Put the playhead inside the first silence (left click on it: the mark lets
  // the click through to the waveform), then play.
  await labelled.click({ force: true })
  await page.locator('.transport .play').click()
  await expect(page.locator('.player-foot .skip-toast')).toContainText(/Silencio de [\d,]+ s saltado/, { timeout: 20_000 })
  await page.locator('.transport .play').click()
  await skipSilence.click()
  await expect(skipSilence).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.wave [part~="sil-0"]')).toHaveCount(0)

  // Left button held and dragged moves the playhead; it never selects.
  {
    const box = (await page.locator('.wave').boundingBox())!
    // While paused, WaveSurfer seeks ~200 ms after the drag ends: wait for the
    // time to change from where it was (not just from 00:00).
    const before = await page.locator('.transport .time strong').textContent()
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 8 })
    await page.mouse.up()
    await expect(page.locator('.transport .time strong')).not.toHaveText(before!)
    await expect(page.getByRole('group', { name: 'Selección actual' })).toHaveCount(0)
    const t = await page.locator('.transport .time strong').textContent()
    const sec = Number(t!.slice(0, 2)) * 60 + Number(t!.slice(3))
    expect(sec).toBeGreaterThan(55) // ~50 % of 131 s
    expect(sec).toBeLessThan(75)
  }

  // T05: annotation exactly 89000–94000.
  await setSelection(page, '01:29.000', '01:34.000')
  // Selecting a range opens the observation form in the side panel by itself.
  const composer = page.locator('.review-cols form.composer')
  await expect(composer).toBeVisible()
  // The composer is already showing: no «Nueva» button above it.
  await expect(page.locator('.review-cols').getByRole('button', { name: 'Nueva' })).toHaveCount(0)
  // Progressive disclosure: only the four types until one is chosen.
  await expect(composer.getByLabel('Comentario')).toHaveCount(0)
  await composer.getByRole('radio', { name: /Error/ }).click()
  await expect(composer.getByRole('radio')).toHaveCount(0)
  // The chosen type reopens the picker.
  await composer.getByRole('button', { name: /Cambiar tipo/ }).click()
  await expect(composer.getByRole('radio')).toHaveCount(4)
  await composer.getByRole('radio', { name: /Error/ }).click()
  await composer.getByLabel(/Comentario/).fill('Respuesta cortante ante la queja: «eso es lo que hay». <b>sin HTML</b>')
  await composer.getByRole('button', { name: 'Guardar' }).click()

  await setSelection(page, '00:00.500', '00:04.700')
  await expect(composer).toBeVisible()
  await composer.getByRole('radio', { name: /Acierto/ }).click()
  await composer.getByLabel(/Comentario/).fill('Saludo e identificación correctos.')
  await composer.getByRole('button', { name: 'Guardar' }).click()

  // T08: comment rendered as text (no HTML injection).
  await expect(page.locator('.ann-text').filter({ hasText: '<b>sin HTML</b>' })).toBeVisible()

  // «Escuchar» turns into «Pausar» (observation colour) while it plays, and back.
  const okCard = page.locator('.ann').filter({ hasText: 'Saludo e identificación' })
  await okCard.locator('.ann-main').click()
  await okCard.getByRole('button', { name: 'Escuchar' }).click()
  await expect(okCard.getByRole('button', { name: 'Pausar' })).toBeVisible()
  await okCard.getByRole('button', { name: 'Pausar' }).click()
  await expect(okCard.getByRole('button', { name: 'Escuchar' })).toBeVisible()

  const crit = (name: string) => page.locator('.crit').filter({ hasText: name })
  await crit('Apertura').getByRole('radio', { name: 'Cumple', exact: true }).click()
  await crit('Verificación').getByRole('radio', { name: 'N/A' }).click()
  await crit('Verificación')
    .getByPlaceholder(/Motivo de N\/A/)
    .fill('Cliente identificado por número de cliente')
  await crit('Comunicación').getByRole('radio', { name: 'No cumple' }).click()
  await crit('Resolución').getByRole('radio', { name: 'Parcial' }).click()
  await crit('Cierre').getByRole('radio', { name: 'Cumple', exact: true }).click()
  await page.getByLabel('Resumen y feedback general').fill('Buena apertura y cierre. Trabajar la empatía cuando el cliente expresa una queja.')
  await expect(page.locator('.save-state')).toHaveText('Guardado', { timeout: 10_000 })
  // T09: 100 × (2·1 + 3·0 + 3·0.5 + 1·1) / (2+3+3+1) = 50
  await expect(page.locator('.score-box strong')).toHaveText('50 / 100')

  // Clicking the note moves the cursor to its start without autoplay.
  await page.locator('.ann-main').filter({ hasText: 'cortante' }).click()
  await expect(page.locator('.transport .time strong')).toHaveText('01:29.000')
  await shot(page, '02-workspace')

  await page.getByRole('button', { name: 'Compartir', exact: true }).click()
  await expect(page.locator('.share-toast')).toContainText('Auditoría copiada correctamente')
  await expect(page.locator('.audit-bar .share-state')).toHaveText('Compartida · v1')
  await page.getByRole('button', { name: 'Ver informe' }).click()

  // T11: report from the snapshot.
  await expect(page).toHaveURL(new RegExp(`#/audits/${id}/v/1/report$`))
  const report = page.locator('article.report')
  // Only the result on top: no version, template, stereo info, speakers or timeline.
  await expect(report.locator('.r-score')).toContainText('/ 100')
  await expect(report.locator('.r-head')).not.toContainText('versión')
  await expect(report).not.toContainText('Plantilla')
  await expect(report).not.toContainText('Interlocutores')
  await expect(report).not.toContainText('Cronología')
  await expect(report).not.toContainText('Aciertos:')
  await expect(report).not.toContainText('Puntuación =')
  await expect(report.getByText('Huella audio')).toBeVisible()
  // The call's waveform with each observation drawn on it.
  await expect(report.locator('svg.r-wave > path')).toHaveCount(2)
  await expect(report.locator('svg.r-wave > g > rect[rx]')).toHaveCount(await report.locator('table.obs tbody tr').count())
  await expect(report.getByText('01:29–01:34')).toBeVisible()
  await expect(report.getByText('DEMO local', { exact: false })).toBeVisible()
  await shot(page, '03-report')
  // page.pdf() only exists in headless Chromium.
  if (SHOTS && browserName === 'chromium') {
    await page.emulateMedia({ media: 'print' })
    await page.pdf({ path: join(SHOTS, `${id}_v1.pdf`), format: 'A4', printBackground: true })
    await page.emulateMedia({ media: 'screen' })
  }
  // The gestor's name sits in the header, level with the result; no JSON download.
  await expect(report.locator('.r-head .r-agent')).toHaveText('Laura Gestora')
  await expect(page.getByRole('button', { name: 'Descargar JSON' })).toHaveCount(0)

  // Once published, the gestor can no longer be changed from the list.
  const rename = await page.request.put(`/api/v1/audits/${id}/agent`, { headers: { 'X-Demo-Actor': 'supervisor:E2E' }, data: { agentName: 'Otro Gestor' } })
  expect(rename.status()).toBe(409)

  // T10: agent view (simulated identity), read-only, acknowledge.
  // The gestor is picked from those already entered in audits: nothing to type.
  await page.getByLabel('Ver como').selectOption({ label: 'Laura Gestora' })
  await page.getByRole('link', { name: id }).click()
  await expect(page.getByRole('button', { name: 'Compartir' })).toHaveCount(0)
  await expect(page.locator('.wave-loading')).toHaveCount(0, { timeout: 20_000 })
  await page.locator('.ann-main').filter({ hasText: 'cortante' }).click()
  await expect(page.locator('.transport .time strong')).toHaveText('01:29.000')
  await page.getByRole('button', { name: 'Confirmar recepción' }).click()
  await expect(page.getByText(/Recepción confirmada/)).toBeVisible()
  await shot(page, '04-agent')

  // Another agent cannot open it (object-level check on the server).
  const other = await page.request.get(`/api/v1/audits/${id}`, { headers: { 'X-Demo-Actor': 'agent:Otro Gestor' } })
  expect(other.status()).toBe(404)
  await page.getByLabel('Ver como').selectOption('supervisor')
  await expect(page.getByRole('link', { name: 'Formularios' })).toBeVisible()
})

test('mono recording falls back to manual role marking honestly (T02)', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(join(FIXTURES, 'mono_mix.wav'))
  await page.getByLabel('Gestor auditado').fill('Laura Gestora')
  await page.getByRole('button', { name: 'Empezar a auditar' }).click()
  await expect(page).toHaveURL(/#\/audits\/AUD-\d+$/)
  await expect(page.locator('section.player')).toHaveAttribute('data-audio-mode', 'mono')
  await expect(page.locator('.channel-tags')).toHaveCount(0)
  // No split channels / solo buttons on mixed audio.
  await expect(page.getByRole('group', { name: 'Escuchar canal' })).toHaveCount(0)
  // Diarization ends (model available or not) and manual marking works.
  await expect(page.getByRole('heading', { name: /¿Quién es el gestor\?|Interlocutores/ })).toBeVisible({ timeout: 120_000 })
  await shot(page, '05-mono')
})
