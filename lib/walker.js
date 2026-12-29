/**
 * 安全只读源码遍历器 + 轻量 JS 注释遮罩。
 * 只调用只读文件系统接口；永不跟随插件内部软链，永不写盘、永不执行被扫描代码。
 * @module dsh-safe-check/walker
 */
import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path'

export const BUDGETS = Object.freeze({
  standard: Object.freeze({
    maxFiles: 300,
    maxBytes: 3 * 1024 * 1024,
    maxSingleFileBytes: 512 * 1024,
    maxWalkEntries: 5000,
    timeBudgetMs: 2500,
  }),
  deep: Object.freeze({
    maxFiles: 1500,
    maxBytes: 12 * 1024 * 1024,
    maxSingleFileBytes: 1.5 * 1024 * 1024,
    maxWalkEntries: 20000,
    timeBudgetMs: 5000,
  }),
})

export function budgetFor(intensity) {
  return intensity === 'deep' ? BUDGETS.deep : BUDGETS.standard
}

const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts'])
const SCRIPT_EXTS = new Set(['.sh', '.ps1', '.py'])
const JSON_EXTS = new Set(['.json'])
const SKIP_DIRS = new Set(['node_modules', '.git', 'test', 'tests', '__tests__', 'fixtures'])
const TEST_FILE = /\.(?:test|spec)\./i
const MAX_JSON_BYTES = 64 * 1024
const MAX_MANIFEST_BYTES = 512 * 1024

const DEFAULT_IO = Object.freeze({ lstat, readFile, readdir, stat, realpath })

function ioOf(io) {
  if (!io || typeof io !== 'object') return DEFAULT_IO
  return {
    lstat: typeof io.lstat === 'function' ? io.lstat : lstat,
    readFile: typeof io.readFile === 'function' ? io.readFile : readFile,
    readdir: typeof io.readdir === 'function' ? io.readdir : readdir,
    stat: typeof io.stat === 'function' ? io.stat : stat,
    realpath: typeof io.realpath === 'function' ? io.realpath : null,
  }
}

function withinRealRoot(rootReal, targetReal) {
  try {
    const rel = relative(rootReal, targetReal)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  } catch {
    return false
  }
}

async function resolveRealRoot(readers, rootDir) {
  if (typeof readers.realpath !== 'function') return null
  try {
    return await readers.realpath(rootDir)
  } catch {
    return null
  }
}

async function isInsideRealRoot(readers, rootReal, absPath) {
  if (typeof readers.realpath !== 'function') return true
  if (rootReal === null) return false
  try {
    const targetReal = await readers.realpath(absPath)
    return withinRealRoot(rootReal, targetReal)
  } catch {
    return false
  }
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readText(io, file) {
  const raw = await io.readFile(file, 'utf8')
  if (typeof raw === 'string') return raw
  if (Buffer.isBuffer(raw)) return raw.toString('utf8')
  return String(raw ?? '')
}

/**
 * 严格校验 npm 包名（含 @scope/pkg），拒绝 ..、斜杠越界与非法字符。
 * @param {unknown} name
 * @returns {string[] | null}
 */
export function packageSegments(name) {
  if (typeof name !== 'string' || name === '' || name.length > 214) return null
  const parts = name.split('/')
  if (parts.length > 2) return null
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (index === 0 && parts.length === 2) {
      if (!/^@[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part)) return null
      continue
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part) || part.includes('..')) return null
  }
  return parts
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof', 'instanceof', 'in', 'of',
  'new', 'do', 'else', 'yield', 'await', 'default',
])
const REGEX_LEAD_CHARS = new Set(['=', '(', '[', '{', ',', ':', ';', '!', '&', '|', '?', '+', '-', '*', '%', '^', '~', '<', '>'])

/**
 * JS/TS 单遍注释遮罩：保留全部字符位置与换行符（行号 1:1），
 * 注释内容替换为空格，同时跳过字符串、模板字符串（含 ${...}）与正则字面量里的注释符号。
 * @param {unknown} source
 * @returns {string}
 */
export function maskJsComments(source) {
  const text = typeof source === 'string' ? source : ''
  const out = []
  let state = 'code'
  let i = 0
  let canStartRegex = true
  const templateBraces = []
  while (i < text.length) {
    const ch = text[i]
    const next = i + 1 < text.length ? text[i + 1] : ''
    if (state === 'code') {
      if (templateBraces.length > 0) {
        if (ch === '{') {
          templateBraces[templateBraces.length - 1] += 1
          out.push(ch)
          i += 1
          canStartRegex = true
          continue
        }
        if (ch === '}') {
          const top = templateBraces[templateBraces.length - 1]
          if (top === 0) {
            templateBraces.pop()
            out.push(ch)
            i += 1
            state = 'template'
            canStartRegex = false
            continue
          }
          templateBraces[templateBraces.length - 1] = top - 1
          out.push(ch)
          i += 1
          canStartRegex = false
          continue
        }
      }
      if (ch === '/' && next === '/') {
        out.push(' ', ' ')
        i += 2
        state = 'line'
        continue
      }
      if (ch === '/' && next === '*') {
        out.push(' ', ' ')
        i += 2
        state = 'block'
        continue
      }
      if (ch === "'") { out.push(ch); i += 1; state = 'single'; continue }
      if (ch === '"') { out.push(ch); i += 1; state = 'double'; continue }
      if (ch === '`') { out.push(ch); i += 1; state = 'template'; continue }
      if (ch === '/' && canStartRegex) {
        out.push(ch)
        i += 1
        let inClass = false
        while (i < text.length) {
          const rc = text[i]
          if (rc === '\n' || rc === '\r') break
          out.push(rc)
          i += 1
          if (rc === '\\') {
            if (i < text.length) { out.push(text[i]); i += 1 }
            continue
          }
          if (rc === '[') { inClass = true; continue }
          if (rc === ']') { inClass = false; continue }
          if (rc === '/' && !inClass) break
        }
        while (i < text.length && /[A-Za-z]/.test(text[i])) { out.push(text[i]); i += 1 }
        canStartRegex = false
        continue
      }
      if (/[A-Za-z_$]/.test(ch)) {
        let j = i
        while (j < text.length && /[A-Za-z0-9_$]/.test(text[j])) j += 1
        const word = text.slice(i, j)
        for (let k = i; k < j; k += 1) out.push(text[k])
        i = j
        canStartRegex = REGEX_PREFIX_KEYWORDS.has(word)
        continue
      }
      if (/[0-9]/.test(ch)) {
        let j = i
        while (j < text.length && /[0-9A-Za-z._]/.test(text[j])) j += 1
        for (let k = i; k < j; k += 1) out.push(text[k])
        i = j
        canStartRegex = false
        continue
      }
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        out.push(ch)
        i += 1
        continue
      }
      if (ch === ')' || ch === ']' || ch === '}') {
        out.push(ch)
        i += 1
        canStartRegex = false
        continue
      }
      if (ch === '/') {
        out.push(ch)
        i += 1
        canStartRegex = true
        continue
      }
      out.push(ch)
      i += 1
      canStartRegex = REGEX_LEAD_CHARS.has(ch)
      continue
    }
    if (state === 'line') {
      if (ch === '\n' || ch === '\r') { out.push(ch); state = 'code' } else out.push(' ')
      i += 1
      continue
    }
    if (state === 'block') {
      if (ch === '*' && next === '/') {
        out.push(' ', ' ')
        i += 2
        state = 'code'
        continue
      }
      out.push(ch === '\n' || ch === '\r' ? ch : ' ')
      i += 1
      continue
    }
    if (state === 'template') {
      if (ch === '\\') {
        out.push(ch)
        i += 1
        if (i < text.length) { out.push(text[i]); i += 1 }
        continue
      }
      if (ch === '`') {
        out.push(ch)
        i += 1
        state = 'code'
        canStartRegex = false
        continue
      }
      if (ch === '$' && next === '{') {
        out.push('$', '{')
        i += 2
        templateBraces.push(0)
        state = 'code'
        canStartRegex = true
        continue
      }
      out.push(ch)
      i += 1
      continue
    }
    const quote = state === 'single' ? "'" : '"'
    out.push(ch)
    i += 1
    if (ch === '\\') {
      if (i < text.length) { out.push(text[i]); i += 1 }
      continue
    }
    if (ch === quote) { state = 'code'; canStartRegex = false; continue }
    if (ch === '\n' || ch === '\r') { state = 'code'; canStartRegex = false; continue }
  }
  return out.join('')
}

function uniquePush(list, message) {
  if (!list.includes(message)) list.push(message)
}

function sortEntries(entries) {
  return [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/**
 * 安全只读遍历插件目录。
 * @param {string} rootDir
 * @param {object} [budget]
 * @param {{ readFile?: Function, readdir?: Function, stat?: Function }} [io]
 * @returns {Promise<{ manifest: object | null, files: Array<{ path: string, content: string, bytes: number }>, rootEntries: string[], stats: { filesScanned: number, bytesRead: number, truncated: boolean, incomplete: boolean, reasons: string[] } }>}
 */
export async function walkPluginFiles(rootDir, budget = BUDGETS.standard, io) {
  const readers = ioOf(io)
  const limits = {
    maxFiles: Number.isFinite(budget?.maxFiles) ? budget.maxFiles : BUDGETS.standard.maxFiles,
    maxBytes: Number.isFinite(budget?.maxBytes) ? budget.maxBytes : BUDGETS.standard.maxBytes,
    maxSingleFileBytes: Number.isFinite(budget?.maxSingleFileBytes) ? budget.maxSingleFileBytes : BUDGETS.standard.maxSingleFileBytes,
    maxWalkEntries: Number.isFinite(budget?.maxWalkEntries) ? budget.maxWalkEntries : BUDGETS.standard.maxWalkEntries,
    timeBudgetMs: Number.isFinite(budget?.timeBudgetMs) ? budget.timeBudgetMs : BUDGETS.standard.timeBudgetMs,
  }
  const startedAt = Date.now()
  const reasons = []
  let truncated = false
  let incomplete = false
  const mark = (reason) => {
    truncated = true
    incomplete = true
    if (reason) uniquePush(reasons, reason)
  }

  const rootInfo = await readers.stat(rootDir)
  if (!isRecord(rootInfo) || typeof rootInfo.isDirectory !== 'function' || !rootInfo.isDirectory()) {
    throw new Error('根目录不存在或不是目录')
  }
  const rootReal = await resolveRealRoot(readers, rootDir)

  const files = []
  let filesScanned = 0
  let bytesRead = 0
  const rootEntries = []

  // package.json 先行体积检查后读取
  let manifest = null
  let manifestContent = null
  try {
    const manifestPath = join(rootDir, 'package.json')
    if (!(await isInsideRealRoot(readers, rootReal, manifestPath))) {
      mark('package.json 指向根目录之外，已跳过解析')
    } else {
    const info = await readers.stat(manifestPath)
    const size = typeof info?.size === 'number' ? info.size : 0
    if (size > MAX_MANIFEST_BYTES || size > limits.maxSingleFileBytes) {
      mark('package.json 超过体积上限，已跳过解析')
    } else {
      const text = (await readText(readers, manifestPath)).replace(/^\uFEFF/, '')
      manifestContent = text
      try {
        const parsed = JSON.parse(text)
        if (isRecord(parsed)) manifest = parsed
      } catch {
        uniquePush(reasons, 'package.json 不是合法 JSON')
        incomplete = true
      }
    }
    }
  } catch {
    // 没有 package.json 也继续扫描源码
  }

  // 收集候选源码文件
  const candidates = []
  const queue = ['']
  let entriesSeen = 0
  let candidateLimitHit = false
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const relativeDir = queue[cursor]
    const absoluteDir = relativeDir === '' ? rootDir : join(rootDir, ...relativeDir.split('/'))
    let entries
    try {
      entries = await readers.readdir(absoluteDir, { withFileTypes: true })
    } catch {
      if (relativeDir === '') throw new Error('无法读取插件根目录')
      uniquePush(reasons, '部分子目录无法读取：' + relativeDir)
      incomplete = true
      continue
    }
    const list = sortEntries(Array.isArray(entries) ? entries : [])
    for (const entry of list) {
      entriesSeen += 1
      if (entriesSeen > limits.maxWalkEntries) {
        mark('目录项超过上限（' + limits.maxWalkEntries + '）')
        candidateLimitHit = true
        break
      }
      if (relativeDir === '') rootEntries.push(String(entry.name))
      if (typeof entry?.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue
      const childRelative = relativeDir === '' ? entry.name : relativeDir + '/' + entry.name
      if (typeof entry?.isDirectory === 'function' && entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue
        queue.push(childRelative)
        continue
      }
      if (typeof entry?.isFile !== 'function' || !entry.isFile()) continue
      if (TEST_FILE.test(entry.name)) continue
      const ext = extname(entry.name).toLowerCase()
      if (ext === '.json') {
        if (entry.name === 'package-lock.json' || entry.name === 'pnpm-lock.yaml') continue
        const atRoot = relativeDir === ''
        const inConfig = relativeDir === 'config' || relativeDir.startsWith('config/')
        if (!atRoot && !inConfig) continue
        if (inConfig) {
          // config 下小 JSON 在读取阶段再做体积上限判断
        }
      } else if (!CODE_EXTS.has(ext) && !SCRIPT_EXTS.has(ext)) {
        continue
      }
      if (childRelative === 'package.json') continue
      candidates.push({ path: childRelative, ext })
      if (candidates.length > limits.maxFiles - 1) {
        mark('文件数超过上限（' + limits.maxFiles + '）')
        candidateLimitHit = true
        break
      }
    }
    if (candidateLimitHit) break
  }

  // 先计入 package.json
  if (manifestContent !== null) {
    const size = Buffer.byteLength(manifestContent, 'utf8')
    if (filesScanned < limits.maxFiles && bytesRead + size <= limits.maxBytes) {
      files.push({ path: 'package.json', content: manifestContent, bytes: size })
      filesScanned += 1
      bytesRead += size
    } else {
      mark('扫描总字节超过上限（' + limits.maxBytes + '）')
    }
  }

  for (const candidate of candidates) {
    if (filesScanned >= limits.maxFiles) {
      mark('文件数超过上限（' + limits.maxFiles + '）')
      break
    }
    if (Date.now() - startedAt > limits.timeBudgetMs) {
      mark('扫描超过软时间上限（' + limits.timeBudgetMs + 'ms）')
      break
    }
    const absolutePath = join(rootDir, ...candidate.path.split('/'))
    try {
      if (!(await isInsideRealRoot(readers, rootReal, absolutePath))) {
        mark('候选文件指向根目录之外：' + candidate.path)
        continue
      }
      const info = await readers.stat(absolutePath)
      const size = typeof info?.size === 'number' && Number.isFinite(info.size) ? info.size : -1
      if (size < 0) {
        uniquePush(reasons, '无法读取文件大小：' + candidate.path)
        incomplete = true
        continue
      }
      const singleCap = candidate.ext === '.json' ? Math.min(MAX_JSON_BYTES, limits.maxSingleFileBytes) : limits.maxSingleFileBytes
      if (size > singleCap) {
        mark('单文件超过大小上限：' + candidate.path)
        continue
      }
      if (bytesRead + size > limits.maxBytes) {
        mark('扫描总字节超过上限（' + limits.maxBytes + '）')
        break
      }
      const content = await readText(readers, absolutePath)
      const actualBytes = Buffer.byteLength(content, 'utf8')
      if (bytesRead + actualBytes > limits.maxBytes) {
        mark('扫描总字节超过上限（' + limits.maxBytes + '）')
        break
      }
      files.push({ path: candidate.path, content, bytes: actualBytes })
      filesScanned += 1
      bytesRead += actualBytes
    } catch {
      uniquePush(reasons, '文件读取失败：' + candidate.path)
      incomplete = true
    }
  }

  return {
    manifest,
    files,
    rootEntries,
    stats: { filesScanned, bytesRead, truncated, incomplete, reasons },
  }
}

const SKILL_SCRIPT_EXTS = new Set(['.sh', '.ps1', '.py', '.js', '.mjs', '.cjs'])

/**
 * 发现技能附带脚本（深度 ≤ 4、文件 ≤ 100、单文件 ≤ 512 KB、不跟随内部软链）。
 * @param {string} rootDir
 * @param {{ maxDepth?: number, maxFiles?: number, maxSingleFileBytes?: number }} [options]
 * @param {{ readFile?: Function, readdir?: Function, stat?: Function }} [io]
 * @returns {Promise<{ scripts: string[], stats: { filesScanned: number, bytesRead: number, truncated: boolean, incomplete: boolean, reasons: string[] } }>}
 */
export async function listScriptFiles(rootDir, options = {}, io) {
  const readers = ioOf(io)
  const maxDepth = Number.isFinite(options.maxDepth) ? options.maxDepth : 4
  const maxFiles = Number.isFinite(options.maxFiles) ? options.maxFiles : 100
  const maxSingle = Number.isFinite(options.maxSingleFileBytes) ? options.maxSingleFileBytes : 512 * 1024
  const scripts = []
  const reasons = []
  let truncated = false
  let incomplete = false
  let rootReal = null
  try {
    rootReal = await resolveRealRoot(readers, rootDir)
  } catch {
    rootReal = null
  }
  const queue = [{ rel: '', depth: 0 }]
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const { rel, depth } = queue[cursor]
    if (depth > maxDepth) continue
    const absoluteDir = rel === '' ? rootDir : join(rootDir, ...rel.split('/'))
    let entries
    try {
      entries = await readers.readdir(absoluteDir, { withFileTypes: true })
    } catch {
      if (rel === '') throw new Error('无法读取技能目录')
      continue
    }
    for (const entry of sortEntries(Array.isArray(entries) ? entries : [])) {
      if (typeof entry?.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue
      const childRel = rel === '' ? entry.name : rel + '/' + entry.name
      if (typeof entry?.isDirectory === 'function' && entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue
        if (depth + 1 <= maxDepth) queue.push({ rel: childRel, depth: depth + 1 })
        continue
      }
      if (typeof entry?.isFile !== 'function' || !entry.isFile()) continue
      if (!SKILL_SCRIPT_EXTS.has(extname(entry.name).toLowerCase())) continue
      if (scripts.length >= maxFiles) {
        truncated = true
        incomplete = true
        uniquePush(reasons, '附带脚本数量超过上限（' + maxFiles + '）')
        break
      }
      try {
        const candidatePath = join(rootDir, ...childRel.split('/'))
        if (!(await isInsideRealRoot(readers, rootReal, candidatePath))) {
          truncated = true
          incomplete = true
          uniquePush(reasons, '附带脚本指向技能根目录之外：' + childRel)
          continue
        }
        const info = await readers.stat(candidatePath)
        const size = typeof info?.size === 'number' ? info.size : 0
        if (size > maxSingle) {
          truncated = true
          incomplete = true
          uniquePush(reasons, '附带脚本超过单文件大小上限：' + childRel)
          continue
        }
        scripts.push(childRel)
      } catch {
        incomplete = true
        uniquePush(reasons, '附带脚本无法读取：' + childRel)
      }
    }
    if (truncated) break
  }
  return { scripts, stats: { filesScanned: scripts.length, bytesRead: 0, truncated, incomplete, reasons } }
}

/**
 * 读取技能目录里的 SKILL.md 与附带脚本内容（只读、有界）。
 * @param {string} rootDir
 * @param {{ maxFiles?: number, maxBytes?: number, maxSingleFileBytes?: number }} [options]
 * @param {{ readFile?: Function, readdir?: Function, stat?: Function }} [io]
 */
export async function walkSkillFiles(rootDir, options = {}, io) {
  const readers = ioOf(io)
  const maxDepth = Number.isFinite(options.maxDepth) ? options.maxDepth : 4
  const maxFiles = Number.isFinite(options.maxFiles) ? options.maxFiles : 101
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : 2 * 1024 * 1024
  const maxSingle = Number.isFinite(options.maxSingleFileBytes) ? options.maxSingleFileBytes : 512 * 1024
  const scriptLimit = Number.isFinite(options.maxFiles) ? Math.max(0, Math.min(100, options.maxFiles - 1)) : 100
  const rootReal = await resolveRealRoot(readers, rootDir)
  const reasons = []
  let truncated = false
  let incomplete = false
  const files = []
  let bytesRead = 0
  const mark = (reason) => {
    truncated = true
    incomplete = true
    if (reason) uniquePush(reasons, reason)
  }
  const listed = await listScriptFiles(rootDir, { maxDepth, maxFiles: scriptLimit, maxSingleFileBytes: maxSingle }, readers)
  for (const reason of listed.stats.reasons) uniquePush(reasons, reason)
  if (listed.stats.truncated) truncated = true
  if (listed.stats.incomplete) incomplete = true
  const candidates = ['SKILL.md', ...listed.scripts]
  for (const rel of candidates) {
    if (files.length >= maxFiles) { mark('文件数超过上限（' + maxFiles + '）'); break }
    try {
      const candidatePath = join(rootDir, ...rel.split('/'))
      if (!(await isInsideRealRoot(readers, rootReal, candidatePath))) { mark('文件指向技能根目录之外：' + rel); continue }
      const info = await readers.stat(candidatePath)
      const size = typeof info?.size === 'number' ? info.size : 0
      if (size > maxSingle) { mark('单文件超过大小上限：' + rel); continue }
      if (bytesRead + size > maxBytes) { mark('扫描总字节超过上限（' + maxBytes + '）'); break }
      const content = await readText(readers, candidatePath)
      const actual = Buffer.byteLength(content, 'utf8')
      if (bytesRead + actual > maxBytes) { mark('扫描总字节超过上限（' + maxBytes + '）'); break }
      files.push({ path: rel, content, bytes: actual, kind: rel === 'SKILL.md' ? 'skill' : 'script' })
      bytesRead += actual
    } catch {
      if (rel === 'SKILL.md') {
        uniquePush(reasons, 'SKILL.md 不存在或无法读取')
        incomplete = true
      }
    }
  }
  const stats = { filesScanned: files.length, bytesRead, truncated, incomplete, reasons }
  return { files, stats }
}

/**
 * 读取单个技能 Markdown 文件（只读、有界、拒绝软链与越界）。
 * @param {string} filePath
 * @param {{ maxBytes?: number, maxSingleFileBytes?: number }} [options]
 * @param {{ lstat?: Function, readFile?: Function, stat?: Function, realpath?: Function }} [io]
 */
export async function walkSingleSkillFile(filePath, options = {}, io) {
  const opts = isRecord(options) ? options : {}
  const readers = ioOf(io)
  const maxBytes = Number.isFinite(opts.maxBytes) ? opts.maxBytes : 2 * 1024 * 1024
  const maxSingle = Number.isFinite(opts.maxSingleFileBytes) ? opts.maxSingleFileBytes : 512 * 1024
  const reasons = []
  let truncated = false
  let incomplete = false
  const mark = (reason) => {
    truncated = true
    incomplete = true
    if (reason) uniquePush(reasons, reason)
  }
  const failed = (reason) => {
    incomplete = true
    if (reason) uniquePush(reasons, reason)
    return { files: [], stats: { filesScanned: 0, bytesRead: 0, truncated, incomplete, reasons } }
  }
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    return failed('技能文件路径无效')
  }
  try {
    let info
    try {
      info = await readers.lstat(filePath)
    } catch {
      return failed('技能文件不存在或无法读取')
    }
    if (typeof info?.isSymbolicLink === 'function' && info.isSymbolicLink()) {
      return failed('技能文件是符号链接，已跳过')
    }
    if (typeof info?.isFile === 'function' && !info.isFile()) {
      return failed('技能文件不是普通文件')
    }
    if (typeof readers.realpath === 'function') {
      let parentReal
      let targetReal
      try {
        parentReal = await readers.realpath(dirname(filePath))
        targetReal = await readers.realpath(filePath)
      } catch {
        return failed('技能文件不存在或无法读取')
      }
      if (!withinRealRoot(parentReal, targetReal)) {
        return failed('技能文件指向所在目录之外，已跳过')
      }
    }
    const size = typeof info?.size === 'number' && Number.isFinite(info.size) ? info.size : 0
    if (size > maxSingle) {
      mark('单文件技能超过大小上限')
      return { files: [], stats: { filesScanned: 0, bytesRead: 0, truncated, incomplete, reasons } }
    }
    if (size > maxBytes) {
      mark('扫描总字节超过上限（' + maxBytes + '）')
      return { files: [], stats: { filesScanned: 0, bytesRead: 0, truncated, incomplete, reasons } }
    }
    let content
    try {
      content = (await readText(readers, filePath)).replace(/^\uFEFF/, '')
    } catch {
      return failed('技能文件读取失败')
    }
    const actual = Buffer.byteLength(content, 'utf8')
    if (actual > maxSingle) {
      mark('单文件技能超过大小上限')
      return { files: [], stats: { filesScanned: 0, bytesRead: 0, truncated, incomplete, reasons } }
    }
    if (actual > maxBytes) {
      mark('扫描总字节超过上限（' + maxBytes + '）')
      return { files: [], stats: { filesScanned: 0, bytesRead: 0, truncated, incomplete, reasons } }
    }
    return {
      files: [{ path: basename(filePath), content, bytes: actual, kind: 'skill' }],
      stats: { filesScanned: 1, bytesRead: actual, truncated: false, incomplete: false, reasons: [] },
    }
  } catch {
    return failed('技能文件读取失败')
  }
}
