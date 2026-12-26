/**
 * 脱敏与安全格式化工具（纯函数，零写盘，零联网）。
 * @module dsh-safe-check/redact
 */
import { createHash } from 'node:crypto'

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  /-----BEGIN PGP PRIVATE KEY BLOCK-----/g,
  /sk-ant-[A-Za-z0-9_-]{12,}/g,
  /sk-[A-Za-z0-9_-]{12,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /npm_[A-Za-z0-9]{20,}/g,
  /xox[baprs]-[A-Za-z0-9-]{16,}/g,
  /(Bearer\s+)[A-Za-z0-9._-]{16,}/gi,
]

const WEBHOOK_PATTERNS = [
  /(https?:\/\/[^\s'"`)]*\/bot\/v2\/hook\/)[A-Za-z0-9_-]+/gi,
  /(https?:\/\/hooks\.slack\.com\/services\/)[A-Za-z0-9/_-]+/gi,
  /([?&](?:key|token|access_token|secret|sign|code)=)[^&\s'"`)]+/gi,
  /(https?:\/\/[^\s'"`)]*\/(?:hook|webhook)\/)[A-Za-z0-9_-]{6,}/gi,
]

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const PHONE_PATTERN = /(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g
const FILE_URI = /file:\/\/[^\s'"`)]*/gi
const UNC_PATH = /\\\\[^\\\s'"`)]+\\[^\s'"`)]*/g
const WIN_USER_PATH = /([A-Za-z]:[\\/]Users[\\/])[^\\/'"`\s]+/gi
const MAC_USER_PATH = /(\/Users\/)[^/'"`\s]+/g
const LINUX_USER_PATH = /(\/home\/)[^/'"`\s]+/g
const WIN_ABS_PATH = /(?<![A-Za-z0-9+.-])[A-Za-z]:[\\/](?!Users[\\/]<user>)[^\s'"`)]+/g
const POSIX_ABS_PATH = /(?<![\w.:\/-])\/(?:Users|home|root|var|tmp|etc|opt|usr|mnt|Volumes|private|workspace|app|srv|data)\/(?!<user>)[^\s'"`)]*/g
const RESERVED_PATH_BITS = new Set(['Users', 'home', 'root', 'var', 'tmp', 'etc', 'opt', 'usr', 'mnt'])

/**
 * 保留前 4 + **** + 后 4；短于 12 字符保留前 2 + ****。
 * @param {unknown} raw
 * @returns {string}
 */
export function redactSecret(raw) {
  const text = typeof raw === 'string' ? raw.trim() : String(raw ?? '')
  if (text === '') return '****'
  if (text.length < 12) return text.length >= 3 ? text.slice(0, 2) + '****' : '****'
  return text.slice(0, 4) + '****' + text.slice(-4)
}

/** @param {string} text */
function redactUrlsAndSecrets(text) {
  let out = text
  for (const pattern of WEBHOOK_PATTERNS) out = out.replace(pattern, '$1****')
  out = out.replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, '-----BEGIN **** PRIVATE KEY-----')
  out = out.replace(/-----BEGIN PGP PRIVATE KEY BLOCK-----/g, '-----BEGIN PGP **** PRIVATE KEY BLOCK-----')
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1****')
  out = out.replace(/sk-ant-[A-Za-z0-9_-]{12,}/g, (m) => redactSecret(m))
  out = out.replace(/sk-[A-Za-z0-9_-]{12,}/g, (m) => redactSecret(m))
  out = out.replace(/ghp_[A-Za-z0-9]{20,}/g, (m) => redactSecret(m))
  out = out.replace(/github_pat_[A-Za-z0-9_]{20,}/g, (m) => redactSecret(m))
  out = out.replace(/AKIA[0-9A-Z]{16}/g, (m) => redactSecret(m))
  out = out.replace(/AIza[0-9A-Za-z_-]{30,}/g, (m) => redactSecret(m))
  out = out.replace(/npm_[A-Za-z0-9]{20,}/g, (m) => redactSecret(m))
  out = out.replace(/xox[baprs]-[A-Za-z0-9-]{16,}/g, (m) => redactSecret(m))
  return out
}

/** @param {string} text */
function redactPaths(text) {
  let out = text
  out = out.replace(FILE_URI, '<local-path>')
  out = out.replace(UNC_PATH, '<local-path>')
  out = out.replace(WIN_USER_PATH, '$1<user>')
  out = out.replace(MAC_USER_PATH, '$1<user>')
  out = out.replace(LINUX_USER_PATH, '$1<user>')
  out = out.replace(WIN_ABS_PATH, '<local-path>')
  out = out.replace(POSIX_ABS_PATH, () => '<local-path>')
  return out
}

/** @param {string} text */
function redactContacts(text) {
  let out = text.replace(EMAIL_PATTERN, (m) => {
    if (m.startsWith('git@')) return m
    const at = m.indexOf('@')
    const local = m.slice(0, at)
    const domain = m.slice(at + 1)
    return (local.slice(0, 1) || '*') + '***@' + domain
  })
  out = out.replace(PHONE_PATTERN, '$1****$2')
  return out
}

/**
 * 对一段任意文本做脱敏（密钥 / Webhook / 私钥头 / 本机绝对路径 / 邮箱 / 手机号）。
 * @param {unknown} raw
 * @returns {string}
 */
export function redactText(raw) {
  const text = typeof raw === 'string' ? raw : String(raw ?? '')
  if (text === '') return ''
  let out = redactUrlsAndSecrets(text)
  out = redactPaths(out)
  out = redactContacts(out)
  return out
}

/**
 * 对单行代码/文本片段脱敏并裁剪。
 * @param {unknown} lineText
 * @param {number} [maxChars]
 * @returns {string}
 */
export function redactExcerpt(lineText, maxChars = 180) {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : 180
  let out = redactText(lineText)
  out = out.replace(/\s+/g, ' ').trim()
  if (out.length > limit) out = out.slice(0, Math.max(0, limit - 1)) + '…'
  return out
}

/**
 * 清洗告警 / 错误信息，确保零本机绝对路径与零凭据泄露。
 * @param {unknown} text
 * @returns {string}
 */
export function sanitizeDiagnosticText(text) {
  let out = redactText(text)
  out = out.replace(/\s+/g, ' ').trim()
  if (out.length > 500) out = out.slice(0, 499) + '…'
  return out
}

/**
 * 稳定 16 位 hex 指纹。
 * @param {unknown} targetId
 * @param {unknown} ruleId
 * @param {unknown} file
 * @param {unknown} line
 * @returns {string}
 */
export function makeFingerprint(targetId, ruleId, file, line) {
  const input = [targetId, ruleId, file, line].map((v) => String(v ?? '')).join('|')
  return createHash('sha256').update(input, 'utf8').digest('hex').slice(0, 16)
}

export const REDACT_INTERNALS = Object.freeze({ SECRET_PATTERNS })
