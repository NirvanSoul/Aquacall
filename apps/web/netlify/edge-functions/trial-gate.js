// Shared-password gate for the private Netlify trial (ADR-012). Covers the web
// and the API. Without AQUACALL_TRIAL_PASSWORD configured, nothing is served.

const REALM = 'AquaCall prueba privada'

function sameText(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** True when the Basic credentials carry the trial password (any user name). */
export function authorized(header, password) {
  if (!password || !header?.startsWith('Basic ')) return false
  let decoded
  try {
    decoded = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6).trim()), c => c.charCodeAt(0)))
  } catch {
    return false
  }
  const colon = decoded.indexOf(':')
  return colon >= 0 && sameText(decoded.slice(colon + 1), password)
}

export function gate(request, password) {
  if (!password) {
    return new Response('La prueba no está configurada: falta AQUACALL_TRIAL_PASSWORD.', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }
  if (authorized(request.headers.get('authorization'), password)) return undefined
  return new Response('Acceso restringido a los participantes de la prueba.', {
    status: 401,
    headers: {
      'WWW-Authenticate': `Basic realm="${REALM}", charset="UTF-8"`,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

export default async function trialGate(request, context) {
  return gate(request, globalThis.Netlify?.env.get('AQUACALL_TRIAL_PASSWORD')) ?? context.next()
}

export const config = { path: '/*' }
