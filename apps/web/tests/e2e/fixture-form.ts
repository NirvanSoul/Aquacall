import { expect, type APIRequestContext } from '@playwright/test'

// The app ships with no quality form. E2E specs that audit create this
// synthetic one through the API first (once per server; later calls are no-ops).
export const SUP = { 'X-Demo-Actor': 'supervisor:E2E' }

export const FIXTURE_FORM = {
  name: 'Formulario E2E',
  criteria: [
    { section: 'Apertura', text: 'Saludo e identificación según protocolo', weight: 2, allowPartial: false },
    { section: 'Verificación', text: 'Verifica los datos necesarios antes de gestionar', weight: 2, allowPartial: true },
    { section: 'Comunicación', text: 'Lenguaje claro, cortés y adaptado al cliente', weight: 3, allowPartial: true },
    { section: 'Resolución', text: 'Ofrece una solución o alternativa adecuada', weight: 3, allowPartial: true },
    { section: 'Cierre', text: 'Resume la gestión y despide correctamente', weight: 1, allowPartial: false },
  ],
}

export async function ensureForm(request: APIRequestContext) {
  const forms = await (await request.get('/api/v1/templates', { headers: SUP })).json()
  if (forms.length > 0) return
  const r = await request.post('/api/v1/templates', { headers: SUP, data: FIXTURE_FORM })
  expect(r.status()).toBe(201)
}
