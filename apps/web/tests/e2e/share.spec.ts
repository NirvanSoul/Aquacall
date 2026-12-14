import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { FIXTURE_FORM, ensureForm, SUP } from './fixture-form'

const OUT = join(import.meta.dirname, '../../../../fixtures/synthetic/out')

test('compartir copia el informe con gráfica PNG y conserva las versiones', async ({ page, context, request, browserName }) => {
  await ensureForm(request)
  await context.route('https://**/*', route => route.abort())
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])

  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(join(OUT, 'stereo_agent_right.wav'))
  await page.getByLabel('Gestor auditado').fill('Gestor Correo')
  await page.getByRole('button', { name: 'Empezar a auditar' }).click()
  await expect(page).toHaveURL(/#\/audits\/AUD-\d+$/)
  const id = page.url().match(/AUD-\d+/)![0]
  // Roles: the same recording is reused across browser projects (same fingerprint).
  const agentLegend = page.locator('.role-key[data-role=agent]')
  const pick = page.locator('.speaker').filter({ hasText: 'Canal derecho' }).getByRole('button', { name: 'Es el gestor' })
  await expect(agentLegend.or(pick).first()).toBeVisible()
  if (await pick.isVisible()) await pick.click()
  await expect(agentLegend).toContainText('Canal derecho')

  // One observation, so the report's «Tipo» column has a chip with its icon.
  const current = await (await request.get(`/api/v1/audits/${id}`, { headers: SUP })).json()
  const now = new Date().toISOString()
  const draft = {
    ...current.audit.draft,
    annotations: [{ annotationId: 'OBS-1', kind: 'range', startMs: 1000, endMs: 3000, type: 'positive', comment: 'Saludo correcto', createdBy: 'E2E', createdAt: now }],
  }
  const patched = await request.patch(`/api/v1/audits/${id}`, { headers: SUP, data: { expectedRevision: current.audit.draftRevision, draft } })
  expect(patched.ok()).toBe(true)
  await page.reload()

  const share = page.getByRole('button', { name: 'Compartir', exact: true })
  await share.click()
  const blocked = page.getByRole('dialog', { name: 'Falta algo para compartir' })
  await expect(blocked.locator('.issues li').first()).toBeVisible()
  await blocked.getByRole('button', { name: 'Cerrar' }).click()

  // Answer every criterion of the form in use.
  const form = (await (await request.get('/api/v1/templates', { headers: { 'X-Demo-Actor': 'supervisor:E2E' } })).json())[0] ?? FIXTURE_FORM
  for (const c of form.criteria as { section: string }[])
    await page.locator('.crit').filter({ hasText: c.section }).getByRole('radio', { name: 'Cumple', exact: true }).click()
  const summary = 'Buen trato.\n<b>Texto, no HTML</b>'
  await page.getByLabel('Resumen y feedback general').fill(summary)
  await expect(page.locator('.save-state')).toHaveText('Guardado', { timeout: 10_000 })

  await share.click()
  // Floating card: copied, only pasting is left.
  const notice = page.locator('.share-toast')
  await expect(notice).toContainText('Auditoría copiada correctamente')
  await expect(notice).toContainText('Solo falta pegarla en el correo')
  await expect(page).toHaveURL(new RegExp(`#/audits/${id}$`))
  expect(context.pages()).toHaveLength(1)

  // Clipboard: formatted report with the waveform as a PNG, plus plain text.
  await page.bringToFront()
  const clip = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    return { html: await (await item.getType('text/html')).text(), text: await (await item.getType('text/plain')).text() }
  })
  const view = await context.newPage()
  await view.setContent(`<body style="margin:24px">${clip.html}</body>`)
  const greeting = 'Hola, Gestor Correo:'
  const intro = await view.locator('body').innerText()
  expect(intro.trimStart()).toMatch(/^Hola, Gestor Correo:\s+Buen trato\.\s+<b>Texto, no HTML<\/b>\s+Supervisor\s+[^\n]+\s+Llamada\s+\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}\s+NOTA FINAL DE LA LLAMADA\s+[\d,]+ \/ 100\s+\d+ de \d+ criterios evaluados\s+Evaluación por criterios/)
  expect(intro.match(/Buen trato\./g)).toHaveLength(1)
  // The final score appears once, at the top, to the right of the supervisor and call.
  expect(intro.match(/nota final/gi)).toHaveLength(1)
  const label = await view.getByText('Supervisor', { exact: true }).boundingBox()
  const badge = await view.getByText('NOTA FINAL DE LA LLAMADA').boundingBox()
  expect(badge!.x).toBeGreaterThan(label!.x + 200)
  const score = await view.locator('table:has(th:text-is("Peso"))').boundingBox()
  const observations = await view.getByRole('heading', { name: 'Observaciones' }).boundingBox()
  expect(observations!.y - (score!.y + score!.height)).toBeGreaterThanOrEqual(30)
  if (process.env.SHOTS_DIR)
    await view.screenshot({ path: join(process.env.SHOTS_DIR, `email-${browserName}.png`), fullPage: true })
  await view.close()
  await page.bringToFront()
  expect(clip.html).toMatch(/<img[^>]+src="data:image\/png;base64,[A-Za-z0-9+/=]{1000,}"/)
  expect(clip.html).toContain('&lt;b&gt;Texto, no HTML&lt;/b&gt;') // escaped, never injected
  expect(clip.html).not.toContain('<svg')
  // The «Tipo» chip carries the type's icon as a small PNG.
  expect(clip.html).toMatch(/<span[^>]*>\s*<img src="data:image\/png;base64,[^"]+" width="14" height="14"[^>]*>(Acierto|Error|Mejora|Observación)<\/span>/)
  expect(clip.text.startsWith(`${greeting}\n\n${summary}\n\nNOTA FINAL DE LA LLAMADA: 100 / 100\n\nSupervisor: `)).toBe(true)
  expect(clip.text.match(/Buen trato\./g)).toHaveLength(1)
  expect(clip.text.match(/nota final/gi)).toHaveLength(1)
  expect(clip.text).toMatch(/\n\nObservaciones\n/)

  // The PNG is a real image of the drawing (2× the SVG size).
  const size = await page.evaluate(async (html) => {
    const src = html.match(/src="(data:image\/png;base64,[^"]+)"/)![1]
    const img = new Image()
    img.src = src
    await img.decode()
    return [img.naturalWidth, img.naturalHeight]
  }, clip.html)
  expect(size[0]).toBe(1800)
  expect(size[1]).toBeGreaterThan(100)

  const version = async (n: number) => {
    const response = await request.get(`/api/v1/audits/${id}/versions/${n}`, { headers: SUP })
    expect(response.ok()).toBe(true)
    return response.json()
  }
  const original = await version(1)
  await notice.getByRole('button', { name: 'Cerrar aviso' }).click()
  await expect(notice).toHaveCount(0)
  // Nothing changed: copied again, no new version.
  await share.click()
  await expect(notice).toContainText('Auditoría copiada correctamente')
  expect((await request.get(`/api/v1/audits/${id}/versions/2`, { headers: SUP })).status()).toBe(404)

  const auditPath = `**/api/v1/audits/${id}`
  await page.route(auditPath, route => route.request().method() === 'PATCH'
    ? route.fulfill({ status: 503, json: { message: 'Guardado interrumpido' } })
    : route.continue())
  await page.getByLabel('Resumen y feedback general').fill('Segunda valoración')
  await share.click()
  await expect(notice).toContainText('Guarda los cambios pendientes')
  await page.unroute(auditPath)
  await share.click()
  await expect(notice).toContainText('Auditoría copiada correctamente')
  await expect(page.locator('.audit-bar .share-state')).toHaveText('Compartida · v2')
  expect(await version(1)).toEqual(original)
  expect((await version(2)).snapshot).toMatchObject({ supersedes: 1, summary: 'Segunda valoración' })

  await page.getByRole('button', { name: 'Ver informe' }).click()
  await expect(page).toHaveURL(new RegExp(`#/audits/${id}/v/2/report$`))
  await page.getByRole('button', { name: 'Copiar informe' }).click()
  await expect(page.getByRole('status')).toContainText('Copiado')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Segunda valoración')
})
