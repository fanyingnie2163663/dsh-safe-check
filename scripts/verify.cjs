#!/usr/bin/env node
'use strict'
/**
 * 安检官 (dsh-safe-check) verification entry.
 *
 * Usage:
 *   node scripts/verify.cjs               # syntax check + unit tests
 *   node scripts/verify.cjs --syntax-only # syntax check only
 *   node scripts/verify.cjs --coverage    # syntax check + tests with coverage
 */
const { existsSync, readdirSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = resolve(__dirname, '..')
const ARGS = process.argv.slice(2)
const SYNTAX_ONLY = ARGS.includes('--syntax-only')
const COVERAGE = ARGS.includes('--coverage')

function listFiles(relativeDir, predicate) {
  const absoluteDir = join(ROOT, relativeDir)
  if (!existsSync(absoluteDir)) return []
  return readdirSync(absoluteDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && predicate(entry.name))
    .map((entry) => join(relativeDir, entry.name))
    .sort()
}

function collectSources() {
  const files = [
    ...listFiles('lib', (name) => /\.(?:js|mjs|cjs)$/.test(name)),
    ...listFiles('scripts', (name) => /\.(?:js|mjs|cjs)$/.test(name)),
    ...listFiles('test', (name) => /\.test\.(?:js|mjs|cjs)$/.test(name)),
  ]
  if (existsSync(join(ROOT, 'client.js'))) files.push('client.js')
  return files
}

function collectTests() {
  return listFiles('test', (name) => name.endsWith('.test.js'))
}

function checkSyntax(relativeFile) {
  const result = spawnSync(process.execPath, ['--check', join(ROOT, relativeFile)], { encoding: 'utf8' })
  return {
    ok: result.status === 0,
    output: [result.stdout, result.stderr].filter((text) => typeof text === 'string' && text.trim() !== '').join('\n').trim(),
  }
}

function main() {
  console.log('[safe-check] 语法检查（node --check）')
  const sources = collectSources()
  if (sources.length === 0) {
    console.error('[safe-check] 未找到任何源码文件。')
    process.exit(1)
  }
  let failures = 0
  for (const file of sources) {
    const result = checkSyntax(file)
    if (result.ok) {
      console.log('  ✔ ' + file)
    } else {
      failures += 1
      console.error('  ✖ ' + file)
      if (result.output !== '') console.error(result.output.replace(/^/gm, '    '))
    }
  }
  if (!existsSync(join(ROOT, 'client.js'))) {
    console.log('[safe-check] 提示：client.js 尚未交付，已跳过前端语法检查。')
  }
  if (failures > 0) {
    console.error('[safe-check] 语法检查失败：' + failures + ' 个文件未通过。')
    process.exit(1)
  }
  console.log('[safe-check] 语法检查通过：' + sources.length + ' 个文件。')

  if (SYNTAX_ONLY) return

  const tests = collectTests()
  if (tests.length === 0) {
    console.error('[safe-check] 未找到 test/*.test.js。')
    process.exit(1)
  }
  console.log('[safe-check] 单元测试（node --test' + (COVERAGE ? ' --experimental-test-coverage' : '') + '）：' + tests.length + ' 个测试文件')
  const testArgs = ['--test']
  if (COVERAGE) testArgs.push('--experimental-test-coverage')
  for (const file of tests) testArgs.push(join(ROOT, file))
  const result = spawnSync(process.execPath, testArgs, { cwd: ROOT, stdio: 'inherit' })
  if (result.error) {
    console.error('[safe-check] 启动单元测试失败：' + String(result.error.message || result.error))
    process.exit(1)
  }
  if (result.status !== 0) {
    console.error('[safe-check] 单元测试失败（exit code ' + String(result.status) + '）。')
    process.exit(result.status === null ? 1 : result.status)
  }
  console.log('[safe-check] 单元测试全部通过。')
}

main()
