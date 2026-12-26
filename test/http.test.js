import test from 'node:test'
import assert from 'node:assert/strict'
import { accessFence, createHttpHandler, isAdmittedPeer, isLoopbackHost, isLoopbackRequest, JSON_HEADERS } from '../lib/http.js'

function fakeRes() {
  const state = { status: 0, headers: {}, body: '' }
  return {
    state,
    writableEnded: false,
    writeHead(status, headers) { state.status = status; state.headers = headers || {}; return this },
    end(body) { state.body = body || ''; this.writableEnded = true; return this },
  }
}
function fakeReq(overrides = {}) {
  return {
    method: 'GET',
    url: '/api/safe-check/health?intensity=standard',
    headers: { host: '127.0.0.1:4321' },
    socket: { remoteAddress: '127.0.0.1' },
    ...overrides,
  }
}
function route(handler) {
  return { method: 'GET', path: '/api/safe-check/health', auth: 'required', handler: handler || (async (query) => ({ status: 200, json: { ok: true, query } })) }
}

test('loopback helpers', () => {
  assert.equal(isLoopbackHost('127.0.0.1'), true)
  assert.equal(isLoopbackHost('localhost:4321'), true)
  assert.equal(isLoopbackHost('[::1]:8080'), true)
  assert.equal(isLoopbackHost('evil.test:4321'), false)
  assert.equal(isLoopbackHost('127.0.0.1:99999'), false)
  assert.equal(isLoopbackHost(''), false)
  assert.equal(isLoopbackRequest(fakeReq()), true)
  assert.equal(isLoopbackRequest(fakeReq({ socket: { remoteAddress: '10.0.0.8' } })), false)
  assert.equal(isAdmittedPeer({ principal: {}, signal: { aborted: false } }), true)
  assert.equal(isAdmittedPeer({ signal: { aborted: true } }), false)
  assert.equal(isAdmittedPeer(null), false)
})

test('loopback fallback requires loopback socket and loopback Host header', async () => {
  const handler = createHttpHandler({}, route())
  const res = fakeRes()
  await handler(fakeReq(), res, undefined)
  assert.equal(res.state.status, 200)
  assert.equal(JSON.parse(res.state.body).query.intensity, 'standard')

  const remote = fakeRes()
  await handler(fakeReq({ socket: { remoteAddress: '192.168.1.50' } }), remote, undefined)
  assert.equal(remote.state.status, 403)
  assert.equal(JSON.parse(remote.state.body).code, 'FORBIDDEN')

  const noHost = fakeRes()
  await handler(fakeReq({ headers: {} }), noHost, undefined)
  assert.equal(noHost.state.status, 403)

  const badHost = fakeRes()
  await handler(fakeReq({ headers: { host: 'evil.example:80' } }), badHost, undefined)
  assert.equal(badHost.state.status, 403)
  assert.equal(JSON.parse(badHost.state.body).code, 'FORBIDDEN')
})

test('admitted peer wins; explicit rejections are final; malformed peer falls back', async () => {
  const handler = createHttpHandler({}, route())
  const peerRes = fakeRes()
  await handler(fakeReq({ socket: { remoteAddress: '10.1.1.1' } }), peerRes, { principal: { id: 'u1' }, signal: { aborted: false } })
  assert.equal(peerRes.state.status, 200)

  const malformedRemote = fakeRes()
  await handler(fakeReq({ socket: { remoteAddress: '10.1.1.1' } }), malformedRemote, { signal: { aborted: true } })
  assert.equal(malformedRemote.state.status, 403)

  const malformedLocal = fakeRes()
  await handler(fakeReq(), malformedLocal, { signal: { aborted: true } })
  assert.equal(malformedLocal.state.status, 200)

  const rejectingCtx = { get: (name) => (name === 'connection' ? { requestRejection: () => 'no session' } : undefined) }
  const rejected = fakeRes()
  await createHttpHandler(rejectingCtx, route())(fakeReq(), rejected, undefined)
  assert.equal(rejected.state.status, 403)
  assert.equal(JSON.parse(rejected.state.body).code, 'FORBIDDEN')

  const allowingCtx = { get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined) }
  const allowedRemote = fakeRes()
  await createHttpHandler(allowingCtx, route())(fakeReq({ socket: { remoteAddress: '10.2.2.2' } }), allowedRemote, undefined)
  assert.equal(allowedRemote.state.status, 200)

  const reject401 = { get: (name) => (name === 'connection' ? { admit: () => ({ rejection: 401 }) } : undefined) }
  const r401 = fakeRes()
  await createHttpHandler(reject401, route())(fakeReq(), r401, undefined)
  assert.equal(r401.state.status, 401)
  assert.equal(JSON.parse(r401.state.body).code, 'UNAUTHORIZED')

  const reject503 = { get: (name) => (name === 'connection' ? { admit: () => ({ rejection: 503 }) } : undefined) }
  const r503 = fakeRes()
  await createHttpHandler(reject503, route())(fakeReq(), r503, undefined)
  assert.equal(r503.state.status, 503)
  assert.equal(JSON.parse(r503.state.body).code, 'HOST_AUTH_UNAVAILABLE')

  const admitOk = { get: (name) => (name === 'connection' ? { admit: () => ({ peer: { id: 'ok' } }) } : undefined) }
  const rAdmit = fakeRes()
  await createHttpHandler(admitOk, route())(fakeReq({ socket: { remoteAddress: '10.3.3.3' } }), rAdmit, undefined)
  assert.equal(rAdmit.state.status, 200)
})

test('non-GET rejected 405, headers fixed and no CORS wildcard, handler errors sanitized', async () => {
  const handler = createHttpHandler({}, route())
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const res = fakeRes()
    await handler(fakeReq({ method }), res, undefined)
    assert.equal(res.state.status, 405)
    assert.equal(JSON.parse(res.state.body).code, 'METHOD_NOT_ALLOWED')
  }

  const okRes = fakeRes()
  await handler(fakeReq(), okRes, undefined)
  assert.equal(okRes.state.headers['content-type'], JSON_HEADERS['content-type'])
  assert.equal(okRes.state.headers['cache-control'], 'no-store')
  assert.equal(okRes.state.headers['referrer-policy'], 'no-referrer')
  const lowerKeys = Object.keys(okRes.state.headers).map((key) => key.toLowerCase())
  assert.equal(lowerKeys.includes('access-control-allow-origin'), false)

  const throwing = createHttpHandler({}, route(async () => { throw new Error('failed at C:\\Users\\alice\\secret.txt') }))
  const errRes = fakeRes()
  await throwing(fakeReq(), errRes, undefined)
  assert.equal(errRes.state.status, 500)
  const body = JSON.parse(errRes.state.body)
  assert.equal(body.ok, false)
  assert.equal(body.code, 'INTERNAL_ERROR')
  assert.equal(errRes.state.body.includes('alice'), false)
})

test('accessFence reports source classification', () => {
  assert.equal(accessFence({}, fakeReq(), undefined).source, 'loopback')
  assert.equal(accessFence({}, fakeReq({ socket: { remoteAddress: '8.8.8.8' } }), { principal: {} }).source, 'host')
  assert.equal(accessFence({}, fakeReq({ socket: { remoteAddress: '8.8.8.8' } }), undefined).source, '')
})

test('peer validation rejects Date/RegExp/array/aborted/non-object principal and admit peer is checked', async () => {
  assert.equal(isAdmittedPeer(new Date()), false)
  assert.equal(isAdmittedPeer(/x/), false)
  assert.equal(isAdmittedPeer([{ principal: {} }]), false)
  assert.equal(isAdmittedPeer({ principal: 'user' }), false)
  assert.equal(isAdmittedPeer({ principal: new Date() }), false)
  assert.equal(isAdmittedPeer({ signal: { aborted: false }, principal: {} }), true)
  for (const peer of [{ signal: { aborted: true } }, new Date(), { principal: 'x' }, [{ principal: {} }]]) {
    const ctx = { get: (name) => (name === 'connection' ? { admit: () => ({ peer }) } : undefined) }
    const res = fakeRes()
    await createHttpHandler(ctx, route())(fakeReq({ socket: { remoteAddress: '10.9.9.9' } }), res, undefined)
    assert.equal(res.state.status, 403)
  }
})

test('requestRejection treats false/null/undefined as admitted and preserves 401/503/403', async () => {
  for (const value of [undefined, null, false]) {
    const ctx = { get: (name) => (name === 'connection' ? { requestRejection: () => value } : undefined) }
    const res = fakeRes()
    await createHttpHandler(ctx, route())(fakeReq({ socket: { remoteAddress: '10.4.4.4' } }), res, undefined)
    assert.equal(res.state.status, 200)
  }
  for (const [value, status] of [[401, 401], [{ status: 401 }, 401], [{ statusCode: 503 }, 503], [{ rejection: 403 }, 403], [{ rejection: { status: 401 } }, 401], [503, 503], [403, 403]]) {
    const ctx = { get: (name) => (name === 'connection' ? { requestRejection: () => value } : undefined) }
    const res = fakeRes()
    await createHttpHandler(ctx, route())(fakeReq(), res, undefined)
    assert.equal(res.state.status, status, JSON.stringify(value))
  }
})

test('405 carries Allow: GET, detail is sanitized, and nosniff header is set', async () => {
  const handler = createHttpHandler({}, route())
  const res = fakeRes()
  await handler(fakeReq({ method: 'POST C:/Users/alice/x' }), res, undefined)
  assert.equal(res.state.status, 405)
  assert.equal(res.state.headers.allow, 'GET')
  const body = JSON.parse(res.state.body)
  assert.equal(body.detail.includes('alice'), false)
  assert.equal(res.state.headers['x-content-type-options'], 'nosniff')
})
