import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, inject, name } from '../lib/index.js'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const LIB_DIR = join(ROOT, 'lib')
const libFiles = () => readdirSync(LIB_DIR).filter((file) => file.endsWith('.js')).sort()
const readLib = (file) => readFileSync(join(LIB_DIR, file), 'utf8')

test('package identity, capabilities allowlist and files whitelist stay locked', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-safe-check')
  assert.equal(pkg.version, '0.2.0')
  assert.equal(pkg.icon, './icon.svg')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, './lib/index.js')
  assert.equal(pkg.exports['.'], './lib/index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./package.json'], './package.json')
  assert.deepEqual(pkg.files, ['lib', 'locale', 'client.js', 'icon.svg', 'cordis.patch.yml', 'README.md', 'LICENSE'])
  assert.equal(pkg.engines.dsh, '>=0.1.5-alpha.1')
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh'], '>=0.1.5-alpha.1')
  for (const lang of ['en', 'zh']) {
    const loc = JSON.parse(readFileSync(join(ROOT, 'locale', lang + '.json'), 'utf8'))
    assert.equal(typeof loc?.meta?.title, 'string')
    assert.ok(loc.meta.title.trim().length > 0, lang + ' locale meta.title missing')
    assert.equal(typeof loc?.meta?.description, 'string')
    assert.ok(loc.meta.description.trim().length > 0, lang + ' locale meta.description missing')
  }
  assert.deepEqual(pkg.dsh.capabilities, ['fs:read', 'network:ingress'])
  for (const cap of ['fs:write', 'sessions:read', 'network:egress', 'shell']) {
    assert.equal(pkg.dsh.capabilities.includes(cap), false)
  }
  assert.equal(pkg.dependencies['@deepseek-ai/dsh-tools'], undefined)
  assert.equal(pkg.dependencies['@deepseek-ai/schemastery'], undefined)
  assert.equal(pkg.dependencies.zod, undefined)
  assert.equal(pkg.dependencies.typert, undefined)
  assert.deepEqual(Object.keys(pkg.dependencies), ['yaml'])
  assert.equal(pkg.packageManager, 'pnpm@9.15.9')
})

test('lib backend is 0 agent tools, 0 writes, 0 shell, 0 network egress, 0 session reads', () => {
  const files = libFiles()
  assert.deepEqual(files, ['host.js', 'http.js', 'index.js', 'redact.js', 'report.js', 'routes.js', 'rules-plugin.js', 'rules-skill.js', 'walker.js'])
  const forbidden = [
    'writeFile', 'writeFileSync', 'appendFile', 'mkdir', 'rmdir', 'unlink', 'rename',
    'child_process', 'eval(', 'new Function', 'fetch(', 'http.request', 'https.request',
    'sessionQuery', 'listSessions', 'readSession', '@deepseek-ai/dsh-tools', '@deepseek-ai/schemastery',
    'registerTool', 'ctx.tools', 'typert',
  ]
  for (const file of files) {
    const content = readLib(file)
    for (const token of forbidden) {
      assert.equal(content.includes(token), false, file + ' contains forbidden token: ' + token)
    }
    assert.equal(/\bfrom\s+['"]zod['"]/.test(content), false, file + ' imports zod')
    assert.equal(
      /https:\/\/|http:\/\/(?!localhost(?=[:\/'"`\s]|$)|127\.0\.0\.1(?=[:\/'"`\s]|$)|\[::1\](?=[:\/'"`\s]|$))/.test(content),
      false,
      file + ' embeds an external URL literal',
    )
    assert.equal(/node:child_process|node:worker_threads|node:vm/.test(content), false, file + ' imports an execution module')
  }
})

test('lib imports stay within read-only allowlist and no disk-writing APIs appear', () => {
  const allowed = new Set(['node:fs', 'node:fs/promises', 'node:os', 'node:path', 'node:crypto', 'yaml'])
  const writeApiTokens = ['createWriteStream', 'copyFile', 'copyFileSync', 'cp', 'cpSync', 'truncate', 'symlink', 'rmSync']
  for (const file of libFiles()) {
    const content = readLib(file)
    const specifiers = [...content.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1])
    for (const specifier of specifiers) {
      const ok = allowed.has(specifier) || specifier.startsWith('./')
      assert.ok(ok, file + ' has disallowed import: ' + specifier)
    }
    for (const token of writeApiTokens) {
      const pattern = /^[A-Za-z]/.test(token) ? new RegExp('\\b' + token + '\\b') : new RegExp(token)
      assert.equal(pattern.test(content), false, file + ' contains write API token: ' + token)
    }
  }
})

test('cordis entry contract: name/inject/apply and exactly 2 exact auth:required GET routes', async () => {
  assert.equal(name, 'dsh-safe-check')
  assert.deepEqual(inject, [])
  assert.equal(typeof apply, 'function')

  const registrations = []
  const disposals = []
  const webServer = {
    register(entry) {
      registrations.push(entry)
      return () => disposals.push(entry.path)
    },
  }
  const injected = []
  const ctx = {
    inject(services, callback) {
      injected.push(services[0])
      if (services.length !== 1 || services[0] !== 'webServer') return
      const scope = {
        get(serviceName) { return serviceName === 'webServer' ? webServer : undefined },
        effect() {},
      }
      callback(scope)
    },
  }
  const tempProfile = join(ROOT, '.safe-check-test-profile')
  apply(ctx, { profilePath: tempProfile, dshHome: tempProfile, agentsHome: tempProfile, cwd: tempProfile, env: {} })
  assert.equal(registrations.length, 2)
  assert.deepEqual(registrations.map((r) => r.path).sort(), ['/api/safe-check/health', '/api/safe-check/report'])
  for (const entry of registrations) {
    assert.equal(entry.kind, 'exact')
    assert.equal(entry.auth, 'required')
    assert.equal(typeof entry.handler, 'function')
  }

  // Hot reload: second apply with the same webServer disposes previous registrations first.
  apply(ctx, { profilePath: tempProfile, dshHome: tempProfile, agentsHome: tempProfile, cwd: tempProfile, env: {} })
  assert.equal(registrations.length, 4)
  assert.deepEqual([...new Set(disposals)].sort(), ['/api/safe-check/health', '/api/safe-check/report'])

  for (const serviceName of ['skills', 'pluginManager', 'pluginInventory', 'loader', 'connection', 'profileContext']) {
    assert.ok(injected.includes(serviceName), 'captures live service ' + serviceName)
  }

  const routesSource = readLib('routes.js')
  assert.equal(/method:\s*['"](?:POST|PUT|DELETE|PATCH)['"]/.test(routesSource), false)
  assert.equal(routesSource.includes('/api/safe-check/health'), true)
  assert.equal(routesSource.includes('/api/safe-check/report'), true)
})
