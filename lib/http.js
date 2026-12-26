/**
 * DSH 0.3 实战级 HTTP 只读围栏。
 * 优先级：已准入 Peer → connection.requestRejection → connection.admit →
 * 无宿主确认时仅允许回环 socket 且必须携带回环 Host 头（防 DNS Rebinding）。
 * 非 GET 一律 405；响应头固定且不设任何 CORS 通配头。
 * @module dsh-safe-check/http
 */
import { describeError, tryGet } from './host.js'
import { sanitizeDiagnosticText } from './redact.js'

export const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
})

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPlainish(value) {
  if (!isObject(value)) return false
  const proto = Object.getPrototypeOf(value)
  if (proto === null || proto === Object.prototype) return true
  return Object.prototype.toString.call(value) === '[object Object]'
}

function errorBody(code, message, detail) {
  const body = { ok: false, code, error: message }
  if (typeof detail === 'string' && detail !== '') body.detail = detail
  return body
}

/** @param {import('node:http').IncomingMessage} request */
export function isLoopbackRequest(request) {
  try {
    const address = request?.socket?.remoteAddress
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
  } catch {
    return false
  }
}

/**
 * Host 头是否只指向本机回环接口（127.0.0.1 / localhost / [::1]，可带 1..65535 端口）。
 * @param {unknown} host
 * @returns {host is string}
 */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false
  const lower = host.toLowerCase()
  if (lower === '127.0.0.1' || lower === 'localhost' || lower === '[::1]') return true
  const match = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/.exec(lower)
  if (match === null) return false
  const port = Number(match[2])
  return port >= 1 && port <= 65535
}

function headerValue(request, name) {
  try {
    const headers = request?.headers
    if (!isObject(headers)) return ''
    const value = headers[name]
    if (typeof value === 'string') return value.trim()
    if (Array.isArray(value) && value.length > 0) return String(value[0]).trim()
    return ''
  } catch {
    return ''
  }
}

function resolveConnection(ctx) {
  const candidate = tryGet(ctx, 'connection')
  try {
    if (!isObject(candidate)) return undefined
    if (typeof candidate.admit === 'function' || typeof candidate.requestRejection === 'function') return candidate
    return undefined
  } catch {
    return undefined
  }
}

/**
 * DSH 0.3+ WebServer 传入的已准入 Peer 是否有效。
 * @param {unknown} peer
 */
export function isAdmittedPeer(peer) {
  if (!isPlainish(peer)) return false
  const signal = peer.signal
  if (signal !== undefined && signal !== null) {
    if (typeof signal !== 'object' || signal.aborted === true) return false
  }
  const principal = peer.principal
  if (principal !== undefined && principal !== null && !isPlainish(principal)) return false
  return true
}

function normalizeRejection(value) {
  return value === 401 || value === 503 || value === 403 ? value : 403
}

function rejectionStatusOf(raw, depth = 0) {
  if (raw === undefined || raw === null || raw === false) return 0
  if (typeof raw === 'number') return normalizeRejection(raw)
  if (typeof raw === 'object') {
    for (const key of ['status', 'statusCode', 'rejection']) {
      const nested = raw[key]
      if (typeof nested === 'number') return normalizeRejection(nested)
      if (typeof nested === 'string' && nested !== '' && depth < 2) {
        const parsed = Number(nested)
        if (Number.isFinite(parsed)) return normalizeRejection(parsed)
      }
      if (nested !== null && typeof nested === 'object' && depth < 2) {
        const inner = rejectionStatusOf(nested, depth + 1)
        if (inner !== 0) return inner
      }
    }
    return 403
  }
  return 403
}

function hostAdmission(ctx, request, peer) {
  if (peer !== undefined && peer !== null) return isAdmittedPeer(peer) ? { status: 'admitted' } : { status: 'unconfirmed' }
  const connection = resolveConnection(ctx)
  if (connection === undefined) return { status: 'unconfirmed' }
  try {
    if (typeof connection.requestRejection === 'function') {
      const raw = connection.requestRejection(request)
      const rejection = rejectionStatusOf(raw)
      if (rejection === 0) return { status: 'admitted' }
      return { status: 'rejected', rejection }
    }
    if (typeof connection.admit === 'function') {
      const admission = connection.admit(request)
      if (isObject(admission)) {
        if (admission.rejection !== undefined && admission.rejection !== null && admission.rejection !== false) {
          return { status: 'rejected', rejection: rejectionStatusOf(admission.rejection) || rejectionStatusOf(admission) }
        }
        if (admission.peer !== undefined && admission.peer !== null) {
          return isAdmittedPeer(admission.peer) ? { status: 'admitted' } : { status: 'unconfirmed' }
        }
      }
      return { status: 'unconfirmed' }
    }
  } catch {
    return { status: 'unconfirmed' }
  }
  return { status: 'unconfirmed' }
}

/**
 * 分类请求围栏：'host'（宿主确认）、'loopback'（无宿主确认但本机回环）、''（拒绝）。
 * @param {*} ctx
 * @param {import('node:http').IncomingMessage} request
 * @param {*} [peer]
 */
export function accessFence(ctx, request, peer) {
  const admission = hostAdmission(ctx, request, peer)
  if (admission.status === 'admitted') return { source: 'host', rejection: 0 }
  if (admission.status === 'rejected') return { source: '', rejection: admission.rejection }
  return isLoopbackRequest(request) ? { source: 'loopback', rejection: 0 } : { source: '', rejection: 0 }
}

/** @param {*} ctx @param {import('node:http').IncomingMessage} request */
export function isRequestAllowed(ctx, request) {
  return accessFence(ctx, request, undefined).source !== ''
}

/** 写一个 JSON 响应（已结束则跳过）。 */
export function writeJson(response, status, body, extraHeaders) {
  if (response?.writableEnded === true) return
  let text
  try {
    text = JSON.stringify(body)
  } catch {
    text = '{"ok":false,"code":"RESPONSE_SERIALIZE_FAILED","error":"响应序列化失败"}'
  }
  if (typeof text !== 'string') text = ''
  const headers = isObject(extraHeaders) ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS
  try {
    response?.writeHead?.(status, headers)
    response?.end?.(text)
  } catch {
    try {
      response?.end?.()
    } catch {
      // 响应流已不可写
    }
  }
}

function queryOf(request) {
  try {
    const raw = typeof request?.url === 'string' && request.url !== '' ? request.url : '/'
    const url = new URL(raw, 'http://localhost')
    return Object.fromEntries(url.searchParams.entries())
  } catch {
    return {}
  }
}

/**
 * 把只读路由处理器适配为 Node HTTP handler。
 * @param {*} ctx
 * @param {{ method?: string, path: string, auth?: string, handler: Function }} route
 */
export function createHttpHandler(ctx, route) {
  const expectedMethod = typeof route?.method === 'string' ? route.method.toUpperCase() : 'GET'
  return async (request, response, peer) => {
    try {
      const fence = accessFence(ctx, request, peer)
      if (fence.source === '') {
        if (fence.rejection === 401) {
          writeJson(response, 401, errorBody('UNAUTHORIZED', '需要确认宿主会话身份，请刷新 DSH 页面后重试', 'host admission rejected: 401'))
        } else if (fence.rejection === 503) {
          writeJson(response, 503, errorBody('HOST_AUTH_UNAVAILABLE', '宿主身份校验暂不可用，请稍后重试', 'host admission rejected: 503'))
        } else if (fence.rejection === 403) {
          writeJson(response, 403, errorBody('FORBIDDEN', '宿主已拒绝本次访问', 'host admission rejected: 403'))
        } else {
          writeJson(response, 403, errorBody('FORBIDDEN', '仅允许在本机 DSH 页面内访问安检官接口', 'forbidden: loopback-only'))
        }
        return
      }
      const requestMethod = typeof request?.method === 'string' ? request.method.toUpperCase() : ''
      if (requestMethod !== expectedMethod) {
        writeJson(response, 405, errorBody('METHOD_NOT_ALLOWED', '安检官接口仅支持只读 GET 请求', sanitizeDiagnosticText('method not allowed: ' + String(request?.method ?? ''))), { allow: 'GET' })
        return
      }
      if (fence.source === 'loopback') {
        const host = headerValue(request, 'host')
        if (host === '') {
          writeJson(response, 403, errorBody('FORBIDDEN', '仅允许在本机地址访问安检官接口', '缺少 Host 请求头，已拒绝非本机来源的只读请求以防 DNS rebinding'))
          return
        }
        if (!isLoopbackHost(host)) {
          writeJson(response, 403, errorBody('FORBIDDEN', '仅允许在本机地址访问安检官接口', 'Host 请求头不是本机回环地址，已拒绝非本机来源的只读请求以防 DNS rebinding'))
          return
        }
      }
      const payload = queryOf(request)
      const result = await route.handler(payload, { request, response })
      if (isObject(result) && typeof result.status === 'number') {
        writeJson(response, result.status, result.json ?? {})
        return
      }
      writeJson(response, 200, result ?? {})
    } catch (error) {
      const status = isObject(error) && typeof error.status === 'number' ? error.status : 500
      const code = isObject(error) && typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR'
      writeJson(response, status, errorBody(code, '安检官处理请求时出现异常，请稍后重试', describeError(error)))
    }
  }
}
