import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUDGETS, budgetFor, listScriptFiles, maskJsComments, packageSegments, walkPluginFiles, walkSkillFiles } from '../lib/walker.js'

test('budgets match spec tiers', () => {
  assert.deepEqual(BUDGETS.standard, { maxFiles: 300, maxBytes: 3 * 1024 * 1024, maxSingleFileBytes: 512 * 1024, maxWalkEntries: 5000, timeBudgetMs: 2500 })
  assert.deepEqual(BUDGETS.deep, { maxFiles: 1500, maxBytes: 12 * 1024 * 1024, maxSingleFileBytes: 1.5 * 1024 * 1024, maxWalkEntries: 20000, timeBudgetMs: 5000 })
  assert.equal(budgetFor('deep'), BUDGETS.deep)
  assert.equal(budgetFor('nope'), BUDGETS.standard)
})

test('packageSegments validates npm names and rejects traversal', () => {
  assert.deepEqual(packageSegments('some-pkg'), ['some-pkg'])
  assert.deepEqual(packageSegments('@scope/pkg'), ['@scope', 'pkg'])
  for (const bad of ['..', '../evil', 'a/b/c', '@/x', '@scope/../x', 'a b', '', null, 'pkg/..']) {
    assert.equal(packageSegments(bad), null, String(bad))
  }
})

test('maskJsComments preserves line numbers and skips strings/templates', () => {
  const src = [
    "const a = 'http://x // not comment' // real comment",
    'const b = "/* not comment */"',
    'const c = `multi',
    '// inside template',
    '/* inside template */`',
    '/* block',
    'still comment */ const d = 1 // tail',
  ].join('\n')
  const masked = maskJsComments(src)
  assert.equal(masked.length, src.length)
  assert.equal((masked.match(/\n/g) || []).length, (src.match(/\n/g) || []).length)
  assert.ok(masked.includes("'http://x // not comment'"))
  assert.ok(masked.includes('"/* not comment */"'))
  assert.ok(masked.includes('// inside template'))
  assert.equal(masked.includes('real comment'), false)
  assert.equal(masked.includes('still comment'), false)
  assert.equal(masked.split('\n').length, 7)
  assert.ok(masked.split('\n')[6].includes('const d = 1'))
})

test('walkPluginFiles scans allowed sources, skips noise and applies budgets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sc-walk-'))
  await mkdir(join(root, 'lib'), { recursive: true })
  await mkdir(join(root, 'config'), { recursive: true })
  await mkdir(join(root, 'node_modules', 'dep'), { recursive: true })
  await mkdir(join(root, 'test'), { recursive: true })
  await mkdir(join(root, 'fixtures'), { recursive: true })
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'demo-pkg', version: '1.0.0', scripts: { postinstall: 'node build.js' } }))
  await writeFile(join(root, 'lib', 'index.js'), 'export const x = 1\n')
  await writeFile(join(root, 'lib', 'helper.ts'), 'export const y: number = 2\n')
  await writeFile(join(root, 'lib', 'index.test.js'), 'test noise\n')
  await writeFile(join(root, 'scripts-check.sh'), 'echo hi\n')
  await mkdir(join(root, 'scripts'), { recursive: true })
  await writeFile(join(root, 'scripts', 'setup.sh'), 'echo setup\n')
  await writeFile(join(root, 'config', 'app.json'), '{"ok":true}')
  await writeFile(join(root, 'deep.json'), '{"root":true}')
  await writeFile(join(root, 'node_modules', 'dep', 'index.js'), 'noise')
  await writeFile(join(root, 'test', 'a.js'), 'noise')
  await writeFile(join(root, 'fixtures', 'b.js'), 'noise')
  await writeFile(join(root, 'README.md'), '# demo')
  try { await symlink(join(root, 'lib', 'index.js'), join(root, 'lib', 'link.js')) } catch {}

  const result = await walkPluginFiles(root, BUDGETS.standard)
  const paths = result.files.map((file) => file.path).sort()
  assert.equal(result.manifest.name, 'demo-pkg')
  assert.ok(paths.includes('package.json'))
  assert.ok(paths.includes('lib/index.js'))
  assert.ok(paths.includes('lib/helper.ts'))
  assert.ok(paths.includes('scripts/setup.sh'))
  assert.ok(paths.includes('config/app.json'))
  assert.ok(paths.includes('deep.json'))
  assert.equal(paths.includes('lib/index.test.js'), false)
  assert.equal(paths.includes('node_modules/dep/index.js'), false)
  assert.equal(paths.includes('test/a.js'), false)
  assert.equal(paths.includes('fixtures/b.js'), false)
  assert.equal(paths.includes('lib/link.js'), false)
  assert.equal(result.stats.truncated, false)
  assert.equal(result.stats.incomplete, false)
  assert.equal(result.stats.filesScanned, result.files.length)
  assert.ok(result.rootEntries.includes('package.json'))

  const limited = await walkPluginFiles(root, { ...BUDGETS.standard, maxFiles: 2 })
  assert.equal(limited.files.length <= 2, true)
  assert.equal(limited.stats.truncated, true)
  assert.equal(limited.stats.incomplete, true)
  assert.ok(limited.stats.reasons.length > 0)

  const tiny = await walkPluginFiles(root, { ...BUDGETS.standard, maxSingleFileBytes: 3 })
  assert.equal(tiny.stats.truncated, true)
  assert.ok(tiny.stats.reasons.some((reason) => reason.includes('单文件')))

  const walkEntries = await walkPluginFiles(root, { ...BUDGETS.standard, maxWalkEntries: 2 })
  assert.equal(walkEntries.stats.truncated, true)
})

test('listScriptFiles and walkSkillFiles read skill docs and scripts safely', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sc-skill-'))
  await mkdir(join(root, 'scripts'), { recursive: true })
  await writeFile(join(root, 'SKILL.md'), '---\nname: demo-skill\ndescription: demo\n---\n# Demo\n')
  await writeFile(join(root, 'scripts', 'run.sh'), 'echo run\n')
  await writeFile(join(root, 'scripts', 'helper.py'), 'print(1)\n')
  await writeFile(join(root, 'note.txt'), 'ignored')
  const listed = await listScriptFiles(root)
  assert.deepEqual(listed.scripts.sort(), ['scripts/helper.py', 'scripts/run.sh'])
  const walked = await walkSkillFiles(root)
  assert.deepEqual(walked.files.map((file) => file.path).sort(), ['SKILL.md', 'scripts/helper.py', 'scripts/run.sh'])
  assert.equal(walked.stats.incomplete, false)
  const shallow = await walkSkillFiles(root, { maxDepth: 0 })
  assert.equal(shallow.files.some((f) => f.path.includes('scripts/')), false)
  assert.equal(shallow.files.some((f) => f.path === 'SKILL.md'), true)
})

test('maskJsComments handles regex literals and template ${} without losing sync', () => {
  const src = [
    'const r = /foo\\/*/; // tail one',
    'const q = /[\'"]/; // tail two',
    'const t = \`a \${b + { c: 1 }} d // not comment\`',
    '/* block */ const ok = 1',
  ].join('\n')
  const masked = maskJsComments(src)
  assert.equal(masked.length, src.length)
  assert.equal(masked.includes('// tail one'), false)
  assert.equal(masked.includes('// tail two'), false)
  assert.ok(masked.includes('// not comment'))
  assert.equal(masked.includes('block'), false)
  assert.ok(masked.includes('const ok = 1'))
})

test('walkPluginFiles strips UTF-8 BOM and realpath containment blocks escapes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sc-bom-'))
  await writeFile(join(root, 'package.json'), '\uFEFF' + JSON.stringify({ name: 'bom-pkg', version: '1.0.0' }))
  await writeFile(join(root, 'index.js'), 'export const ok = 1\n')
  const result = await walkPluginFiles(root, BUDGETS.standard)
  assert.equal(result.manifest.name, 'bom-pkg')

  const outside = await mkdtemp(join(tmpdir(), 'sc-out-'))
  await writeFile(join(outside, 'SKILL.md'), '# outside')
  let reads = 0
  const fakeIo = {
    readFile: async () => { reads += 1; return 'x' },
    readdir: async () => [{ name: 'SKILL.md', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }],
    stat: async () => ({ size: 10, isDirectory: () => false, isFile: () => true }),
    realpath: async (p) => (p.includes('SKILL.md') ? join(outside, 'SKILL.md') : root),
  }
  const escaped = await walkSkillFiles(root, {}, fakeIo)
  assert.equal(reads, 0)
  assert.equal(escaped.files.some((f) => f.path === 'SKILL.md'), false)
  assert.equal(escaped.stats.incomplete, true)
  const noRealpath = await walkSkillFiles(root, {}, {
    readFile: async () => '# ok',
    readdir: async () => [{ name: 'SKILL.md', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }],
    stat: async () => ({ size: 4, isDirectory: () => false, isFile: () => true }),
  })
  assert.equal(noRealpath.files.some((f) => f.path === 'SKILL.md'), true)
})
