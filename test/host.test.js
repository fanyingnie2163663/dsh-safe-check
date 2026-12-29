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

test('DSH 0.4 home, agents, profile, version and cwd resolve from profileContext with legacy fallbacks', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-host-04-'))
  const profileDir = join(base, 'profile-ctx')
  const homeDir = join(base, 'home-ctx')
  const cwdDir = join(base, 'cwd-ctx')
  await mkdir(profileDir, { recursive: true })
  await mkdir(cwdDir, { recursive: true })
  const profileContext = {
    name: 'work-profile',
    runtimeVersion: '0.4.0-rc.1',
    dir: profileDir,
    home: homeDir,
    cwd: cwdDir,
    installAnchor: join(base, 'install'),
  }

  // Whitespace is treated as unset for home resolvers.
  assert.equal(
    resolveDshHome({ dshHome: '   ', env: { DSH_HOME: '/opt/dsh' } }),
    resolveDshHome({ env: { DSH_HOME: '/opt/dsh' } }),
  )
  assert.ok(resolveDshHome({ dshHome: '   ', env: { DSH_HOME: '   ' } }).endsWith('.dsh'))

  const agentsDsh = resolveAgentsHome({ env: { DSH_AGENTS_HOME: '/x/new-agents', AGENTS_HOME: '/x/old-agents' } })
  assert.ok(agentsDsh.includes('new-agents'))
  assert.equal(agentsDsh.includes('old-agents'), false)
  assert.ok(resolveAgentsHome({ agentsHome: '/x/option-agents', env: { DSH_AGENTS_HOME: '/x/new-agents' } }).includes('option-agents'))
  assert.ok(resolveAgentsHome({ env: { DSH_AGENTS_HOME: '   ', AGENTS_HOME: '/x/old-agents' } }).includes('old-agents'))
  assert.ok(resolveAgentsHome({ env: { DSH_AGENTS_HOME: '   ', AGENTS_HOME: '   ' } }).endsWith('.agents'))

  const ctx = {
    get(name) {
      if (name === 'profileContext') return profileContext
      if (name === 'runtime') return { version: '0.3.9' }
      return undefined
    },
  }
  assert.equal(resolveProfilePath(ctx, { env: {} }), profileDir)
  assert.equal(
    resolveProfilePath(ctx, { profilePath: join(base, 'explicit'), env: { DSH_PROFILE_DIR: join(base, 'env-dir') } }),
    join(base, 'explicit'),
  )
  assert.equal(
    resolveProfilePath(ctx, { env: { DSH_PROFILE_DIR: join(base, 'env-dir') } }),
    join(base, 'env-dir'),
  )
  assert.equal(
    resolveProfilePath(ctx, { env: { DSH_PROFILE_PATH: join(base, 'env-path') } }),
    join(base, 'env-path'),
  )

  assert.equal(detectDshVersion(ctx, { env: {} }), '0.4.0-rc.1')
  assert.equal(detectDshVersion(ctx, { dshVersion: '0.4.0', env: {} }), '0.4.0')
  assert.equal(detectDshVersion(ctx, { env: { DSH_CLIENT_VERSION: '0.4.2' } }), '0.4.2')
  assert.equal(detectDshVersion(ctx, { env: { DSH_VERSION: '0.4.1' } }), '0.4.1')
  assert.equal(
    detectDshVersion({ get: (name) => (name === 'runtime' ? { version: '0.3.9' } : undefined) }, { env: {} }),
    '0.3.9',
  )

  const adapter = createHostAdapter(ctx, { env: {} })
  assert.equal(adapter.profileName, 'work-profile')
  assert.equal(adapter.profilePath, profileDir)
  assert.equal(adapter.dshHome, homeDir)
  assert.equal(adapter.cwd, cwdDir)
  assert.equal(adapter.dshVersion, '0.4.0-rc.1')

  const whitespaceAdapter = createHostAdapter(ctx, { dshHome: '   ', cwd: '   ', env: { DSH_HOME: '   ' } })
  assert.equal(whitespaceAdapter.dshHome, homeDir)
  assert.equal(whitespaceAdapter.cwd, cwdDir)

  const overrideAdapter = createHostAdapter(ctx, {
    dshHome: join(base, 'explicit-home'),
    cwd: join(base, 'explicit-cwd'),
    profile: 'desktop',
    profilePath: join(base, 'explicit-profile'),
    env: { DSH_HOME: join(base, 'env-home') },
  })
  assert.equal(overrideAdapter.dshHome, join(base, 'explicit-home'))
  assert.equal(overrideAdapter.cwd, join(base, 'explicit-cwd'))
  assert.equal(overrideAdapter.profileName, 'desktop')
  assert.equal(overrideAdapter.profilePath, join(base, 'explicit-profile'))

  const envAdapter = createHostAdapter(ctx, {
    env: { DSH_HOME: join(base, 'env-home'), DSH_PROFILE: 'env-profile' },
  })
  assert.equal(envAdapter.dshHome, join(base, 'env-home'))
  assert.equal(envAdapter.profileName, 'env-profile')

  const legacyAdapter = createHostAdapter({ get: () => undefined }, {
    profilePath: profileDir,
    dshHome: join(base, 'legacy-home'),
    cwd: join(base, 'legacy-cwd'),
    env: {},
  })
  assert.equal(legacyAdapter.profileName, 'desktop')
})

test('host adapter adapts DSH 0.4 pluginInventory snapshots and pluginManager bundles', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-host-inv-'))
  const profile = join(base, 'profile')
  await mkdir(join(profile, 'node_modules', 'bundle-installed'), { recursive: true })
  await mkdir(join(profile, 'node_modules', 'inventory-entry'), { recursive: true })
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    dependencies: {
      'from-pkg': '^1.0.0',
      'inventory-entry': '^2.0.0',
    },
  }))
  await writeFile(join(profile, 'node_modules', 'inventory-entry', 'package.json'), JSON.stringify({ name: 'inventory-entry', version: '2.0.0' }))
  await writeFile(join(profile, 'node_modules', 'bundle-installed', 'package.json'), JSON.stringify({ name: 'bundle-installed', version: '3.0.0' }))
  const snapshot = {
    entries: [
      { entryId: 'entry-uuid-1', moduleName: 'inventory-entry', enabled: true, fiberPhase: 'active', meta: { label: 'x' } },
      { entryId: 'cordis-include', moduleName: 'cordis:include', enabled: true },
      { entryId: 'file-entry', moduleName: 'file:///tmp/plugin/index.js', enabled: true },
      { entryId: 'abs-entry', moduleName: '/abs/path/plugin.js', enabled: true },
    ],
    agentPresets: [
      {
        id: 'preset-1',
        rows: [
          { entryId: 'preset-entry-1', moduleName: '@deepseek-ai/dsh-helper' },
          { entryId: 'preset-cordis', moduleName: 'cordis:group' },
          { entryId: 'preset-file', moduleName: '/abs/path/plugin.js' },
        ],
      },
    ],
  }
  const ctx = {
    get(name) {
      if (name === 'pluginInventory') return { list: () => snapshot }
      if (name === 'pluginManager') {
        return {
          listBundles: async () => [
            { name: 'bundle-installed', official: true, availability: 'installation', installed: true, enabled: true, source: '^3.0.0' },
            { name: 'official-missing', official: true, availability: 'missing', installed: false, enabled: false },
            { name: 'from-pkg', official: false, availability: 'profile', installed: true, enabled: true, source: 'file:../should-not-overwrite' },
            { name: 'bundle-only-source', official: false, availability: 'profile', installed: true, enabled: true, source: 'file:../bundle-local' },
            { name: 'bundle-disabled-available', official: false, availability: 'profile', installed: false, enabled: false },
            { name: 'cordis:include', official: false, availability: 'installation', installed: true },
            { name: 'file:/tmp/x', official: false, availability: 'installation', installed: true },
          ],
        }
      }
      return undefined
    },
  }
  const adapter = createHostAdapter(ctx, { dshHome: join(base, 'dsh'), profilePath: profile, env: {} })
  const plugins = await adapter.listPlugins()
  const byName = new Map(plugins.map((plugin) => [plugin.name, plugin]))

  assert.equal(byName.has('official-missing'), false)
  assert.equal(byName.has('cordis:include'), false)
  assert.equal(byName.has('file:/tmp/x'), false)
  assert.equal(byName.has('abs-entry'), false)
  assert.equal(plugins.some((plugin) => plugin.name.startsWith('cordis:') || plugin.name.startsWith('file:') || plugin.name.startsWith('/')), false)

  const inventoryEntry = byName.get('inventory-entry')
  assert.equal(inventoryEntry.entryId, 'entry-uuid-1')
  assert.equal(inventoryEntry.version, '2.0.0')

  const presetHelper = byName.get('@deepseek-ai/dsh-helper')
  assert.ok(presetHelper)
  assert.equal(presetHelper.entryId, 'preset-entry-1')
  assert.equal(presetHelper.origin, 'official')

  const bundle = byName.get('bundle-installed')
  assert.equal(bundle.origin, 'official')
  assert.equal(bundle.version, '3.0.0')

  const fromPkg = byName.get('from-pkg')
  assert.equal(fromPkg.origin, 'community')
  assert.equal(fromPkg.originDetail, '^1.0.0')

  const bundleLocal = byName.get('bundle-only-source')
  assert.equal(bundleLocal.origin, 'local')
  assert.equal(bundleLocal.originDetail, '<local-path>')

  assert.ok(byName.get('bundle-disabled-available'))
})

test('host adapter discovers DSH 0.4 single-file, resourceBase and legacy skills with dedupe', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-host-skills-04-'))
  const cwd = join(base, 'cwd')
  const dshHome = join(base, 'dsh')
  const agentsHome = join(base, 'agents')
  const userSkills = join(dshHome, 'skills')
  const folderSkillDir = join(userSkills, 'folder-skill')
  await mkdir(folderSkillDir, { recursive: true })
  await writeFile(join(folderSkillDir, 'SKILL.md'), '---\nname: folder-skill\ndescription: 目录技能\n---\n')
  await writeFile(join(userSkills, 'tip.md'), '\uFEFF---\nname: tip-skill\ndescription: 单文件技能\n---\n# tip\n')
  await writeFile(join(userSkills, 'plain.md'), '# plain\n')
  await writeFile(join(userSkills, 'notes.txt'), 'ignored\n')
  const systemSkill = join(userSkills, '.system', 'hidden-skill')
  await mkdir(systemSkill, { recursive: true })
  await writeFile(join(systemSkill, 'SKILL.md'), '---\nname: hidden-skill\n---\n')
  const projectSkills = join(cwd, '.dsh', 'skills')
  await mkdir(projectSkills, { recursive: true })
  await writeFile(join(projectSkills, 'project-tip.md'), '---\nname: project-tip\n---\n')
  const pluginSkillDir = join(base, 'plugin-skill')
  await mkdir(pluginSkillDir, { recursive: true })
  await writeFile(join(pluginSkillDir, 'SKILL.md'), '# plugin\n')
  await writeFile(join(pluginSkillDir, 'runtime-note.md'), '# runtime\n')
  const legacySkillDir = join(base, 'legacy-plugin-skill')
  await mkdir(legacySkillDir, { recursive: true })
  await writeFile(join(legacySkillDir, 'SKILL.md'), '# legacy\n')
  const mismatchedSkillDir = join(base, 'mismatched-skill')
  await mkdir(mismatchedSkillDir, { recursive: true })
  await writeFile(join(mismatchedSkillDir, 'SKILL.md'), '# mismatched\n')
  const remoteBase = join(base, 'remote-root')
  await mkdir(remoteBase, { recursive: true })

  const ctx = {
    get(name) {
      if (name !== 'skills') return undefined
      return {
        list: async () => [
          { name: 'folder-skill', description: 'dup dir', resourceBase: { kind: 'directory', path: folderSkillDir }, path: join(folderSkillDir, 'SKILL.md') },
          { name: 'tip-skill', source: 'runtime', description: 'dup file', resourceBase: { kind: 'directory', path: userSkills }, path: join(userSkills, 'tip.md') },
          { name: 'host-extra-md', path: join(userSkills, 'host-extra.md') },
          { name: 'host-dir-md', path: join(pluginSkillDir, 'SKILL.md') },
          { name: 'runtime-note', source: 'runtime', path: join(pluginSkillDir, 'runtime-note.md') },
          { name: 'mismatched-md', resourceBase: { kind: 'directory', path: mismatchedSkillDir }, path: join(base, 'other', 'other.md') },
          { name: 'remote-skill', resourceBase: { kind: 'directory', path: remoteBase, host: 'remote-host' }, path: join(remoteBase, 'remote.md') },
          { name: 'legacy-plugin-skill', source: 'plugin', ownerPlugin: 'some-plugin', path: legacySkillDir },
        ],
      }
    },
  }
  const adapter = createHostAdapter(ctx, { cwd, dshHome, agentsHome, profilePath: join(base, 'profile'), env: {} })
  const skills = await adapter.listSkills()
  const byName = new Map(skills.map((skill) => [skill.name, skill]))

  const folder = byName.get('folder-skill')
  assert.equal(folder.source, 'user-dsh')
  assert.equal(folder.dir, folderSkillDir)
  assert.equal(folder.skillFile, null)
  assert.equal(skills.filter((skill) => skill.name === 'folder-skill').length, 1)

  const tip = byName.get('tip-skill')
  assert.equal(tip.source, 'user-dsh')
  assert.equal(tip.description, '单文件技能')
  assert.equal(tip.dir, null)
  assert.equal(tip.skillFile, join(userSkills, 'tip.md'))
  assert.deepEqual(tip.scripts, [])
  assert.equal(tip.scriptCount, 0)
  assert.equal(skills.filter((skill) => skill.name === 'tip-skill').length, 1)

  const plain = byName.get('plain')
  assert.ok(plain)
  assert.equal(plain.dir, null)
  assert.equal(plain.skillFile, join(userSkills, 'plain.md'))

  const projectTip = byName.get('project-tip')
  assert.equal(projectTip.source, 'project-dsh')
  assert.equal(projectTip.isLocalAuthor, true)
  assert.equal(projectTip.dir, null)
  assert.equal(projectTip.skillFile, join(projectSkills, 'project-tip.md'))
  assert.equal(projectTip.scriptCount, 0)

  assert.equal(byName.has('hidden-skill'), false)
  assert.equal(byName.has('notes.txt'), false)

  const hostExtra = byName.get('host-extra-md')
  assert.equal(hostExtra.source, 'virtual')
  assert.equal(hostExtra.dir, null)
  assert.equal(hostExtra.skillFile, join(userSkills, 'host-extra.md'))
  assert.equal(hostExtra.scriptCount, 0)

  const hostDir = byName.get('host-dir-md')
  assert.equal(hostDir.dir, pluginSkillDir)
  assert.equal(hostDir.skillFile, null)

  const runtimeNote = byName.get('runtime-note')
  assert.equal(runtimeNote.source, 'virtual')
  assert.equal(runtimeNote.dir, null)
  assert.equal(runtimeNote.skillFile, join(pluginSkillDir, 'runtime-note.md'))
  assert.deepEqual(runtimeNote.scripts, [])
  assert.equal(runtimeNote.scriptCount, 0)

  const mismatched = byName.get('mismatched-md')
  assert.equal(mismatched.dir, null)
  assert.equal(mismatched.skillFile, null)

  const remote = byName.get('remote-skill')
  assert.equal(remote.dir, null)
  assert.equal(remote.skillFile, null)
  assert.equal(remote.scriptCount, 0)

  const legacy = byName.get('legacy-plugin-skill')
  assert.equal(legacy.source, 'plugin')
  assert.equal(legacy.ownerPlugin, 'some-plugin')
  assert.equal(legacy.dir, legacySkillDir)
  assert.equal(legacy.skillFile, null)
})

test('host adapter reacts to late-injected profileContext and guards remote/relative resourceBase skills', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-host-late-'))
  const lateHome = join(base, 'late-dsh')
  const lateProfile = join(lateHome, 'profiles', 'late-prof')
  const lateCwd = join(base, 'late-cwd')
  const skillRoot = join(lateHome, 'skills')
  await mkdir(join(lateProfile, 'node_modules', 'late-pkg'), { recursive: true })
  await mkdir(lateCwd, { recursive: true })
  await mkdir(skillRoot, { recursive: true })
  await writeFile(join(lateProfile, 'package.json'), JSON.stringify({ dependencies: { 'late-pkg': '^1.0.0' } }))
  await writeFile(join(lateProfile, 'node_modules', 'late-pkg', 'package.json'), JSON.stringify({ name: 'late-pkg', version: '1.0.0' }))
  await writeFile(join(skillRoot, 'rel-tip.md'), '---\nname: rel-tip\n---\n# rel\n')

  let liveProfileCtx = undefined
  const ctx = {
    get(name) {
      if (name === 'profileContext') return liveProfileCtx
      if (name === 'skills') {
        return {
          list: async () => [
            { name: 'remote-opaque', resourceBase: { kind: 'opaque', description: 'remote', host: 'ssh-box' }, path: join(skillRoot, 'rel-tip.md') },
            { name: 'rel-single', resourceBase: { kind: 'directory', path: skillRoot }, path: 'rel-tip.md' },
            { name: 'rel-escape', resourceBase: { kind: 'directory', path: skillRoot }, path: '../escape.md' },
          ],
        }
      }
      return undefined
    },
  }
  const adapter = createHostAdapter(ctx, { env: { DSH_AGENTS_HOME: join(base, 'agents') } })
  assert.equal(adapter.profileName, 'desktop')

  // Simulate Cordis injecting profileContext after createHostAdapter() was constructed
  liveProfileCtx = { name: 'late-prof', dir: lateProfile, home: lateHome, cwd: lateCwd, runtimeVersion: '0.4.0-rc.1' }
  assert.equal(adapter.profileName, 'late-prof')
  assert.equal(adapter.profilePath, lateProfile)
  assert.equal(adapter.dshHome, lateHome)
  assert.equal(adapter.cwd, lateCwd)
  assert.equal(adapter.dshVersion, '0.4.0-rc.1')

  const plugins = await adapter.listPlugins()
  assert.ok(plugins.some((p) => p.name === 'late-pkg'))

  const skills = await adapter.listSkills()
  const byName = new Map(skills.map((s) => [s.name, s]))
  assert.equal(byName.get('remote-opaque').dir, null)
  assert.equal(byName.get('remote-opaque').skillFile, null)
  // rel-tip.md on disk dedupes with host rel-single (same skillFile)
  assert.equal(byName.get('rel-tip').skillFile, join(skillRoot, 'rel-tip.md'))
  assert.equal(byName.has('rel-single'), false)
  assert.equal(byName.get('rel-escape').dir, null)
  assert.equal(byName.get('rel-escape').skillFile, null)
})
