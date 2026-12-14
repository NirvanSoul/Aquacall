import { expect, test, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ensureForm } from './fixture-form'

test.beforeAll(async ({ request }) => ensureForm(request))

// MP3 fixtures from fixtures/synthetic/make_mp3.sh. Checks that the browser
// timeline (media element duration) matches the server analysis (T05/T06 basis).
const OUT = join(import.meta.dirname, '../../../../fixtures/synthetic/out')
const CASES: [string, string][] = [
  ['stereo_agent_left_8k_cbr32.mp3', 'dual_channel_candidate'],
  ['stereo_agent_right_16k_vbr.mp3', 'dual_channel_candidate'],
  ['stereo_agent_left_44k_cbr128.mp3', 'dual_channel_candidate'],
  ['dual_mono_22k_cbr64.mp3', 'dual_mono_or_mixed'],
  ['mono_mix_8k_vbr.mp3', 'mono'],
  ['mono_mix_44k_cbr64.mp3', 'mono'],
]

async function open(page: Page, file: string) {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(join(OUT, file))
  await page.getByLabel('Gestor auditado').fill('Gestor Prueba')
  await page.getByRole('button', { name: 'Empezar a auditar' }).click()
}

test.skip(!existsSync(join(OUT, 'mono_mix_8k_vbr.mp3')), 'Ejecuta fixtures/synthetic/make_mp3.sh')

for (const [file, mode] of CASES) {
  test(`MP3 ${file}: clasificación y duración en el navegador`, async ({ page }) => {
    await open(page, file)
    await expect(page).toHaveURL(/#\/audits\/AUD-\d+$/)
    const player = page.locator('section.player')
    await expect(player).toHaveAttribute('data-audio-mode', mode)
    await expect(player).toHaveAttribute('data-media-duration-ms', /\d+/, { timeout: 20_000 })
    const media = Number(await player.getAttribute('data-media-duration-ms'))
    test.info().annotations.push({ type: 'duración navegador', description: `${media} ms (análisis 131000 ms)` })
    expect(Math.abs(media - 131_000)).toBeLessThanOrEqual(150)
    await expect(page.getByText(/El navegador reproduce/)).toHaveCount(0)
  })
}

test('MP3 truncado: abre con duración parcial o error claro, sin colgarse (T12)', async ({ page }) => {
  await open(page, 'truncated.mp3')
  await expect(page.locator('section.player, .error').first()).toBeVisible({ timeout: 20_000 })
})
