import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHostAdapter, describeError, detectDshVersion, resolveAgentsHome, resolveDshHome, resolveProfilePath, tryGet } from '../lib/host.js'

test('tryGet and describeError are safe', () => {
  assert.equal(tryGet({ get: (k) => (k === 'skills' ? { ok: 1 } : undefined) }, 'skills').ok, 1)
  assert.equal(tryGet(null, 'x'), undefined)
  assert.equal(tryGet({ get() { throw new Error('boom') } }, 'x'), undefined)
  assert.equal(describeError(new Error('无法读取 C:\\Users\\alice\\secret.txt')).includes('alice'), false)
})

test('home resolvers honor options and env', () => {
  assert.ok(resolveDshHome({ dshHome: 'C:\\tmp\\dsh', env: {} }).endsWith('dsh'))
  assert.notEqual(resolveDshHome({ env: { DSH_HOME: '/opt/dsh' } }).length, 0)
  assert.ok(resolveAgentsHome({ agentsHome: '/x/agents', env: {} }).includes('agents'))
})

test('host adapter discovers plugins with 4 origins and sanitized originDetail', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-host-'))
  const profile = join(base, 'profile')
  const nodeModules = join(profile, 'node_modules')
  await mkdir(join(nodeModules, 'some-community'), { recursive: true })
  await mkdir(join(nodeModules, 'git-pinned'), { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'profile-desktop',
    dependencies: {
      'some-community': '^1.2.0',
      'git-unpinned': 'github:acme/plugin',
      'git-pinned': 'github:acme/plugin2#v1.2.3',
      '@deepseek-ai/dsh-helper': '^0.3.0',
      'local-dev': 'file:../local-dev',
    },
    devDependencies: { 'workspace-dev': 'workspace:*' },
  }))
  await writeFile(join(profile, 'cordis.patch.yml'), '- insert:\n    - id: patch-entry\n      name: patched-plugin\n')
  await writeFile(join(nodeModules, 'some-community', 'package.json'), JSON.stringify({
    name: 'some-community', version: '1.2.0', description: '社区插件',
    dsh: { capabilities: ['fs:read', 'network:ingress'] },
  }))
  await writeFile(join(nodeModules, 'git-pinned', 'package.json'), JSON.stringify({ name: 'git-pinned', version: '1.2.3' }))
  const localTarget = join(base, 'local-dev')
  await mkdir(localTarget, { recursive: true })
  await writeFile(join(localTarget, 'package.json'), JSON.stringify({ name: 'local-dev', version: '0.0.1' }))
  try { await symlink(localTarget, join(nodeModules, 'local-dev'), 'junction') } catch {}

  const ctx = { get: (name) => (name === 'runtime' ? { version: '0.3.0-rc.4' } : name === 'pluginInventory' ? { list: () => [{ name: 'inventory-plugin' }] } : undefined) }
  const adapter = createHostAdapter(ctx, { dshHome: join(base, 'dsh'), agentsHome: join(base, 'agents'), profilePath: profile, profile: 'desktop', cwd: join(base, 'cwd'), env: {} })
  assert.equal(adapter.dshVersion, '0.3.0-rc.4')
  assert.equal(adapter.profileName, 'desktop')
  const plugins = await adapter.listPlugins()
  const byName = new Map(plugins.map((plugin) => [plugin.name, plugin]))

  assert.equal(byName.get('some-community').origin, 'community')
  assert.equal(byName.get('some-community').originLabel, 'npm 社区')
  assert.equal(byName.get('some-community').originDetail, '^1.2.0')
  assert.equal(byName.get('some-community').version, '1.2.0')
  assert.deepEqual(byName.get('some-community').declaredCapabilities, ['fs:read', 'network:ingress'])
  assert.equal(byName.get('some-community').gitPinned, null)

  assert.equal(byName.get('local-dev').origin, 'local')
  assert.equal(byName.get('local-dev').originDetail, '<local-path>')
  assert.equal(byName.get('local-dev').originDetail.includes(base), false)
  assert.equal(byName.get('workspace-dev').origin, 'local')
  assert.equal(byName.get('workspace-dev').originDetail, '<local-path>')

  assert.equal(byName.get('git-unpinned').origin, 'git')
  assert.equal(byName.get('git-unpinned').gitPinned, false)
  assert.equal(byName.get('git-pinned').origin, 'git')
  assert.equal(byName.get('git-pinned').gitPinned, true)

  assert.equal(byName.get('@deepseek-ai/dsh-helper').origin, 'official')
  assert.equal(byName.get('@deepseek-ai/dsh-helper').originLabel, '官方内置')
  assert.equal(byName.get('patched-plugin').entryId, 'patch-entry')
  assert.ok(byName.get('inventory-plugin'))
  assert.equal(plugins.some((plugin) => plugin.originDetail.includes(base)), false)
})

test('host adapter discovers skills from disk and live skills service', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-host-skills-'))
  const cwd = join(base, 'cwd')
  const dshHome = join(base, 'dsh')
  const agentsHome = join(base, 'agents')
  const projectSkill = join(cwd, '.dsh', 'skills', 'my-project-skill')
  await mkdir(join(projectSkill, 'scripts'), { recursive: true })
  await writeFile(join(projectSkill, 'SKILL.md'), '---\nname: my-project-skill\ndescription: 本地项目技能\n---\n正文\n')
  await writeFile(join(projectSkill, 'scripts', 'run.sh'), 'echo hi\n')
  const userSkill = join(dshHome, 'skills', 'global-skill')
  await mkdir(userSkill, { recursive: true })
  await writeFile(join(userSkill, 'SKILL.md'), '---\nname: global-skill\ndescription: 全局技能\n---\n')
  const pluginSkill = join(base, 'plugin-skill')
  await mkdir(pluginSkill, { recursive: true })
  await writeFile(join(pluginSkill, 'SKILL.md'), '# plugin skill')

  const ctx = {
    get(name) {
      if (name !== 'skills') return undefined
      return {
        list: async () => [
          { name: 'bundled-skill', source: 'bundled', description: '内置' },
          { name: 'plug-skill', source: 'plugin', ownerPlugin: 'some-community', path: pluginSkill },
        ],
      }
    },
  }
  const adapter = createHostAdapter(ctx, { cwd, dshHome, agentsHome, profilePath: join(base, 'profile'), env: {} })
  const skills = await adapter.listSkills()
  const byName = new Map(skills.map((skill) => [skill.name, skill]))

  const proj = byName.get('my-project-skill')
  assert.equal(proj.source, 'project-dsh')
  assert.equal(proj.isLocalAuthor, true)
  assert.equal(proj.isOfficial, false)
  assert.equal(proj.scriptCount, 1)
  assert.deepEqual(proj.scripts, ['scripts/run.sh'])
  assert.ok(proj.sourceLabel.includes('.dsh/skills'))

  const global = byName.get('global-skill')
  assert.equal(global.source, 'user-dsh')
  assert.equal(global.sourceLabel, '全局技能 (~/.dsh/skills)')
  assert.equal(global.isLocalAuthor, true)

  const bundled = byName.get('bundled-skill')
  assert.equal(bundled.isOfficial, true)
  assert.equal(bundled.isLocalAuthor, false)

  const plug = byName.get('plug-skill')
  assert.equal(plug.source, 'plugin')
  assert.equal(plug.ownerPlugin, 'some-community')
  assert.equal(plug.isLocalAuthor, false)
  assert.equal(byName.size, 4)
})

test('detectDshVersion and resolveProfilePath fallbacks', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-host-ver-'))
  const profile = join(base, 'profile')
  await mkdir(join(profile, 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true })
  await writeFile(join(profile, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), JSON.stringify({ version: '0.2.9' }))
  assert.equal(detectDshVersion({}, { profilePath: profile, env: {} }), '0.2.9')
  assert.equal(resolveProfilePath({}, { profilePath: profile, env: {} }), profile)
})

test('host adapter parses yaml patch, awaits Map accessors, defaults unknown skills to virtual and caches version', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-host-new-'))
  const profile = join(base, 'profile')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'cordis.patch.yml'), 'insert:\n  - id: top-entry\n    name: yaml-plugin\n')
  let loaderCalls = 0
  let runtimeCalls = 0
  const ctx = {
    get(name) {
      if (name === 'skills') return { list: async () => [{ name: 'mystery-skill' }] }
      if (name === 'loader') {
        loaderCalls += 1
        return { entries: async () => new Map([['row', { name: 'loader-plugin', id: 'loader-entry' }]]) }
      }
      if (name === 'pluginInventory') return { list: async () => new Set(['set-plugin']) }
      if (name === 'runtime') { runtimeCalls += 1; return { version: '0.3.1' } }
      return undefined
    },
  }
  const adapter = createHostAdapter(ctx, { cwd: join(base, 'cwd'), dshHome: join(base, 'dsh'), agentsHome: join(base, 'agents'), profilePath: profile, env: {} })
  const plugins = await adapter.listPlugins()
  const byName = new Map(plugins.map((plugin) => [plugin.name, plugin]))
  assert.ok(byName.get('yaml-plugin'))
  assert.equal(byName.get('yaml-plugin').entryId, 'top-entry')
  assert.ok(byName.get('loader-plugin'))
  assert.equal(byName.get('loader-plugin').entryId, 'loader-entry')
  assert.ok(byName.get('set-plugin'))
  assert.equal(loaderCalls, 1)
  assert.equal(adapter.dshVersion, '0.3.1')
  assert.equal(adapter.dshVersion, '0.3.1')
  assert.equal(runtimeCalls, 1)
  const skills = await adapter.listSkills()
  const mystery = skills.find((skill) => skill.name === 'mystery-skill')
  assert.equal(mystery.source, 'virtual')
  assert.equal(mystery.isOfficial, false)
})
