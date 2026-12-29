/**
 * 体检报告编排：扫描插件与技能、汇总统计、生成大白话 headline、排序与零抛出。
 * @module dsh-safe-check/report
 */
import { budgetFor, walkPluginFiles, walkSingleSkillFile, walkSkillFiles } from './walker.js'
import { analyzePlugin } from './rules-plugin.js'
import { analyzeSkill } from './rules-skill.js'
import { describeError, ORIGIN_LABELS, SKILL_SOURCE_LABELS } from './host.js'
import { sanitizeDiagnosticText } from './redact.js'

export const SCHEMA_VERSION = 1
export const DEFAULT_VERSION = '0.2.1'
export const HOST_CAPABILITIES = Object.freeze(['fs:read', 'network:ingress'])

const STATUS_RANK = { high: 0, medium: 1, incomplete: 2, clean: 3, skipped: 4 }
const MAX_WARNINGS = 20

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(value) {
  return typeof value === 'string' ? value : ''
}

function clean(value) {
  return sanitizeDiagnosticText(value)
}

function sanitizeReasons(reasons) {
  if (!Array.isArray(reasons)) return []
  return [...new Set(reasons.filter((item) => typeof item === 'string' && item !== '').map(clean))].slice(0, 10)
}

function safeScanStats(stats) {
  const source = isRecord(stats) ? stats : {}
  return {
    filesScanned: Number.isFinite(source.filesScanned) ? source.filesScanned : 0,
    bytesRead: Number.isFinite(source.bytesRead) ? source.bytesRead : 0,
    truncated: source.truncated === true,
    incomplete: source.incomplete === true,
    reasons: sanitizeReasons(source.reasons),
  }
}

function statusOf(entry) {
  if (entry.skipped) return 'skipped'
  if (entry.findings.some((item) => item.severity === 'high')) return 'high'
  if (entry.findings.some((item) => item.severity === 'medium')) return 'medium'
  if (entry.scanStats.incomplete || entry.scanStats.truncated) return 'incomplete'
  return 'clean'
}

function sortTargets(list) {
  return [...list].sort((a, b) => {
    const diff = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9)
    if (diff !== 0) return diff
    if (a.name !== b.name) return a.name < b.name ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

function normalizeDeclared(value) {
  if (!Array.isArray(value)) return null
  return [...new Set(value.filter((item) => typeof item === 'string' && item !== '').map(clean))]
}

function pluginBase(plugin) {
  const name = textOf(plugin.name) || 'unknown'
  const origin = ['official', 'local', 'git', 'community'].includes(plugin.origin) ? plugin.origin : 'community'
  return {
    id: textOf(plugin.id) || 'plugin::' + name,
    name,
    entryId: textOf(plugin.entryId) || name,
    version: typeof plugin.version === 'string' && plugin.version !== '' ? clean(plugin.version) : null,
    description: clean(textOf(plugin.description)),
    origin,
    originLabel: textOf(plugin.originLabel) || ORIGIN_LABELS[origin] || 'npm 社区',
    originDetail: origin === 'local' ? '<local-path>' : clean(textOf(plugin.originDetail)),
    gitPinned: typeof plugin.gitPinned === 'boolean' ? plugin.gitPinned : null,
    isSelf: plugin.isSelf === true,
    skipped: false,
    skipReason: null,
    declaredCapabilities: normalizeDeclared(plugin.declaredCapabilities),
    observedCapabilities: [],
    outboundDomains: [],
    status: 'clean',
    scanStats: safeScanStats(null),
    findings: [],
    observations: [],
  }
}

function skillBase(skill) {
  const name = textOf(skill.name) || 'unknown'
  const source = ['project-dsh', 'project-agents', 'user-dsh', 'user-agents', 'custom', 'bundled', 'plugin', 'virtual'].includes(skill.source)
    ? skill.source
    : 'plugin'
  const isLocalAuthor = skill.isLocalAuthor === true
  const isOfficial = skill.isOfficial === true
  return {
    id: textOf(skill.id) || 'skill::' + source + '::' + name,
    name,
    source,
    sourceLabel: textOf(skill.sourceLabel) || SKILL_SOURCE_LABELS[source] || '插件附带',
    isLocalAuthor,
    isOfficial,
    ownerPlugin: typeof skill.ownerPlugin === 'string' && skill.ownerPlugin !== '' ? clean(skill.ownerPlugin) : null,
    skipped: false,
    skipReason: null,
    scriptCount: Number.isFinite(skill.scriptCount) ? skill.scriptCount : 0,
    outboundDomains: [],
    status: 'clean',
    scanStats: safeScanStats(null),
    findings: [],
    observations: [],
  }
}

/**
 * 生成完整体检报告（永不抛出；单项失败只记录 warning 并标记未完整）。
 * @param {*} adapter
 * @param {{ intensity?: string, includeOfficial?: boolean, version?: string, now?: Date, io?: object }} [options]
 */
export async function buildReport(adapter, options = {}) {
  const opts = isRecord(options) ? options : {}
  const intensity = opts.intensity === 'deep' ? 'deep' : 'standard'
  const includeOfficial = opts.includeOfficial === true
  const version = textOf(opts.version) || DEFAULT_VERSION
  const generatedAt = opts.now instanceof Date ? opts.now.toISOString() : new Date().toISOString()
  const io = opts.io
  const warnings = []
  const pushWarning = (message) => {
    if (typeof message !== 'string' || message === '') return
    const cleaned = clean(message)
    if (cleaned !== '' && !warnings.includes(cleaned) && warnings.length < MAX_WARNINGS) warnings.push(cleaned)
  }

  let rawPlugins = []
  let rawSkills = []
  try {
    if (adapter && typeof adapter.listPlugins === 'function') rawPlugins = await adapter.listPlugins()
    else pushWarning('宿主适配器未提供插件发现能力')
  } catch (error) {
    pushWarning('读取插件清单失败：' + describeError(error))
  }
  try {
    if (adapter && typeof adapter.listSkills === 'function') rawSkills = await adapter.listSkills()
    else pushWarning('宿主适配器未提供技能发现能力')
  } catch (error) {
    pushWarning('读取技能清单失败：' + describeError(error))
  }

  const plugins = []
  for (const plugin of Array.isArray(rawPlugins) ? rawPlugins : rawPlugins && typeof rawPlugins[Symbol.iterator] === 'function' ? [...rawPlugins] : []) {
    if (!isRecord(plugin)) continue
    try {
      const entry = pluginBase(plugin)
      if (plugin.isSelf === true || entry.isSelf) {
        entry.skipped = true
        entry.skipReason = 'self'
        entry.status = 'skipped'
        plugins.push(entry)
        continue
      }
      if (entry.origin === 'official' && !includeOfficial) {
        entry.skipped = true
        entry.skipReason = 'official'
        entry.status = 'skipped'
        plugins.push(entry)
        continue
      }
      if (typeof plugin.dir !== 'string' || plugin.dir === '') {
        entry.scanStats = safeScanStats({ incomplete: true, reasons: ['未找到插件安装目录'] })
        entry.status = 'incomplete'
        pushWarning('插件 ' + entry.name + ' 未找到安装目录，已跳过源码分析')
        plugins.push(entry)
        continue
      }
      const walk = await walkPluginFiles(plugin.dir, budgetFor(intensity), io)
      const manifest = walk.manifest ?? (isRecord(plugin.manifest) ? plugin.manifest : null)
      const declared = normalizeDeclared(plugin.declaredCapabilities)
        ?? normalizeDeclared(manifest?.dsh?.capabilities)
      const analysis = analyzePlugin({
        id: entry.id,
        name: entry.name,
        origin: entry.origin,
        gitPinned: entry.gitPinned,
        manifest,
        declaredCapabilities: declared,
        files: walk.files,
        rootEntries: walk.rootEntries,
      })
      entry.declaredCapabilities = declared
      entry.observedCapabilities = analysis.observedCapabilities
      entry.outboundDomains = analysis.outboundDomains
      entry.scanStats = safeScanStats(walk.stats)
      entry.findings = analysis.findings
      entry.observations = analysis.observations
      entry.status = statusOf(entry)
      if (entry.scanStats.incomplete) pushWarning('插件 ' + entry.name + ' 的源码扫描未完整：' + (entry.scanStats.reasons[0] || '达到扫描上限'))
      plugins.push(entry)
    } catch (error) {
      const entry = pluginBase(plugin)
      entry.scanStats = safeScanStats({ incomplete: true, reasons: ['扫描过程出现异常'] })
      entry.status = 'incomplete'
      pushWarning('插件 ' + entry.name + ' 扫描失败：' + describeError(error))
      plugins.push(entry)
    }
  }

  const skills = []
  for (const skill of Array.isArray(rawSkills) ? rawSkills : rawSkills && typeof rawSkills[Symbol.iterator] === 'function' ? [...rawSkills] : []) {
    if (!isRecord(skill)) continue
    try {
      const entry = skillBase(skill)
      if (entry.isOfficial && !includeOfficial) {
        entry.skipped = true
        entry.skipReason = 'official'
        entry.status = 'skipped'
        skills.push(entry)
        continue
      }
      const hasSkillFile = typeof skill.skillFile === 'string' && skill.skillFile !== ''
      const hasSkillDir = typeof skill.dir === 'string' && skill.dir !== ''
      if (!hasSkillFile && !hasSkillDir) {
        entry.scanStats = safeScanStats({ incomplete: true, reasons: ['未找到技能目录'] })
        entry.status = 'incomplete'
        pushWarning('技能 ' + entry.name + ' 未找到技能目录，已跳过内容分析')
        skills.push(entry)
        continue
      }
      const walk = hasSkillFile
        ? await walkSingleSkillFile(skill.skillFile, { maxBytes: 2 * 1024 * 1024, maxSingleFileBytes: 512 * 1024 }, io)
        : await walkSkillFiles(skill.dir, { maxFiles: 101, maxBytes: 2 * 1024 * 1024, maxSingleFileBytes: 512 * 1024 }, io)
      const analysis = analyzeSkill({
        id: entry.id,
        name: entry.name,
        isLocalAuthor: entry.isLocalAuthor,
        files: walk.files,
      })
      entry.scriptCount = hasSkillFile ? 0 : walk.files.filter((file) => file.path !== 'SKILL.md').length
      entry.outboundDomains = analysis.outboundDomains
      entry.scanStats = safeScanStats(walk.stats)
      entry.findings = analysis.findings
      entry.observations = analysis.observations
      entry.status = statusOf(entry)
      if (entry.scanStats.incomplete) pushWarning('技能 ' + entry.name + ' 的扫描未完整：' + (entry.scanStats.reasons[0] || '达到扫描上限'))
      skills.push(entry)
    } catch (error) {
      const entry = skillBase(skill)
      entry.scanStats = safeScanStats({ incomplete: true, reasons: ['扫描过程出现异常'] })
      entry.status = 'incomplete'
      pushWarning('技能 ' + entry.name + ' 扫描失败：' + describeError(error))
      skills.push(entry)
    }
  }

  const sortedPlugins = sortTargets(plugins)
  const sortedSkills = sortTargets(skills)

  const summarize = (entries) => {
    const scanned = entries.filter((entry) => !entry.skipped)
    return {
      total: entries.length,
      scanned: scanned.length,
      skippedOfficial: entries.filter((entry) => entry.skipped && entry.skipReason === 'official').length,
      incomplete: scanned.filter((entry) => entry.scanStats.incomplete || entry.scanStats.truncated).length,
      high: scanned.filter((entry) => entry.status === 'high').length,
      medium: scanned.filter((entry) => entry.status === 'medium').length,
      clean: scanned.filter((entry) => entry.status === 'clean').length,
    }
  }
  const pluginStats = summarize(sortedPlugins)
  const skillStats = summarize(sortedSkills)
  const scannedPlugins = sortedPlugins.filter((entry) => !entry.skipped)
  const scannedSkills = sortedSkills.filter((entry) => !entry.skipped)
  const allFindings = [...scannedPlugins, ...scannedSkills].flatMap((entry) => entry.findings)
  const highCount = allFindings.filter((item) => item.severity === 'high').length
  const mediumCount = allFindings.filter((item) => item.severity === 'medium').length
  const devSelfCheckCount = allFindings.filter((item) => item.scope === 'dev-selfcheck').length
  const observationCount = [...scannedPlugins, ...scannedSkills].reduce((sum, entry) => sum + entry.observations.length, 0)
  const incompleteTotal = pluginStats.incomplete + skillStats.incomplete

  let headline
  let verdict
  if (highCount > 0 || mediumCount > 0) {
    const parts = []
    if (highCount > 0) parts.push('发现 ' + highCount + ' 项高危风险')
    if (mediumCount > 0) parts.push(mediumCount + ' 项中危提醒')
    headline = parts.join('、') + '，建议逐条核查'
    verdict = 'attention'
  } else if (incompleteTotal > 0) {
    headline = '未发现高危或中危风险，但有 ' + incompleteTotal + ' 项扫描未完整，可切换到深度模式复查'
    verdict = 'incomplete'
  } else {
    headline = '体检完成：未发现高危或中危风险'
    verdict = 'clean'
  }

  const summary = {
    verdict,
    headline,
    plugins: {
      total: pluginStats.total,
      scanned: pluginStats.scanned,
      skippedOfficial: pluginStats.skippedOfficial,
      skippedSelf: sortedPlugins.filter((entry) => entry.skipped && entry.skipReason === 'self').length,
      localDevCount: scannedPlugins.filter((entry) => entry.origin === 'local').length,
      gitCount: scannedPlugins.filter((entry) => entry.origin === 'git').length,
      incompleteCount: pluginStats.incomplete,
      highRiskCount: pluginStats.high,
      mediumRiskCount: pluginStats.medium,
      cleanCount: pluginStats.clean,
    },
    skills: {
      total: skillStats.total,
      scanned: skillStats.scanned,
      skippedOfficial: skillStats.skippedOfficial,
      localAuthorCount: scannedSkills.filter((entry) => entry.isLocalAuthor).length,
      incompleteCount: skillStats.incomplete,
      highRiskCount: skillStats.high,
      mediumRiskCount: skillStats.medium,
      cleanCount: skillStats.clean,
    },
    findings: {
      high: highCount,
      medium: mediumCount,
      devSelfCheck: devSelfCheckCount,
      observations: observationCount,
    },
  }

  let dshVersion = 'unknown'
  try {
    const rawVersion = adapter && typeof adapter.dshVersion === 'function' ? adapter.dshVersion() : adapter?.dshVersion
    if (typeof rawVersion === 'string' && rawVersion !== '') dshVersion = clean(rawVersion)
  } catch {
    dshVersion = 'unknown'
  }
  let profileName = 'desktop'
  try {
    if (typeof adapter?.profileName === 'string' && adapter.profileName !== '') profileName = clean(adapter.profileName)
  } catch {
    profileName = 'desktop'
  }

  const report = {
    ok: true,
    schemaVersion: SCHEMA_VERSION,
    version,
    generatedAt,
    options: { intensity, includeOfficial },
    host: {
      dshVersion,
      profileName,
      readOnly: true,
      agentTools: 0,
      capabilities: [...HOST_CAPABILITIES],
    },
    summary,
    plugins: sortedPlugins,
    skills: sortedSkills,
    warnings: warnings.slice(0, MAX_WARNINGS),
  }
  return deepSanitize(report)
}

const OPAQUE_KEYS = new Set([
  'fingerprint', 'id', 'ruleId', 'status', 'origin', 'source', 'generatedAt',
  'category', 'scope', 'severity', 'outboundDomains', 'declaredCapabilities',
  'observedCapabilities',
])

function cloneOpaque(value) {
  if (Array.isArray(value)) return value.map(cloneOpaque)
  if (isRecord(value)) {
    const out = {}
    for (const [key, item] of Object.entries(value)) out[key] = cloneOpaque(item)
    return out
  }
  return value
}

function cleanRelativeFilePath(value) {
  if (typeof value !== 'string') return value
  let p = value.replace(/\\/g, '/').trim()
  p = p.replace(/^\\.\//, '')
  p = p.replace(/[\u0000-\u001f]/g, '')
  if (p === '') return p
  if (/^[A-Za-z]:\//.test(p) || p.startsWith('//') || p.startsWith('/') || /^file:/i.test(p)) return '<local-path>'
  const parts = p.split('/')
  if (parts.includes('..')) return '<local-path>'
  p = parts.filter((part) => part !== '' && part !== '.').join('/')
  return p.slice(0, 300)
}

function deepSanitize(value, key) {
  if (OPAQUE_KEYS.has(key)) return cloneOpaque(value)
  if (typeof value === 'string') {
    if (key === 'file') return cleanRelativeFilePath(value)
    return clean(value)
  }
  if (Array.isArray(value)) return value.map((item) => deepSanitize(item, key))
  if (isRecord(value)) {
    const out = {}
    for (const [childKey, item] of Object.entries(value)) out[childKey] = deepSanitize(item, childKey)
    return out
  }
  return value
}
