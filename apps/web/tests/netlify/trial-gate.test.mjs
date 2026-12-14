import assert from 'node:assert/strict'
import test from 'node:test'
import { gate } from '../../netlify/edge-functions/trial-gate.js'

const basic = (user, pass) => 'Basic ' + Buffer.from(user + ':' + pass).toString('base64')
const req = authorization => new Request('https://trial.example/api/v1/health', authorization ? { headers: { authorization } } : {})

test('the trial gate fails closed and only admits the shared password', () => {
  assert.equal(gate(req(basic('ana', 'clave-ñ')), undefined).status, 503)
  assert.equal(gate(req(basic('ana', 'clave-ñ')), '').status, 503)
  const anonymous = gate(req(), 'clave-ñ')
  assert.equal(anonymous.status, 401)
  assert.match(anonymous.headers.get('www-authenticate'), /^Basic /)
  assert.equal(gate(req(basic('ana', 'otra')), 'clave-ñ').status, 401)
  assert.equal(gate(req('Basic %%%'), 'clave-ñ').status, 401)
  assert.equal(gate(req('Bearer clave-ñ'), 'clave-ñ').status, 401)
  assert.equal(gate(req(basic('ana', 'clave-ñ')), 'clave-ñ'), undefined)
  assert.equal(gate(req(basic('', 'a:b')), 'a:b'), undefined)
})
