/**
 * 2 条纯只读 GET 路由：/api/safe-check/health 与 /api/safe-check/report。
 * @module dsh-safe-check/routes
 */
import { buildReport } from './report.js'
import { describeError } from './host.js'
import { sanitizeDiagnosticText } from './redact.js'

export const HEALTH_PATH = '/api/safe-check/health'
export const REPORT_PATH = '/api/safe-check/report'
export const DEFAULT_CACHE_TTL_MS = 15000

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function queryValue(input, key) {
  if (input instanceof URLSearchParams) return input.get(key) ?? undefined
  if (!isRecord(input)) return undefined
  const value = input[key]
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string') return value[0]
  return undefined
}

function parseFlag(value) {
  if (typeof value !== 'string') return false
  const lower = value.trim().toLowerCase()
  return lower === '1' || lower === 'true'
}

/**
 * 解析报告查询参数；非法 intensity 返回 400 INVALID_INTENSITY。
 * @param {Record<string, unknown> | URLSearchParams | undefined} input
 */
export function parseReportQuery(input) {
  const rawIntensity = queryValue(input, 'intensity')
  const intensity = rawIntensity === undefined || rawIntensity === '' ? 'standard' : rawIntensity
  if (intensity !== 'standard' && intensity !== 'deep') {
    return {
      ok: false,
      response: errorResponse(400, 'INVALID_INTENSITY', '体检强度参数不合法，仅支持 standard 或 deep', 'intensity=' + sanitizeDiagnosticText(intensity)),
    }
  }
  return {
    ok: true,
    options: {
      intensity,
      includeOfficial: parseFlag(queryValue(input, 'includeOfficial')),
      fresh: parseFlag(queryValue(input, 'fresh')),
    },
  }
}

/**
 * 统一错误响应形状：{ ok:false, code, error, detail? }。
 * @param {number} status
 * @param {string} code
 * @param {string} error
 * @param {string} [detail]
 */
export function errorResponse(status, code, error, detail) {
  const json = { ok: false, code, error }
  if (typeof detail === 'string' && detail !== '') json.detail = sanitizeDiagnosticText(detail)
  return { status, json }
}

function hostDshVersion(adapter) {
  try {
    const value = typeof adapter?.dshVersion === 'function' ? adapter.dshVersion() : adapter?.dshVersion
    if (typeof value === 'string' && value.trim() !== '') return sanitizeDiagnosticText(value)
  } catch {
    // ignore
  }
  return 'unknown'
}

/**
 * 创建路由表（仅 GET，只读，无写路由）。
 * @param {{ adapter?: object, version?: string, now?: () => number, cacheTtlMs?: number }} [deps]
 */
export function createRoutes(deps = {}) {
  const adapter = deps.adapter
  const version = typeof deps.version === 'string' && deps.version !== '' ? deps.version : '0.2.1'
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now()
  const cacheTtlMs = Number.isFinite(deps.cacheTtlMs) ? deps.cacheTtlMs : DEFAULT_CACHE_TTL_MS
  const cache = new Map()
  const inflight = new Map()

  const health = async () => ({
    status: 200,
    json: {
      ok: true,
      name: 'dsh-safe-check',
      version,
      dshVersion: hostDshVersion(adapter),
      readOnly: true,
      agentTools: 0,
      capabilities: ['fs:read', 'network:ingress'],
    },
  })

  const runReport = async (cacheKey, options) => {
    try {
      if (!adapter || typeof adapter.listPlugins !== 'function' || typeof adapter.listSkills !== 'function') {
        return errorResponse(500, 'SCAN_FAILED', '体检服务暂不可用，请稍后重试', 'host adapter unavailable')
      }
      const built = await buildReport(adapter, { ...options, version })
      cache.set(cacheKey, { at: now(), report: built })
      return { status: 200, json: built }
    } catch (error) {
      return errorResponse(500, 'SCAN_FAILED', '体检扫描失败，请稍后重试', describeError(error))
    }
  }

  const report = async (payload) => {
    const parsed = parseReportQuery(payload)
    if (!parsed.ok) return parsed.response
    const { intensity, includeOfficial, fresh } = parsed.options
    const cacheKey = intensity + '|' + (includeOfficial ? '1' : '0')
    if (!fresh) {
      const cached = cache.get(cacheKey)
      if (cached && now() - cached.at < cacheTtlMs) return { status: 200, json: cached.report }
      const pending = inflight.get(cacheKey)
      if (pending) return pending
    }
    const task = runReport(cacheKey, { intensity, includeOfficial })
    if (fresh) return task
    inflight.set(cacheKey, task)
    task.then(() => {
      if (inflight.get(cacheKey) === task) inflight.delete(cacheKey)
    }, () => {
      if (inflight.get(cacheKey) === task) inflight.delete(cacheKey)
    })
    return task
  }

  return [
    { method: 'GET', path: HEALTH_PATH, auth: 'required', hostIdentity: 'optional', handler: health },
    { method: 'GET', path: REPORT_PATH, auth: 'required', hostIdentity: 'optional', handler: report },
  ]
}
