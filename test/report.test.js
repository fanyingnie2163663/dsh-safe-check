import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildReport } from '../lib/report.js'
import { BUDGETS, walkPluginFiles } from '../lib/walker.js'
import { analyzePlugin } from '../lib/rules-plugin.js'

async function writePlugin(root, name, pkg, files) {
  const dir = join(root, 'node_modules', name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, ...rel.split('/'))
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(full, content)
  }
  return dir
}
async function writeSkill(root, name, files) {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, ...rel.split('/'))
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(full, content)
  }
  return dir
}

test('buildReport aggregates, sorts, redacts and never leaks host paths', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-report-'))
  const highDir = await writePlugin(base, 'demo-high', { name: 'demo-high', version: '1.0.0', dsh: { capabilities: ['fs:read'] } }, {
    'lib/index.js': "webServer.register({ path: '/api/foo', auth: 'none', handler })\nconst k = 'sk-abcdefghijklmnopqrstuvwxyz123456'\n",
  })
  const cleanDir = await writePlugin(base, 'demo-clean', { name: 'demo-clean', version: '1.0.0', dsh: { capabilities: ['fs:read'] } }, {
    'lib/index.js': 'export const ok = 1\n',
  })
  const localDir = await writePlugin(base, 'demo-local', { name: 'demo-local', version: '0.1.0', dsh: { capabilities: ['fs:read'] } }, {
    'lib/tool.js': "const p = 'C:\\Users\\alice\\project\\data.json'\n",
  })
  const officialDir = await writePlugin(base, '@deepseek-ai/dsh-official', { name: '@deepseek-ai/dsh-official', version: '0.3.0' }, {
    'lib/index.js': 'export const official = true\n',
  })
  const selfDir = await writePlugin(base, 'dsh-safe-check', { name: 'dsh-safe-check', version: '0.1.0' }, {
    'lib/index.js': 'export const self = true\n',
  })
  const skillHighDir = await writeSkill(base, 'skill-high', { 'SKILL.md': '正文 \u200B 隐藏\n' })
  const skillLocalDir = await writeSkill(base, 'skill-local', { 'SKILL.md': '路径 C:\\Users\\alice\\notes.md\n' })
  const skillOfficialDir = await writeSkill(base, 'skill-official', { 'SKILL.md': '# official\n' })

  const plugins = [
    { id: 'plugin::demo-high', name: 'demo-high', entryId: 'demo-high', version: '1.0.0', description: '高危示例', origin: 'community', originLabel: 'npm 社区', originDetail: '^1.0.0', gitPinned: null, isSelf: false, declaredCapabilities: ['fs:read'], dir: highDir },
    { id: 'plugin::demo-clean', name: 'demo-clean', entryId: 'demo-clean', version: '1.0.0', description: '干净示例', origin: 'community', originLabel: 'npm 社区', originDetail: '^1.0.0', gitPinned: null, isSelf: false, declaredCapabilities: ['fs:read'], dir: cleanDir },
    { id: 'plugin::demo-local', name: 'demo-local', entryId: 'demo-local', version: '0.1.0', description: '本地开发', origin: 'local', originLabel: '本地开发', originDetail: '<local-path>', gitPinned: null, isSelf: false, declaredCapabilities: ['fs:read'], dir: localDir },
    { id: 'plugin::@deepseek-ai/dsh-official', name: '@deepseek-ai/dsh-official', entryId: '@deepseek-ai/dsh-official', version: '0.3.0', description: '官方', origin: 'official', originLabel: '官方内置', originDetail: '官方内置', gitPinned: null, isSelf: false, declaredCapabilities: null, dir: officialDir },
    { id: 'plugin::dsh-safe-check', name: 'dsh-safe-check', entryId: 'dsh-safe-check', version: '0.1.0', description: '自己', origin: 'community', originLabel: 'npm 社区', originDetail: '0.1.0', gitPinned: null, isSelf: true, declaredCapabilities: null, dir: selfDir },
  ]
  const skills = [
    { id: 'skill::user-dsh::skill-high', name: 'skill-high', source: 'user-dsh', sourceLabel: '全局技能 (~/.dsh/skills)', isLocalAuthor: false, isOfficial: false, ownerPlugin: null, dir: skillHighDir },
    { id: 'skill::user-dsh::skill-local', name: 'skill-local', source: 'user-dsh', sourceLabel: '全局技能 (~/.dsh/skills)', isLocalAuthor: true, isOfficial: false, ownerPlugin: null, dir: skillLocalDir },
    { id: 'skill::bundled::skill-official', name: 'skill-official', source: 'bundled', sourceLabel: '官方内置', isLocalAuthor: false, isOfficial: true, ownerPlugin: null, dir: skillOfficialDir },
  ]
  let listCalls = 0
  const adapter = {
    dshVersion: '0.3.0-rc.4',
    profileName: 'desktop',
    listPlugins: async () => { listCalls += 1; return plugins },
    listSkills: async () => skills,
  }
  const report = await buildReport(adapter, { intensity: 'standard', includeOfficial: false, now: new Date('2026-12-26T09:15:00.000Z') })

  assert.equal(report.ok, true)
  assert.equal(report.schemaVersion, 1)
  assert.equal(report.version, '0.2.0')
  assert.equal(report.generatedAt, '2026-12-26T09:15:00.000Z')
  assert.deepEqual(report.options, { intensity: 'standard', includeOfficial: false })
  assert.deepEqual(report.host, { dshVersion: '0.3.0-rc.4', profileName: 'desktop', readOnly: true, agentTools: 0, capabilities: ['fs:read', 'network:ingress'] })

  assert.equal(report.summary.plugins.total, 5)
  assert.equal(report.summary.plugins.scanned, 3)
  assert.equal(report.summary.plugins.skippedOfficial, 1)
  assert.equal(report.summary.plugins.skippedSelf, 1)
  assert.equal(report.summary.plugins.localDevCount, 1)
  assert.equal(report.summary.plugins.highRiskCount, 1)
  assert.equal(report.summary.plugins.mediumRiskCount, 1)
  assert.equal(report.summary.plugins.cleanCount, 1)
  assert.equal(report.summary.plugins.incompleteCount, 0)

  assert.equal(report.summary.skills.total, 3)
  assert.equal(report.summary.skills.scanned, 2)
  assert.equal(report.summary.skills.skippedOfficial, 1)
  assert.equal(report.summary.skills.localAuthorCount, 1)
  assert.equal(report.summary.skills.highRiskCount, 1)
  assert.equal(report.summary.skills.mediumRiskCount, 1)
  assert.equal(report.summary.skills.cleanCount, 0)

  assert.equal(report.summary.verdict, 'attention')
  assert.ok(report.summary.headline.includes('高危'))
  assert.ok(report.summary.headline.includes('中危'))
  assert.ok(report.summary.findings.high >= 1)
  assert.ok(report.summary.findings.devSelfCheck >= 2)

  const highPlugin = report.plugins.find((p) => p.name === 'demo-high')
  assert.equal(highPlugin.status, 'high')
  assert.ok(highPlugin.findings.some((f) => f.ruleId === 'HTTP_AUTH_DISABLED'))
  assert.ok(Array.isArray(highPlugin.observations))
  assert.equal(highPlugin.findings.every((f) => /^[0-9a-f]{16}$/.test(f.fingerprint)), true)
  assert.equal(report.plugins[0].name, 'demo-high')
  assert.equal(report.plugins[report.plugins.length - 1].status, 'skipped')

  const localPlugin = report.plugins.find((p) => p.name === 'demo-local')
  assert.equal(localPlugin.originDetail, '<local-path>')
  assert.ok(localPlugin.findings.some((f) => f.ruleId === 'DEV_HARDCODED_LOCAL_PATH' && f.scope === 'dev-selfcheck'))
  const selfEntry = report.plugins.find((p) => p.name === 'dsh-safe-check')
  assert.equal(selfEntry.skipped, true)
  assert.equal(selfEntry.skipReason, 'self')

  const skillHigh = report.skills.find((s) => s.name === 'skill-high')
  assert.equal(skillHigh.status, 'high')
  assert.ok(skillHigh.findings.some((f) => f.ruleId === 'SKILL_HIDDEN_UNICODE'))
  const skillLocal = report.skills.find((s) => s.name === 'skill-local')
  assert.ok(skillLocal.findings.some((f) => f.ruleId === 'DEV_HARDCODED_LOCAL_PATH'))

  const serialized = JSON.stringify(report)
  assert.equal(serialized.includes(base), false)
  assert.equal(serialized.includes('alice'), false)
  assert.equal(serialized.includes('Administrator'), false)
  assert.equal(serialized.includes('abcdefghijklmnopqrstuvwxyz'), false)
  assert.equal(report.plugins.every((p) => !('dir' in p) && !('manifest' in p)), true)

  const withOfficial = await buildReport(adapter, { intensity: 'deep', includeOfficial: true })
  assert.equal(withOfficial.options.intensity, 'deep')
  assert.equal(withOfficial.options.includeOfficial, true)
  assert.equal(withOfficial.summary.plugins.skippedOfficial, 0)
  assert.ok(withOfficial.plugins.some((p) => p.name === '@deepseek-ai/dsh-official' && p.skipped === false))
  assert.ok(withOfficial.skills.some((s) => s.name === 'skill-official' && s.skipped === false))
  assert.ok(listCalls >= 2)
})

test('buildReport is zero-throw when adapter fails', async () => {
  const report = await buildReport({ listPlugins: async () => { throw new Error('boom at C:\\Users\\alice\\x') }, listSkills: async () => [] })
  assert.equal(report.ok, true)
  assert.equal(report.plugins.length, 0)
  assert.ok(report.warnings.length > 0)
  assert.equal(JSON.stringify(report).includes('alice'), false)
  assert.equal(report.summary.verdict, 'clean')
})

test('dsh-safe-check self-scan against own published surface yields zero high/medium findings', async () => {
  const walk = await walkPluginFiles('.', BUDGETS.standard)
  const published = walk.files.filter((file) => file.path === 'package.json' || file.path.startsWith('lib/') || file.path === 'client.js')
  const analysis = analyzePlugin({
    id: 'plugin::dsh-safe-check',
    name: 'dsh-safe-check',
    origin: 'community',
    gitPinned: null,
    manifest: walk.manifest,
    declaredCapabilities: walk.manifest?.dsh?.capabilities ?? null,
    files: published,
    rootEntries: walk.rootEntries,
  })
  const risky = analysis.findings.filter((f) => f.severity === 'high' || f.severity === 'medium')
  assert.deepEqual(risky, [])
  assert.ok(analysis.observations.every((o) => o.kind === 'http-routes' || o.kind === 'outbound-domains'))
})

test('buildReport preserves structural fields and keeps relative file paths intact', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-report-paths-'))
  const dir = await writePlugin(base, '@scope/demo-paths', { name: '@scope/demo-paths', version: '1.0.0', dsh: { capabilities: ['fs:read'] } }, {
    'lib/tmp/foo.js': "const k = 'sk-abcdefghijklmnopqrstuvwxyz123456'\n",
  })
  const adapter = {
    dshVersion: '0.3.0',
    profileName: 'desktop',
    listPlugins: async () => [{
      id: 'plugin::@scope/demo-paths', name: '@scope/demo-paths', entryId: '@scope/demo-paths', version: '1.0.0',
      description: 'demo', origin: 'community', originLabel: 'npm 社区', originDetail: '^1.0.0', gitPinned: null,
      isSelf: false, declaredCapabilities: ['fs:read'], dir,
    }],
    listSkills: async () => [],
  }
  const report = await buildReport(adapter, { now: new Date('2026-12-26T09:15:00.000Z') })
  const plugin = report.plugins[0]
  assert.equal(plugin.id, 'plugin::@scope/demo-paths')
  assert.equal(plugin.origin, 'community')
  assert.deepEqual(plugin.declaredCapabilities, ['fs:read'])
  const finding = plugin.findings.find((f) => f.ruleId === 'HARDCODED_SECRET')
  assert.ok(finding)
  assert.equal(finding.file, 'lib/tmp/foo.js')
  assert.equal(finding.file.includes('<local-path>'), false)
  assert.match(finding.fingerprint, /^[0-9a-f]{16}$/)
})

test('buildReport scans DSH 0.4 single-file skills and keeps missing locations incomplete', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sc-report-single-'))
  const tip = join(base, 'tip.md')
  await writeFile(tip, '---\nname: tip-skill\n---\n正文 \u200B 隐藏\n')
  const cleanTip = join(base, 'clean-tip.md')
  await writeFile(cleanTip, '# clean\n')
  const missingTip = join(base, 'missing.md')
  const skills = [
    { id: 'skill::user-dsh::tip-skill', name: 'tip-skill', source: 'user-dsh', sourceLabel: '全局技能 (~/.dsh/skills)', isLocalAuthor: false, isOfficial: false, ownerPlugin: null, dir: null, skillFile: tip },
    { id: 'skill::virtual::clean-tip', name: 'clean-tip', source: 'virtual', sourceLabel: '宿主虚拟技能', isLocalAuthor: false, isOfficial: false, ownerPlugin: null, dir: null, skillFile: cleanTip },
    { id: 'skill::virtual::missing-tip', name: 'missing-tip', source: 'virtual', sourceLabel: '宿主虚拟技能', isLocalAuthor: false, isOfficial: false, ownerPlugin: null, dir: null, skillFile: missingTip },
    { id: 'skill::virtual::no-location', name: 'no-location', source: 'virtual', sourceLabel: '宿主虚拟技能', isLocalAuthor: false, isOfficial: false, ownerPlugin: null, dir: null, skillFile: null },
  ]
  const report = await buildReport({
    dshVersion: '0.4.0-rc.1',
    profileName: 'desktop',
    listPlugins: async () => [],
    listSkills: async () => skills,
  }, { now: new Date('2026-12-27T00:00:00.000Z') })
  const byName = new Map(report.skills.map((skill) => [skill.name, skill]))
  assert.equal(report.host.dshVersion, '0.4.0-rc.1')

  const tipEntry = byName.get('tip-skill')
  assert.equal(tipEntry.status, 'high')
  assert.equal(tipEntry.scriptCount, 0)
  assert.equal(tipEntry.scanStats.filesScanned, 1)
  assert.equal(tipEntry.scanStats.incomplete, false)
  assert.ok(tipEntry.findings.some((f) => f.ruleId === 'SKILL_HIDDEN_UNICODE' && f.file === 'tip.md'))

  const cleanEntry = byName.get('clean-tip')
  assert.equal(cleanEntry.status, 'clean')
  assert.equal(cleanEntry.scriptCount, 0)
  assert.equal(cleanEntry.scanStats.incomplete, false)
  assert.equal(cleanEntry.scanStats.filesScanned, 1)

  const missingEntry = byName.get('missing-tip')
  assert.equal(missingEntry.status, 'incomplete')
  assert.equal(missingEntry.scanStats.incomplete, true)
  assert.ok(missingEntry.scanStats.reasons.length > 0)

  const noLocation = byName.get('no-location')
  assert.equal(noLocation.status, 'incomplete')
  assert.equal(noLocation.scanStats.incomplete, true)
  assert.ok(report.warnings.some((warning) => warning.includes('missing-tip')))
  assert.equal(JSON.stringify(report).includes(base), false)
})
