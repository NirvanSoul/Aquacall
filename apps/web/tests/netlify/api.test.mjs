import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { getStore } from '@netlify/blobs'
import { BlobsServer } from '@netlify/blobs/server'
import { handle } from '../../netlify/functions/aquacall.mjs'

test('fresh function processes reopen the same synthetic audit from Netlify Blobs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'aquacall-blobs-test-'))
  const blobs = new BlobsServer({ directory: dir })
  const { port } = await blobs.start()
  t.after(async () => { await blobs.stop(); await rm(dir, { recursive: true, force: true }) })
  const origin = 'http://127.0.0.1:' + port
  const store = getStore({
    name: 'local-test', siteID: 'synthetic', token: 'unused-by-local-emulator',
    edgeURL: origin, uncachedEdgeURL: origin, consistency: 'strong',
  })
  const binary = fileURLToPath(new URL('../../../../target/debug/' + (process.platform === 'win32' ? 'api.exe' : 'api'), import.meta.url))
  const send = async (method, path, data, actor = 'supervisor:Demo') => {
    const headers = { origin, 'X-Demo-Actor': actor }
    let body = data
    if (data && !(data instanceof FormData)) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(data)
    }
    const result = await handle(new Request(origin + '/api/v1' + path, { method, headers, body }), store, binary, 'trial.sqlite3')
    assert.ok(result.ok, method + ' ' + path + ' returned ' + result.status + ' ' + await result.clone().text())
    return result.json()
  }
  await send('POST', '/templates', { name: 'Formulario sintético', criteria: [
    { section: 'Saludo', text: 'Saluda', weight: 1, allowPartial: false },
  ] })
  const file = await readFile(new URL('../../../../fixtures/synthetic/out/stereo_agent_left.wav', import.meta.url))
  const form = new FormData()
  form.append('file', new Blob([file], { type: 'audio/wav' }), 'fixture.wav')
  const { recording, analysis } = await send('POST', '/recordings', form)
  const { audit } = await send('POST', '/audits', { recordingId: recording.id, agentName: 'Gestor demo' })
  const path = '/audits/' + audit.id
  analysis.speakers.forEach((s, i) => { s.confirmedRole = i === 0 ? 'agent' : 'customer' })
  await send('PUT', '/analyses/' + analysis.id + '/roles', {
    expectedRevision: analysis.rolesRevision, speakers: analysis.speakers, turns: analysis.turns,
  })
  audit.draft.results[audit.template.criteria[0].id] = { answer: 'pass', evidence: [] }
  const saved = await send('PATCH', path, { expectedRevision: audit.draftRevision, draft: audit.draft })
  const published = await send('POST', path + '/publish', { expectedRevision: saved.audit.draftRevision })
  assert.equal(published.versions.length, 1)
  const viewer = 'agent:Gestor demo'
  await send('POST', path + '/versions/1/acknowledge', undefined, viewer)
  const version = await send('GET', path + '/versions/1', undefined, viewer)
  assert.equal(version.acknowledgements.length, 1)
  assert.equal(version.snapshotSha256, published.versions[0].snapshotSha256)
  assert.equal(version.snapshot.score.score, 100)
})
