/**
 * DSH 0.1.5+ ~ 0.4.x+ 宽兼容只读宿主适配。
 * 仅只读文件系统与按需探测宿主实时服务；不写盘、不联网、不读会话。
 * @module dsh-safe-check/host
 */
import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { listScriptFiles, packageSegments } from './walker.js'
import { sanitizeDiagnosticText } from './redact.js'

const SELF_NAME = 'dsh-safe-check'

export const ORIGIN_LABELS = Object.freeze({
  official: '官方内置',
  local: '本地开发',
  git: 'Git 直装',
  community: 'npm 社区',
})

export const SKILL_SOURCE_LABELS = Object.freeze({
  'project-dsh': '项目技能 (.dsh/skills)',
  'project-agents': '项目技能 (.agents/skills)',
  'user-dsh': '全局技能 (~/.dsh/skills)',
  'user-agents': '全局技能 (~/.agents/skills)',
  custom: '自定义目录',
  bundled: '官方内置',
  plugin: '插件附带',
  virtual: '宿主虚拟技能',
})

const LOCAL_AUTHOR_SOURCES = new Set(['project-dsh', 'project-agents', 'user-dsh', 'user-agents', 'custom'])

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(value) {
  return typeof value === 'string' ? value : ''
}

function truncateText(value, max) {
  const text = typeof value === 'string' ? value : ''
  return text.length > max ? text.slice(0, max - 1) + '…' : text
}

/**
 * 安全读取 ctx 上的服务或属性（任何访问异常都返回 undefined）。
 * @param {*} ctx
 * @param {string} name
 */
export function tryGet(ctx, name) {
  if (ctx === null || ctx === undefined) return undefined
  try {
    if (typeof ctx.get === 'function') {
      const value = ctx.get(name)
      if (value !== undefined && value !== null) return value
    }
  } catch {
    // 忽略宿主 getter 异常
  }
  try {
    const value = ctx[name]
    if (value !== undefined) return value
  } catch {
    // 忽略宿主属性异常
  }
  return undefined
}

/**
 * 把任意错误转为单行、已脱敏的技术描述。
 * @param {unknown} error
 * @returns {string}
 */
export function describeError(error) {
  if (error === null || error === undefined) return '未知错误'
  let raw
  if (typeof error === 'string') raw = error
  else if (isRecord(error) && typeof error.message === 'string') raw = error.message
  else raw = String(error)
  const cleaned = sanitizeDiagnosticText(raw)
  return cleaned === '' ? '未知错误' : cleaned
}

/**
 * 解析 DSH 数据目录。
 * @param {{ dshHome?: string, env?: Record<string, string | undefined> }} [options]
 */
export function resolveDshHome(options = {}) {
  const env = isRecord(options.env) ? options.env : process.env
  const explicit = textOf(options.dshHome).trim() || textOf(env.DSH_HOME).trim()
  return explicit !== '' ? resolve(explicit) : join(homedir(), '.dsh')
}

/**
 * 解析 Agents 数据目录。
 * @param {{ agentsHome?: string, env?: Record<string, string | undefined> }} [options]
 */
export function resolveAgentsHome(options = {}) {
  const env = isRecord(options.env) ? options.env : process.env
  const explicit = textOf(options.agentsHome).trim()
    || textOf(env.DSH_AGENTS_HOME).trim()
    || textOf(env.AGENTS_HOME).trim()
  return explicit !== '' ? resolve(explicit) : join(homedir(), '.agents')
}

function isDirectorySync(p) {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

function profileNameFrom(ctx, options, env) {
  const explicit = textOf(options.profile).trim()
    || textOf(options.profileName).trim()
    || textOf(env.DSH_PROFILE).trim()
  if (explicit !== '') return explicit
  const profileCtx = tryGet(ctx, 'profileContext')
  if (isRecord(profileCtx)) {
    const fromCtx = textOf(profileCtx.name).trim()
    if (fromCtx !== '') return fromCtx
  }
  return 'desktop'
}

/**
 * 解析当前 DSH profile 目录。
 * @param {*} ctx
 * @param {{ dshHome?: string, profile?: string, profileName?: string, profilePath?: string, env?: Record<string, string | undefined> }} [options]
 */
export function resolveProfilePath(ctx, options = {}) {
  const env = isRecord(options.env) ? options.env : process.env
  const explicit = textOf(options.profilePath).trim()
    || textOf(env.DSH_PROFILE_DIR).trim()
    || textOf(env.DSH_PROFILE_PATH).trim()
  if (explicit !== '') return resolve(explicit)
  const profileCtx = tryGet(ctx, 'profileContext')
  if (isRecord(profileCtx)) {
    const fromProfileCtx = textOf(profileCtx.dir).trim()
    if (fromProfileCtx !== '') return resolve(fromProfileCtx)
  }
  const dshHome = resolveDshHome({ dshHome: options.dshHome, env })
  const name = profileNameFrom(ctx, options, env)
  const candidates = [
    join(dshHome, 'profiles', name),
    join(dshHome, 'profiles', 'desktop'),
    dshHome,
  ]
  for (const candidate of candidates) {
    if (isDirectorySync(join(candidate, 'node_modules')) || isDirectorySync(candidate)) {
      if (isDirectorySync(candidate)) return candidate
    }
  }
  try {
    const fromCtx = tryGet(ctx, 'profilePath') ?? tryGet(ctx, 'profile')?.path
    if (typeof fromCtx === 'string' && fromCtx !== '') return resolve(fromCtx)
  } catch {
    // ignore
  }
  return join(dshHome, 'profiles', name)
}

function readJsonSyncSafe(file) {
  try {
    const raw = statSync(file)
    if (!raw.isFile() || raw.size > 512 * 1024) return null
    const parsed = JSON.parse(requireTextSync(file))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function requireTextSync(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/**
 * 探测当前 DSH 版本（只读探测，无法确认时返回 'unknown'）。
 * @param {*} ctx
 * @param {{ dshVersion?: string, profilePath?: string, dshHome?: string, env?: Record<string, string | undefined>, hostDir?: string }} [options]
 * @returns {string}
 */
export function detectDshVersion(ctx, options = {}) {
  const explicit = textOf(options.dshVersion).trim()
  if (explicit !== '') return explicit
  const env = isRecord(options.env) ? options.env : process.env
  const clientVer = textOf(env.DSH_CLIENT_VERSION).trim()
  if (clientVer !== '') return clientVer
  const dshVer = textOf(env.DSH_VERSION).trim()
  if (dshVer !== '') return dshVer
  const profileCtx = tryGet(ctx, 'profileContext')
  if (isRecord(profileCtx)) {
    const runtimeVersion = textOf(profileCtx.runtimeVersion).trim()
    if (runtimeVersion !== '') return runtimeVersion
  }
  for (const serviceName of ['runtime', 'app', 'version']) {
    const service = tryGet(ctx, serviceName)
    if (typeof service === 'string' && service !== '') return service
    if (isRecord(service)) {
      const version = textOf(service.version) || textOf(service.dshVersion)
      if (version !== '') return version
    }
  }
  const profilePath = resolveProfilePath(ctx, options)
  const candidates = [
    join(profilePath, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
  ]
  if (textOf(options.hostDir) !== '') candidates.push(join(options.hostDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  const dshHome = resolveDshHome(options)
  candidates.push(join(dshHome, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  for (const file of candidates) {
    const pkg = readJsonSyncSafe(file)
    const version = textOf(pkg?.version)
    if (version !== '') return version
  }
  const hostPkgNames = new Set(['@deepseek-ai/dsh', '@deepseek-ai/dsh-desktop-host', 'dsh', 'dsh-cli'])
  for (const entry of [process.argv?.[1], process.argv?.[0], process.execPath]) {
    if (typeof entry !== 'string' || entry === '') continue
    let dir = dirname(entry)
    for (let depth = 0; depth < 8; depth += 1) {
      const pkg = readJsonSyncSafe(join(dir, 'package.json'))
      if (pkg && hostPkgNames.has(textOf(pkg.name)) && textOf(pkg.version) !== '') return textOf(pkg.version)
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return 'unknown'
}

const IS_WIN = process.platform === 'win32'

function pathKey(value) {
  const text = typeof value === 'string' ? value : ''
  return IS_WIN ? text.toLowerCase() : text
}

function isWithinRoot(root, target) {
  try {
    const a = IS_WIN ? String(root).toLowerCase() : String(root)
    const b = IS_WIN ? String(target).toLowerCase() : String(target)
    const rel = relative(a, b)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  } catch {
    return false
  }
}

function isOfficialPluginName(name) {
  const segments = packageSegments(name)
  return segments !== null && segments.length === 2 && segments[0] === '@deepseek-ai'
}

const LOCAL_SPEC_PATTERN = /^(?:link|file|workspace|portal):/i
const PATH_SPEC_PATTERN = /^(?:\.{0,2}[\/]|[A-Za-z]:[\\/])/
const GIT_SPEC_PATTERN = /^(?:git\+|github:|gitlab:|bitbucket:)|^git@|(?:github|gitlab|bitbucket)\.(?:com|org)[/:]|\.git(?:#|$)/i
const GIT_PIN_PATTERN = /#(?:[0-9a-f]{7,40}(?=$|[^0-9a-z-])|semver:|v?\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?(?=$|[^0-9a-z-]))/i

const PATCH_SKIP_NAMES = new Set(['webServer', 'loader', 'skills'])

function acceptPatchName(name) {
  if (typeof name !== 'string' || name === '' || name.length > 214) return false
  if (PATCH_SKIP_NAMES.has(name)) return false
  if (/\s/.test(name)) return false
  return /^@?[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)?$/.test(name)
}

function normalizePatchPlugins(text) {
  const rows = []
  if (typeof text !== 'string' || text.trim() === '') return rows
  let parsed
  try {
    parsed = parseYaml(text)
  } catch {
    return rows
  }
  const pushRow = (row) => {
    if (!isRecord(row)) return
    const name = textOf(row.name).trim()
    if (!acceptPatchName(name)) return
    const id = textOf(row.id).trim()
    rows.push({ name, entryId: id !== '' ? id : name, spec: '' })
  }
  const collect = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) collect(item)
      return
    }
    if (!isRecord(node)) return
    if (Array.isArray(node.insert)) {
      for (const item of node.insert) pushRow(item)
    }
    if (node.name !== undefined || node.id !== undefined) pushRow(node)
  }
  collect(parsed)
  return rows
}

async function readTextFile(file) {
  try {
    const info = await stat(file)
    if (typeof info.size !== 'number' || info.size > 512 * 1024) return ''
    return await readFile(file, 'utf8')
  } catch {
    return ''
  }
}

async function readJsonFile(file) {
  try {
    const info = await stat(file)
    if (typeof info.size !== 'number' || info.size > 512 * 1024) return null
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function rowsFromResult(result) {
  if (result === null || result === undefined) return []
  if (Array.isArray(result)) return result
  if (result instanceof Map) return [...result.values()]
  if (result instanceof Set) return [...result]
  if (isRecord(result)) {
    for (const key of ['entries', 'plugins', 'bundles', 'items', 'rows']) {
      if (Array.isArray(result[key])) return result[key]
    }
  }
  if (typeof result === 'object' && typeof result[Symbol.iterator] === 'function') return [...result]
  return []
}

async function rowsFromService(candidate, method) {
  try {
    if (candidate === null || typeof candidate !== 'object') return []
    const fn = candidate[method]
    if (typeof fn !== 'function') return []
    const result = await fn.call(candidate)
    return rowsFromResult(result)
  } catch {
    // 宿主服务不可用时优雅降级
    return []
  }
}

function nameFromRow(row) {
  if (typeof row === 'string') return row
  if (!isRecord(row)) return ''
  return textOf(row.moduleName) || textOf(row.packageName) || textOf(row.package) || textOf(row.name) || textOf(row.id)
}

function isServicePluginName(name) {
  const trimmed = textOf(name).trim()
  if (trimmed === '' || trimmed.length > 214) return false
  if (trimmed.startsWith('cordis:') || trimmed.startsWith('file:')) return false
  if (isAbsolute(trimmed)) return false
  return packageSegments(trimmed) !== null
}

function cleanUrlCredentials(value) {
  return value.replace(/\/\/[^/@\s]+@/g, '//')
}

function sanitizeOriginDetail(value) {
  const text = cleanUrlCredentials(String(value ?? ''))
  const cleaned = sanitizeDiagnosticText(text)
  return truncateText(cleaned, 160)
}

function normalizeSource(source) {
  const value = textOf(source).toLowerCase()
  if (value === 'project-dsh' || value === 'project_dsh' || value === 'projectdsh') return 'project-dsh'
  if (value === 'project-agents' || value === 'project_agents' || value === 'projectagents') return 'project-agents'
  if (value === 'user-dsh' || value === 'user_dsh' || value === 'userdsh' || value === 'global') return 'user-dsh'
  if (value === 'user-agents' || value === 'user_agents' || value === 'useragents') return 'user-agents'
  if (value === 'custom') return 'custom'
  if (value === 'virtual' || value === 'runtime') return 'virtual'
  if (value === 'bundled' || value === 'builtin' || value === 'official') return 'bundled'
  return 'plugin'
}

function parseFrontmatter(text) {
  const out = {}
  if (typeof text !== 'string') return out
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^\uFEFF/, ''))
  if (!match) return out
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^\s*([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (!pair) continue
    let value = pair[2].trim()
    if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) {
      value = value.slice(1, -1)
    }
    out[pair[1]] = value
  }
  return out
}

const MAX_SKILL_FILE_BYTES = 512 * 1024

function resolveSkillPath(value, cwd) {
  const text = textOf(value)
  if (text === '') return ''
  return isAbsolute(text) ? resolve(text) : resolve(cwd, text)
}

async function readSkillTextFile(skillFile) {
  try {
    const info = await lstat(skillFile)
    if (info.isSymbolicLink() || !info.isFile()) return { exists: false, text: '' }
    if (info.size > MAX_SKILL_FILE_BYTES) return { exists: true, text: '' }
    return { exists: true, text: await readFile(skillFile, 'utf8') }
  } catch {
    return { exists: false, text: '' }
  }
}

async function readSkillHeader(skillDir) {
  return readSkillTextFile(join(skillDir, 'SKILL.md'))
}

/**
 * 创建只读宿主适配器。
 * @param {*} ctx
 * @param {{ dshHome?: string, agentsHome?: string, profile?: string, profileName?: string, profilePath?: string, cwd?: string, env?: Record<string, string | undefined>, dshVersion?: string, skillRoots?: Array<{ source?: string, path: string }> }} [options]
 */
export function createHostAdapter(ctx, options = {}) {
  const env = isRecord(options.env) ? options.env : process.env
  const explicitCwd = textOf(options.cwd).trim()
  const hasExplicitDshHome = textOf(options.dshHome).trim() !== '' || textOf(env.DSH_HOME).trim() !== ''
  const agentsHome = resolveAgentsHome({ agentsHome: options.agentsHome, env })
  const currentProfileCtx = () => {
    const candidate = tryGet(ctx, 'profileContext')
    return isRecord(candidate) ? candidate : null
  }
  const readCwd = () => {
    if (explicitCwd !== '') return resolve(explicitCwd)
    const profileCtxCwd = textOf(currentProfileCtx()?.cwd).trim()
    return profileCtxCwd !== '' ? resolve(profileCtxCwd) : process.cwd()
  }
  const readDshHome = () => {
    if (hasExplicitDshHome) return resolveDshHome({ dshHome: options.dshHome, env })
    const profileCtxHome = textOf(currentProfileCtx()?.home).trim()
    return profileCtxHome !== '' ? resolve(profileCtxHome) : resolveDshHome({ dshHome: options.dshHome, env })
  }
  const readProfilePath = () => resolveProfilePath(ctx, { ...options, dshHome: readDshHome() })
  const readProfileName = () => profileNameFrom(ctx, options, env)
  let cachedDshVersion = null
  const readDshVersion = () => {
    const liveRuntime = textOf(currentProfileCtx()?.runtimeVersion).trim()
    if (liveRuntime !== '' && textOf(options.dshVersion).trim() === '' && textOf(env.DSH_CLIENT_VERSION).trim() === '' && textOf(env.DSH_VERSION).trim() === '') {
      cachedDshVersion = liveRuntime
      return cachedDshVersion
    }
    if (cachedDshVersion !== null && cachedDshVersion !== 'unknown') return cachedDshVersion
    const detected = detectDshVersion(ctx, { ...options, profilePath: readProfilePath(), dshHome: readDshHome(), env })
    if (detected !== 'unknown') cachedDshVersion = detected
    return detected
  }

  async function resolveInstallDir(name, profilePath) {
    const segments = packageSegments(name)
    if (segments === null) return { dir: null, symlinkTarget: null, isSymlink: false }
    const dir = join(profilePath, 'node_modules', ...segments)
    try {
      const info = await lstat(dir)
      if (info.isSymbolicLink()) {
        let target = null
        try {
          target = await realpath(dir)
        } catch {
          target = null
        }
        return { dir, symlinkTarget: target, isSymlink: true }
      }
      if (info.isDirectory()) return { dir, symlinkTarget: null, isSymlink: false }
    } catch {
      // 目录不存在
    }
    return { dir: null, symlinkTarget: null, isSymlink: false }
  }

  async function listPlugins() {
    const profilePath = readProfilePath()
    const dshHome = readDshHome()
    const rows = new Map()
    const upsert = (name, patch) => {
      const cleanName = textOf(name).trim()
      if (cleanName === '' || cleanName.length > 214) return
      const key = pathKey(cleanName)
      const existing = rows.get(key) || { name: cleanName, entryId: cleanName, spec: '', builtin: false }
      rowAssign(existing, patch)
      rows.set(key, existing)
    }

    const profilePkg = await readJsonFile(join(profilePath, 'package.json'))
    if (profilePkg !== null) {
      for (const field of ['dependencies', 'devDependencies']) {
        const deps = profilePkg[field]
        if (!isRecord(deps)) continue
        for (const [name, spec] of Object.entries(deps)) {
          if (typeof spec !== 'string') continue
          upsert(name, { spec })
        }
      }
    }

    const patchText = await readTextFile(join(profilePath, 'cordis.patch.yml'))
    for (const row of normalizePatchPlugins(patchText)) {
      upsert(row.name, { entryId: row.entryId })
    }

    const loaderService = tryGet(ctx, 'loader')
    const loaderRows = await rowsFromService(loaderService, 'entries')
    const loaderEntries = isRecord(loaderService) && typeof loaderService.entries !== 'function'
      ? loaderService.entries
      : null
    const allLoader = [...loaderRows, ...rowsFromResult(loaderEntries)]
    for (const row of allLoader) {
      const name = nameFromRow(row)
      if (!isServicePluginName(name)) continue
      upsert(name, { entryId: isRecord(row) && textOf(row.id) ? textOf(row.id) : name })
    }

    const inventoryService = tryGet(ctx, 'pluginInventory')
    let inventoryResult = null
    try {
      if (inventoryService !== null && typeof inventoryService === 'object' && typeof inventoryService.list === 'function') {
        inventoryResult = await inventoryService.list()
      }
    } catch {
      inventoryResult = null
    }
    for (const row of rowsFromResult(inventoryResult)) {
      const name = nameFromRow(row)
      if (!isServicePluginName(name)) continue
      const entryId = isRecord(row) ? (textOf(row.entryId) || textOf(row.id) || name) : name
      upsert(name, {
        builtin: isRecord(row) && (row.builtin === true || row.official === true),
        entryId,
      })
    }
    const agentPresets = isRecord(inventoryResult) && Array.isArray(inventoryResult.agentPresets)
      ? inventoryResult.agentPresets
      : []
    for (const preset of agentPresets) {
      if (!isRecord(preset) || !Array.isArray(preset.rows)) continue
      for (const row of preset.rows) {
        const name = nameFromRow(row)
        if (!isServicePluginName(name)) continue
        const entryId = isRecord(row) ? (textOf(row.entryId) || textOf(row.id) || name) : name
        upsert(name, {
          builtin: isRecord(row) && (row.builtin === true || row.official === true),
          entryId,
        })
      }
    }
    for (const row of await rowsFromService(tryGet(ctx, 'pluginManager'), 'listBundles')) {
      if (isRecord(row) && row.installed === false && row.availability === 'missing') continue
      const name = nameFromRow(row)
      if (!isServicePluginName(name)) continue
      const patch = { builtin: isRecord(row) && (row.builtin === true || row.official === true) }
      if (isRecord(row) && typeof row.source === 'string' && row.source !== '') patch.spec = row.source
      upsert(name, patch)
    }

    const profileReal = await realpath(profilePath).catch(() => profilePath)
    const hostRoots = []
    if (textOf(options.hostDir) !== '') hostRoots.push(resolve(options.hostDir))
    hostRoots.push(dirname(profilePath), resolve(dshHome))

    const plugins = []
    for (const row of rows.values()) {
      const name = row.name
      const spec = textOf(row.spec)
      const install = await resolveInstallDir(name, profilePath)
      const dir = install.dir
      const installedPkg = dir !== null ? await readJsonFile(join(dir, 'package.json')) : null

      let symlinkIsLocal = false
      const hostDirKnown = textOf(options.hostDir) !== ''
      if (install.isSymlink && install.symlinkTarget !== null) {
        const target = install.symlinkTarget
        const insideProfile = isWithinRoot(profileReal, target) || isWithinRoot(profilePath, target)
        let insideHost = false
        for (const root of hostRoots) {
          const realRoot = await realpath(root).catch(() => root)
          if (isWithinRoot(realRoot, target)) { insideHost = true; break }
        }
        // hostDir 未知时更保守：不凭软链目标在宿主体外就断定本地开发，避免官方内置被误标 local
        symlinkIsLocal = hostDirKnown && !insideProfile && !insideHost
      }

      let origin
      if (isOfficialPluginName(name) || row.builtin === true) origin = 'official'
      else if (LOCAL_SPEC_PATTERN.test(spec) || PATH_SPEC_PATTERN.test(spec) || symlinkIsLocal) origin = 'local'
      else if (GIT_SPEC_PATTERN.test(spec)) origin = 'git'
      else origin = 'community'

      const isLocalSpec = LOCAL_SPEC_PATTERN.test(spec) || PATH_SPEC_PATTERN.test(spec)
      let originDetail
      if (origin === 'local') originDetail = '<local-path>'
      else if (origin === 'official') originDetail = '官方内置'
      else if (isLocalSpec) originDetail = '<local-path>'
      else if (origin === 'git' || origin === 'community') originDetail = sanitizeOriginDetail(spec !== '' ? spec : '未声明版本范围')
      else originDetail = ''

      const gitPinned = origin === 'git' ? GIT_PIN_PATTERN.test(spec) : null
      const version = textOf(installedPkg?.version) || (origin === 'git' ? sanitizeOriginDetail(spec) : null)
      const description = truncateText(sanitizeDiagnosticText(textOf(installedPkg?.description)), 200)
      const declared = Array.isArray(installedPkg?.dsh?.capabilities)
        ? [...new Set(installedPkg.dsh.capabilities.filter((item) => typeof item === 'string'))]
        : null

      plugins.push({
        id: 'plugin::' + name,
        name,
        entryId: row.entryId || name,
        version: version === '' ? null : version,
        description,
        origin,
        originLabel: ORIGIN_LABELS[origin],
        originDetail,
        gitPinned,
        isSelf: name === SELF_NAME,
        declaredCapabilities: declared,
        dir,
        manifest: installedPkg,
        isSymlink: install.isSymlink,
      })
    }
    plugins.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    return plugins
  }

  async function listDiskSkills() {
    const cwd = readCwd()
    const dshHome = readDshHome()
    const roots = [
      { source: 'project-dsh', path: join(cwd, '.dsh', 'skills') },
      { source: 'project-agents', path: join(cwd, '.agents', 'skills') },
      { source: 'user-dsh', path: join(dshHome, 'skills') },
      { source: 'user-agents', path: join(agentsHome, 'skills') },
    ]
    if (Array.isArray(options.skillRoots)) {
      for (const root of options.skillRoots) {
        if (isRecord(root) && typeof root.path === 'string' && root.path !== '') {
          roots.push({ source: normalizeSource(root.source || 'custom'), path: resolve(root.path) })
        }
      }
    }
    const skills = []
    for (const root of roots) {
      let entries
      try {
        entries = await readdir(root.path, { withFileTypes: true })
      } catch {
        continue
      }
      const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const entry of sorted) {
        if (root.source === 'user-dsh' && entry.name === '.system') continue
        if (typeof entry?.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue
        if (typeof entry?.isDirectory === 'function' && entry.isDirectory()) {
          const dir = join(root.path, entry.name)
          const header = await readSkillHeader(dir)
          if (!header.exists) continue
          const front = parseFrontmatter(header.text)
          const name = textOf(front.name) || entry.name
          skills.push({
            id: 'skill::' + root.source + '::' + name,
            name,
            description: truncateText(sanitizeDiagnosticText(textOf(front.description)), 240),
            source: root.source,
            sourceLabel: SKILL_SOURCE_LABELS[root.source] || SKILL_SOURCE_LABELS.custom,
            isLocalAuthor: LOCAL_AUTHOR_SOURCES.has(root.source),
            isOfficial: false,
            ownerPlugin: null,
            dir,
            skillFile: null,
          })
          continue
        }
        if (typeof entry?.isFile !== 'function' || !entry.isFile()) continue
        if (!/\.md$/i.test(entry.name)) continue
        const skillFile = join(root.path, entry.name)
        const doc = await readSkillTextFile(skillFile)
        if (!doc.exists) continue
        const front = parseFrontmatter(doc.text)
        const name = textOf(front.name) || entry.name.replace(/\.md$/i, '')
        skills.push({
          id: 'skill::' + root.source + '::' + name,
          name,
          description: truncateText(sanitizeDiagnosticText(textOf(front.description)), 240),
          source: root.source,
          sourceLabel: SKILL_SOURCE_LABELS[root.source] || SKILL_SOURCE_LABELS.custom,
          isLocalAuthor: LOCAL_AUTHOR_SOURCES.has(root.source),
          isOfficial: false,
          ownerPlugin: null,
          dir: null,
          skillFile,
        })
      }
    }
    return skills
  }

  async function listHostSkills() {
    const cwd = readCwd()
    const service = tryGet(ctx, 'skills')
    if (!isRecord(service) && (service === null || typeof service !== 'object')) return []
    let rows = []
    try {
      if (typeof service.list === 'function') {
        rows = await service.list({})
        if (!Array.isArray(rows)) {
          if (rows && typeof rows[Symbol.iterator] === 'function') rows = [...rows]
          else rows = []
        }
      }
    } catch {
      rows = []
    }
    const skills = []
    for (const row of rows) {
      if (!isRecord(row)) continue
      const name = textOf(row.name) || textOf(row.id)
      if (name === '') continue
      const safeName = sanitizeDiagnosticText(name)
      const ownerPlugin = textOf(row.ownerPlugin) || textOf(row.pluginName) || textOf(isRecord(row.plugin) ? row.plugin.name : '') || null
      const explicitSource = row.source || row.origin || row.kind || (ownerPlugin !== null || row.ownerPlugin || row.pluginName || row.plugin ? 'plugin' : 'virtual')
      const source = normalizeSource(explicitSource)
      const isOfficial = source === 'bundled' || (ownerPlugin !== null && isOfficialPluginName(ownerPlugin))
      const isLocalAuthor = LOCAL_AUTHOR_SOURCES.has(source)
      let dir = null
      let skillFile = null
      const resourceBase = isRecord(row.resourceBase) ? row.resourceBase : null
      const remoteHost = resourceBase !== null && typeof resourceBase.host === 'string' ? resourceBase.host.trim() : ''
      if (remoteHost !== '') {
        dir = null
        skillFile = null
      } else if (resourceBase !== null && resourceBase.kind === 'directory'
        && typeof resourceBase.path === 'string' && resourceBase.path !== '') {
        const baseResolved = resolveSkillPath(resourceBase.path, cwd)
        const rowPath = textOf(row.path)
        const rowPathIsMd = /\.md$/i.test(rowPath)
        if (rowPathIsMd && basename(rowPath).toLowerCase() !== 'skill.md') {
          const fileResolved = resolveSkillPath(rowPath, baseResolved)
          if (pathKey(dirname(fileResolved)) === pathKey(baseResolved)) {
            skillFile = fileResolved
            dir = null
          } else {
            dir = null
            skillFile = null
          }
        } else {
          dir = baseResolved
          skillFile = null
        }
      } else {
        const rawLoc = textOf(row.dir) || textOf(row.directory) || textOf(row.rootDir) || textOf(row.path)
        if (rawLoc !== '') {
          const resolvedLoc = resolveSkillPath(rawLoc, cwd)
          if (/\.md$/i.test(rawLoc)) {
            if (basename(rawLoc).toLowerCase() === 'skill.md') {
              dir = dirname(resolvedLoc)
              skillFile = null
            } else {
              dir = null
              skillFile = resolvedLoc
            }
          } else {
            dir = resolvedLoc
            skillFile = null
          }
        }
      }
      skills.push({
        id: 'skill::' + source + '::' + (safeName || 'unknown'),
        name,
        description: truncateText(sanitizeDiagnosticText(textOf(row.description)), 240),
        source,
        sourceLabel: SKILL_SOURCE_LABELS[source] || SKILL_SOURCE_LABELS.plugin,
        isLocalAuthor,
        isOfficial,
        ownerPlugin: ownerPlugin === null ? null : sanitizeDiagnosticText(ownerPlugin),
        dir,
        skillFile,
      })
    }
    return skills
  }

  async function listSkills() {
    const merged = []
    const seenIds = new Set()
    const seenDir = new Set()
    const seenFile = new Set()
    const remember = (skill) => {
      if (skill.dir) seenDir.add(pathKey(skill.dir))
      if (skill.skillFile) seenFile.add(pathKey(skill.skillFile))
    }
    const disk = await listDiskSkills()
    for (const skill of disk) {
      if (seenIds.has(skill.id)) continue
      seenIds.add(skill.id)
      remember(skill)
      merged.push(skill)
    }
    const hostRows = await listHostSkills()
    for (const skill of hostRows) {
      if (skill.dir && seenDir.has(pathKey(skill.dir))) continue
      if (skill.skillFile && seenFile.has(pathKey(skill.skillFile))) continue
      if (seenIds.has(skill.id)) continue
      remember(skill)
      seenIds.add(skill.id)
      merged.push(skill)
    }
    for (const skill of merged) {
      let scripts = []
      if (skill.dir) {
        try {
          const listed = await listScriptFiles(skill.dir)
          scripts = listed.scripts
        } catch {
          scripts = []
        }
      } else {
        scripts = []
      }
      skill.scripts = scripts
      skill.scriptCount = scripts.length
    }
    merged.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    return merged
  }

  const adapter = {
    get dshVersion() {
      return readDshVersion()
    },
    get profileName() {
      return readProfileName()
    },
    get profilePath() {
      return readProfilePath()
    },
    get dshHome() {
      return readDshHome()
    },
    agentsHome,
    get cwd() {
      return readCwd()
    },
    listPlugins,
    listSkills,
  }
  return adapter
}

function rowAssign(target, patch) {
  if (!isRecord(patch)) return
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === null) continue
    if (key === 'spec' && typeof value === 'string' && value !== '' && textOf(target.spec) === '') target.spec = value
    else if (key === 'entryId' && typeof value === 'string' && value !== '') target.entryId = value
    else if (key === 'builtin' && value === true) target.builtin = true
  }
}
