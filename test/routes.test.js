import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoutes, errorResponse, HEALTH_PATH, parseReportQuery, REPORT_PATH } from '../lib/routes.js'

function fakeAdapter(overrides = {}) {
  let pluginCalls = 0
  return {
    get pluginCalls() { return pluginCalls },
    dshVersion: '0.3.0-rc.4',
    profileName: 'desktop',
    listPlugins: async () => { pluginCalls += 1; return [] },
    listSkills: async () => [],
    ...overrides,
  }
}

test('route table exposes exactly 2 read-only GET routes', () => {
  const routes = createRoutes({ adapter: fakeAdapter(), version: '0.1.0' })
  assert.equal(routes.length, 2)
  assert.deepEqual(routes.map((r) => r.path).sort(), [HEALTH_PATH, REPORT_PATH])
  for (const route of routes) {
    assert.equal(route.method, 'GET')
    assert.equal(route.auth, 'required')
  }
  assert.equal(routes.some((r) => ['POST', 'PUT', 'DELETE', 'PATCH'].includes(r.method)), false)
})

test('health response matches API contract', async () => {
  const routes = createRoutes({ adapter: fakeAdapter(), version: '0.1.0' })
  const health = routes.find((r) => r.path === HEALTH_PATH)
  const result = await health.handler({})
  assert.equal(result.status, 200)
  assert.deepEqual(result.json, {
    ok: true,
    name: 'dsh-safe-check',
    version: '0.1.0',
    dshVersion: '0.3.0-rc.4',
    readOnly: true,
    agentTools: 0,
    capabilities: ['fs:read', 'network:ingress'],
  })
})

test('report query parsing validates intensity and flags', async () => {
  assert.equal(parseReportQuery({}).ok, true)
  assert.deepEqual(parseReportQuery({}).options, { intensity: 'standard', includeOfficial: false, fresh: false })
  assert.deepEqual(parseReportQuery({ intensity: 'deep', includeOfficial: '1', fresh: 'true' }).options, { intensity: 'deep', includeOfficial: true, fresh: true })
  assert.equal(parseReportQuery({ includeOfficial: '0' }).options.includeOfficial, false)
  const bad = parseReportQuery({ intensity: 'extreme' })
  assert.equal(bad.ok, false)
  assert.equal(bad.response.status, 400)
  assert.equal(bad.response.json.code, 'INVALID_INTENSITY')
  assert.equal(bad.response.json.ok, false)
  assert.equal(typeof bad.response.json.error, 'string')

  const params = new URLSearchParams('intensity=deep&includeOfficial=true')
  assert.deepEqual(parseReportQuery(params).options, { intensity: 'deep', includeOfficial: true, fresh: false })
})

test('report handler caches by options and bypasses with fresh, invalid intensity 400', async () => {
  let clock = 1000
  const adapter = fakeAdapter()
  const routes = createRoutes({ adapter, version: '0.1.0', now: () => clock, cacheTtlMs: 5000 })
  const reportRoute = routes.find((r) => r.path === REPORT_PATH)

  const first = await reportRoute.handler({})
  assert.equal(first.status, 200)
  assert.equal(first.json.ok, true)
  assert.equal(first.json.schemaVersion, 1)
  assert.deepEqual(first.json.options, { intensity: 'standard', includeOfficial: false })
  assert.equal(adapter.pluginCalls, 1)

  clock += 1000
  const cached = await reportRoute.handler({})
  assert.equal(cached.status, 200)
  assert.equal(adapter.pluginCalls, 1)

  const fresh = await reportRoute.handler({ fresh: '1' })
  assert.equal(fresh.status, 200)
  assert.equal(adapter.pluginCalls, 2)

  const official = await reportRoute.handler({ includeOfficial: '1', intensity: 'deep' })
  assert.equal(official.status, 200)
  assert.equal(official.json.options.includeOfficial, true)
  assert.equal(official.json.options.intensity, 'deep')
  assert.equal(adapter.pluginCalls, 3)

  const invalid = await reportRoute.handler({ intensity: 'bogus' })
  assert.equal(invalid.status, 400)
  assert.equal(invalid.json.code, 'INVALID_INTENSITY')
})

test('report handler degrades safely on adapter failure and error details are sanitized', async () => {
  const missing = createRoutes({})
  const reportRoute = missing.find((r) => r.path === REPORT_PATH)
  const res = await reportRoute.handler({})
  assert.equal(res.status, 500)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.code, 'SCAN_FAILED')
  assert.equal(typeof res.json.error, 'string')

  const err = errorResponse(500, 'SCAN_FAILED', '扫描失败', '读取 C:\\Users\\alice\\secret.txt 失败')
  assert.equal(err.status, 500)
  assert.equal(JSON.stringify(err.json).includes('alice'), false)
  assert.ok(err.json.detail.includes('<user>'))
})

test('concurrent report requests for the same cacheKey share one in-flight scan', async () => {
  let calls = 0
  const adapter = fakeAdapter({
    listPlugins: async () => { calls += 1; await new Promise((resolve) => setTimeout(resolve, 30)); return [] },
  })
  const routes = createRoutes({ adapter, version: '0.1.0', now: () => 1000, cacheTtlMs: 5000 })
  const reportRoute = routes.find((r) => r.path === REPORT_PATH)
  const [a, b, c] = await Promise.all([reportRoute.handler({}), reportRoute.handler({}), reportRoute.handler({})])
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  assert.equal(c.status, 200)
  assert.equal(calls, 1)
})
