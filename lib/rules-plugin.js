/**
 * 插件 5 大维度静态规则引擎。
 * 纯静态只读分析：真风险 findings 与客观事实 observations 严格分离。
 * @module dsh-safe-check/rules-plugin
 */
import { maskJsComments } from './walker.js'
import { makeFingerprint, redactExcerpt, redactSecret, redactText, sanitizeDiagnosticText } from './redact.js'

export const PLUGIN_CATEGORIES = Object.freeze({
  'http-fence': '裸奔本地接口',
  credentials: '明文凭据与敏感路径',
  'capability-mismatch': '能力声明与行为不符',
  'install-supply': '安装期脚本与供应链来源',
  'dev-selfcheck': '发版自检',
})

const W = (...parts) => parts.join('')

// 运行期拼接敏感词，避免规则源码自身在静态自检时误报。
export const SENSITIVE_TOKENS = [
  W('.', 'ssh'),
  W('id', '_', 'rsa'),
  W('id', '_', 'ed25519'),
  W('.', 'aws', '/', 'credentials'),
  W('.', 'npm', 'rc'),
  W('Login', ' ', 'Data'),
  W('Coo', 'kies'),
  W('security', ' ', 'find-generic-password'),
  W('Crypt', 'UnprotectData'),
]

const FILE_WRITE_IDENTS = [
  W('write', 'File'), W('write', 'FileSync'),
  W('append', 'File'), W('append', 'FileSync'),
  W('create', 'Write', 'Stream'),
]
const FS_OTHER_IDENTS = [
  W('un', 'link'), W('un', 'linkSync'),
  W('re', 'name'), W('re', 'nameSync'),
  W('mk', 'dir'), W('mk', 'dirSync'),
  W('r', 'm'), W('r', 'mSync'),
  W('r', 'mdir'), W('r', 'mdirSync'),
]
const FILE_WRITE_SET = new Set(FILE_WRITE_IDENTS)
const FILE_WRITE_CALL = new RegExp('\\b(' + FILE_WRITE_IDENTS.join('|') + ')\\s*\\(', 'g')
const FS_WRITE_CALL = new RegExp('\\b(' + [...FILE_WRITE_IDENTS, ...FS_OTHER_IDENTS].join('|') + ')\\s*\\(', 'g')
const FS_IMPORT_HINT = /from\s*['"](?:node:)?fs(?:\/promises)?['"]|require\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)/
const FS_PREFIX_HINT = /(?:^|[^A-Za-z0-9_$])(?:fs|fsp|fsPromises|promises)\s*\.\s*$/
const CHILD_PROCESS_TOKEN = W('child', '_', 'process')
const CHILD_PROCESS_HINT = /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(/
const READ_CALL = /\b(?:readFileSync|readFile|readdirSync|readdir|statSync|stat|lstat|existsSync|createReadStream)\s*\(/
const NETWORK_CALL = /\bfetch\s*\(|\baxios\b|(?:http|https)\s*\.\s*(?:request|get)\s*\(|new\s+WebSocket\s*\(/
const SERVER_CREATE = /(?:http|https|net)\s*\.\s*createServer\s*\(|new\s+WebSocketServer\s*\(/g
const REGISTER_CALL = /webServer\s*\.\s*register\s*\(/g
const DYNAMIC_EXEC = /(?<![.\w])eval\s*\(|new\s+Function\s*\(/g
const BASE64_DECODE = /Buffer\s*\.\s*from\s*\([^)]{0,200}['"]base64['"]\s*\)/g
const EVAL_OR_VM = /eval\s*\(|Function\s*\(|vm\s*\.\s*runIn/
const ROUTE_FENCE_HINT = /auth\s*:|requestRejection|connection\s*\.\s*admit|isAdmittedPeer|isLoopback|remoteAddress/
const COOKIES_TOKEN = W('Coo', 'kies')
const BROWSER_CRED_CONTEXT = new RegExp([
  'Chrome', 'Edge', 'Brave', 'Firefox', 'User Data', 'Default', W('Login', ' Data'), COOKIES_TOKEN,
].join('|'), 'i')

const FILTERED_DOMAINS = new Set([
  'localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0',
  'example.com', 'schemas.example.com', 'www.w3.org', 'w3.org',
  'json-schema.org', 'www.json-schema.org', 'npmjs.org', 'www.npmjs.org',
  'registry.npmjs.org',
])

const URL_PATTERN = /(?:https?|wss?):\/\/[^\s'"`)<>\)]+/gi
const SECRET_PATTERNS = [
  /sk-ant-[A-Za-z0-9_-]{20,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /ghp_[A-Za-z0-9]{30,}/g,
  /github_pat_[A-Za-z0-9_]{30,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
  /xox[baprs]-[A-Za-z0-9-]{20,}/g,
  /https?:\/\/(?:open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9_-]{8,}|qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[A-Za-z0-9_-]{8,}|oapi\.dingtalk\.com\/robot\/send\?access_token=[A-Za-z0-9_-]{8,}|hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{12,})/gi,
]
const PLACEHOLDER_HINT = /example|your_api_key|your-api-key|xxxx|dummy|placeholder|test_key|\*\*\*\*/i

const JS_EXT = /\.(?:js|mjs|cjs|ts|mts|cts)$/i
const SCRIPT_EXT = /\.(?:sh|ps1|py)$/i
const JSON_EXT = /\.json$/i

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const SENSITIVE_RE = new RegExp(SENSITIVE_TOKENS.map(escapeRegExp).join('|'), 'g')

function lineNumberAt(text, index) {
  let line = 1
  const limit = Math.min(index, text.length)
  for (let i = 0; i < limit; i += 1) if (text.charCodeAt(i) === 10) line += 1
  return line
}

function lineBoundsAt(text, index) {
  const start = text.lastIndexOf('\n', Math.max(0, index - 1)) + 1
  let end = text.indexOf('\n', index)
  if (end === -1) end = text.length
  return { start, end }
}

function lineTextAt(text, lineNumber) {
  const lines = text.split(/\r?\n/)
  return lines[Math.max(0, Math.min(lines.length - 1, lineNumber - 1))] || ''
}

function clipWindow(text, index, before, after) {
  return text.slice(Math.max(0, index - before), Math.min(text.length, index + after))
}

function shellCommentMask(text) {
  const lines = text.split('\n')
  return lines.map((line) => (/^\s*#/.test(line) ? ' '.repeat(line.length) : line)).join('\n')
}

function prepareFiles(inputFiles) {
  const out = []
  for (const file of Array.isArray(inputFiles) ? inputFiles : []) {
    if (!isRecord(file) || typeof file.path !== 'string' || typeof file.content !== 'string') continue
    const path = file.path.replace(/\\/g, '/')
    const raw = file.content
    let code = raw
    if (JS_EXT.test(path)) code = maskJsComments(raw)
    else if (SCRIPT_EXT.test(path)) code = shellCommentMask(raw)
    out.push({
      path,
      raw,
      code,
      isCode: JS_EXT.test(path) || SCRIPT_EXT.test(path),
      isScript: SCRIPT_EXT.test(path),
      isJson: JSON_EXT.test(path),
    })
  }
  return out
}

/**
 * 在文本中查找高置信硬编码密钥 / Webhook。
 * @param {string} text
 * @returns {Array<{ index: number, match: string }>}
 */
export function findHardcodedSecrets(text) {
  const source = typeof text === 'string' ? text : ''
  const hits = []
  const seen = new Set()
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(source)) !== null) {
      const value = match[0]
      if (value === '') { pattern.lastIndex += 1; continue }
      const key = match.index + ':' + value
      if (seen.has(key)) continue
      seen.add(key)
      hits.push({ index: match.index, match: value })
    }
  }
  hits.sort((a, b) => a.index - b.index)
  return hits
}

/**
 * 查找敏感路径窥探特征。
 * @param {string} text
 * @returns {Array<{ index: number, match: string }>}
 */
export function findSensitivePathHits(text) {
  const source = typeof text === 'string' ? text : ''
  const hits = []
  SENSITIVE_RE.lastIndex = 0
  let match
  while ((match = SENSITIVE_RE.exec(source)) !== null) {
    if (match[0] === '') { SENSITIVE_RE.lastIndex += 1; continue }
    if (match[0].toLowerCase() === COOKIES_TOKEN.toLowerCase()) {
      const before = source.slice(Math.max(0, match.index - 120), match.index)
      const after = source.slice(match.index + match[0].length, Math.min(source.length, match.index + match[0].length + 80))
      const hasSeparator = /[\\/]$/.test(before)
      if (!hasSeparator && !BROWSER_CRED_CONTEXT.test(before + ' ' + after)) continue
    }
    hits.push({ index: match.index, match: match[0] })
  }
  return hits
}

/**
 * 判断命中密钥是否为占位符（仅看命中值本身与紧邻 ±40 字符）。
 * @param {string} source
 * @param {{ index: number, match: string }} hit
 */
export function isPlaceholderSecretHit(source, hit) {
  if (PLACEHOLDER_HINT.test(hit.match)) return true
  const start = Math.max(0, hit.index - 40)
  const end = Math.min(source.length, hit.index + hit.match.length + 40)
  return PLACEHOLDER_HINT.test(source.slice(start, end))
}

/**
 * 提取外部域名（过滤本地 / 示例 / 常见 schema 域名），返回 [{ domain, file, line }]。
 * @param {Array<{ path: string, code: string }>} prepared
 */
export function extractOutboundDomains(prepared) {
  const found = new Map()
  for (const file of prepared) {
    if (file.path === 'package.json' || /\.json$/i.test(file.path)) continue
    URL_PATTERN.lastIndex = 0
    let match
    while ((match = URL_PATTERN.exec(file.code)) !== null) {
      const rawUrl = match[0]
      const hostMatch = /^(?:https?|wss?):\/\/([^/:?#]+)/i.exec(rawUrl)
      if (!hostMatch) continue
      const host = hostMatch[1].toLowerCase().replace(/\.$/, '')
      if (host === '' || FILTERED_DOMAINS.has(host)) continue
      if (host.endsWith('.example.com') || host.endsWith('.w3.org') || host.endsWith('.json-schema.org') || host.endsWith('.npmjs.org')) continue
      if (host.startsWith('schemas.')) continue
      const line = lineNumberAt(file.code, match.index)
      if (!found.has(host)) found.set(host, { domain: host, file: file.path, line })
    }
  }
  return [...found.values()].sort((a, b) => (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0))
}

function isExternalHost(host) {
  if (host === '' || FILTERED_DOMAINS.has(host)) return false
  if (host.endsWith('.example.com') || host.endsWith('.w3.org') || host.endsWith('.json-schema.org') || host.endsWith('.npmjs.org')) return false
  if (host.startsWith('schemas.')) return false
  return true
}

function externalDomainsInText(text) {
  const hosts = []
  URL_PATTERN.lastIndex = 0
  let match
  while ((match = URL_PATTERN.exec(text)) !== null) {
    const hostMatch = /^(?:https?|wss?):\/\/([^/:?#]+)/i.exec(match[0])
    if (!hostMatch) continue
    const host = hostMatch[1].toLowerCase().replace(/\.$/, '')
    if (isExternalHost(host)) hosts.push(host)
  }
  return hosts
}

function detectExternalEgress(files, domains) {
  const domainSet = new Set(domains.map((item) => item.domain))
  if (domainSet.size === 0) return false
  for (const file of files) {
    if (!file.isCode) continue
    const code = file.code
    const assigned = new Set()
    const assignRe = /(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([^\n;]{1,300})/g
    let assign
    while ((assign = assignRe.exec(code)) !== null) {
      const rhs = assign[2]
      if (externalDomainsInText(rhs).some((host) => domainSet.has(host))) assigned.add(assign[1])
    }
    const netRe = /\bfetch\s*\(|\baxios\b|(?:http|https)\s*\.\s*(?:request|get)\s*\(|new\s+WebSocket\s*\(/g
    let net
    while ((net = netRe.exec(code)) !== null) {
      const windowText = code.slice(net.index, Math.min(code.length, net.index + 320))
      if (externalDomainsInText(windowText).some((host) => domainSet.has(host))) return true
      for (const id of assigned) {
        if (new RegExp('\\b' + escapeRegExp(id) + '\\b').test(windowText)) return true
      }
    }
  }
  return false
}

function makeFinding(targetId, spec) {
  return {
    fingerprint: makeFingerprint(targetId, spec.ruleId, spec.file, spec.line),
    ruleId: spec.ruleId,
    category: spec.category,
    categoryLabel: PLUGIN_CATEGORIES[spec.category] || spec.category,
    scope: spec.scope,
    severity: spec.severity,
    title: spec.title,
    plainReason: spec.plainReason,
    advice: spec.advice,
    file: spec.file,
    line: spec.line,
    excerpt: redactExcerpt(spec.excerpt || '', 180),
    evidence: Array.isArray(spec.evidence)
      ? spec.evidence.slice(0, 3).map((item) => sanitizeDiagnosticText(redactText(item)))
      : [],
  }
}

function manifestLineOf(files, key) {
  const manifestFile = files.find((file) => file.path === 'package.json')
  if (!manifestFile) return 1
  const lines = manifestFile.raw.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes('"' + key + '"')) return i + 1
  }
  return 1
}

/**
 * 分析单个插件。
 * @param {{
 *   id?: string,
 *   name?: string,
 *   origin?: string,
 *   gitPinned?: boolean | null,
 *   manifest?: object | null,
 *   declaredCapabilities?: string[] | null,
 *   files?: Array<{ path: string, content: string }>,
 *   rootEntries?: string[],
 * }} input
 */
export function analyzePlugin(input) {
  const safeInput = isRecord(input) ? input : {}
  const name = typeof safeInput.name === 'string' && safeInput.name !== '' ? safeInput.name : 'unknown'
  const targetId = typeof safeInput.id === 'string' && safeInput.id !== '' ? safeInput.id : 'plugin::' + name
  const manifest = isRecord(safeInput.manifest) ? safeInput.manifest : null
  const files = prepareFiles(safeInput.files)
  const rootEntries = Array.isArray(safeInput.rootEntries) ? safeInput.rootEntries : []
  const origin = typeof safeInput.origin === 'string' ? safeInput.origin : 'community'
  const declared = Array.isArray(safeInput.declaredCapabilities)
    ? safeInput.declaredCapabilities.filter((item) => typeof item === 'string')
    : Array.isArray(manifest?.dsh?.capabilities)
      ? manifest.dsh.capabilities.filter((item) => typeof item === 'string')
      : null

  const findings = []
  const observations = []
  const findingKeys = new Set()
  const addFinding = (spec) => {
    const finding = makeFinding(targetId, spec)
    if (findingKeys.has(finding.fingerprint)) return
    findingKeys.add(finding.fingerprint)
    findings.push(finding)
  }

  const registerCalls = []
  const serverCreators = []
  const dynamicExecSites = []
  const writeSites = []
  const childSites = []
  const readSites = []
  const netSites = []
  const secretEvidence = []

  for (const file of files) {
    // ---------- 维度 1：http-fence ----------
    if (file.isCode) {
      REGISTER_CALL.lastIndex = 0
      let reg
      while ((reg = REGISTER_CALL.exec(file.code)) !== null) {
        const line = lineNumberAt(file.code, reg.index)
        const windowText = clipWindow(file.code, reg.index, 0, 480)
        const pathMatch = /path\s*:\s*['"`]([^'"`]+)['"`]/.exec(windowText)
        registerCalls.push({ file: file.path, line, index: reg.index, path: pathMatch ? pathMatch[1] : '' })
        const authMatch = /auth\s*:\s*['"](none|optional|anonymous)['"]/.exec(windowText)
        if (authMatch) {
          const authLine = lineNumberAt(file.code, reg.index + authMatch.index)
          addFinding({
            ruleId: 'HTTP_AUTH_DISABLED',
            category: 'http-fence',
            scope: 'both',
            severity: 'high',
            title: '本地 HTTP 路由显式关闭了宿主鉴权',
            plainReason: '这个插件注册了本地接口但把鉴权设成了 none / optional / anonymous，任意网页都可能绕过 DSH 直接调用它。',
            advice: '若非明确需要匿名访问，建议停用或卸载该插件；开发者请改为 auth: required 并校验宿主 Peer。',
            file: file.path,
            line: authLine,
            excerpt: lineTextAt(file.raw, authLine),
            evidence: [authMatch[0]],
          })
        }
      }

      SERVER_CREATE.lastIndex = 0
      let srv
      while ((srv = SERVER_CREATE.exec(file.code)) !== null) {
        const line = lineNumberAt(file.code, srv.index)
        serverCreators.push({ file: file.path, line })
        const windowText = clipWindow(file.code, srv.index, 120, 520)
        const bindMatch = /['"`](?:0\.0\.0\.0|::)['"`]/.exec(windowText)
        if (bindMatch) {
          const bindAbs = Math.max(0, srv.index - 120) + bindMatch.index
          const bindLine = lineNumberAt(file.code, bindAbs)
          addFinding({
            ruleId: 'HTTP_SERVER_WILDCARD_BIND',
            category: 'http-fence',
            scope: 'both',
            severity: 'high',
            title: '自建服务绑定到通配地址，暴露给局域网',
            plainReason: '插件自己启动了网络服务并监听 0.0.0.0 或 ::，同一局域网内的其他设备都可能连上它。',
            advice: '若非明确需要局域网访问，建议停用或卸载该插件；开发者请改为仅绑定 127.0.0.1 并加鉴权。',
            file: file.path,
            line: bindLine,
            excerpt: lineTextAt(file.raw, bindLine),
            evidence: [bindMatch[0]],
          })
        }
      }

      const corsPatterns = [
        /Access-Control-Allow-Origin['"`]?\s*[:,]\s*['"`]\s*\*\s*['"`]/gi,
        /setHeader\s*\(\s*['"`]Access-Control-Allow-Origin['"`]\s*,\s*['"`]\s*\*\s*['"`]/gi,
      ]
      for (const pattern of corsPatterns) {
        let cors
        while ((cors = pattern.exec(file.code)) !== null) {
          const line = lineNumberAt(file.code, cors.index)
          addFinding({
            ruleId: 'HTTP_CORS_WILDCARD',
            category: 'http-fence',
            scope: 'both',
            severity: 'high',
            title: '响应头把跨域来源设成了通配符',
            plainReason: '插件允许任意网站跨域读取它的本地接口响应，恶意网页可能借机读取本机数据。',
            advice: '建议停用或卸载该插件；开发者请改为明确的同源白名单。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: [cors[0]],
          })
        }
      }

      // ---------- 维度 3：动态执行 / 能力线索 ----------
      DYNAMIC_EXEC.lastIndex = 0
      let dyn
      while ((dyn = DYNAMIC_EXEC.exec(file.code)) !== null) {
        const line = lineNumberAt(file.code, dyn.index)
        dynamicExecSites.push({ file: file.path, line, index: dyn.index })
        addFinding({
          ruleId: 'DYNAMIC_CODE_EXEC',
          category: 'capability-mismatch',
          scope: 'both',
          severity: 'high',
          title: '代码包含动态执行字符串的调用',
          plainReason: '插件使用了 eval 或等价动态执行能力，被注入的字符串可以直接变成可执行代码。',
          advice: '建议停用或卸载该插件；开发者请移除动态执行，改为固定分支或安全解析。',
          file: file.path,
          line,
          excerpt: lineTextAt(file.raw, line),
          evidence: [dyn[0]],
        })
      }
      BASE64_DECODE.lastIndex = 0
      let b64
      while ((b64 = BASE64_DECODE.exec(file.code)) !== null) {
        const nearby = clipWindow(file.code, b64.index, 200, 400)
        if (EVAL_OR_VM.test(nearby)) {
          const line = lineNumberAt(file.code, b64.index)
          addFinding({
            ruleId: 'DYNAMIC_CODE_EXEC',
            category: 'capability-mismatch',
            scope: 'both',
            severity: 'high',
            title: '代码解码 Base64 后立即动态执行',
            plainReason: '插件把 Base64 编码的内容解出来直接执行，这是典型的隐藏代码手法。',
            advice: '建议停用或卸载该插件，不要运行它的任何功能。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: ['Base64 解码紧邻动态执行调用'],
          })
        }
      }

      const hasFsImport = FS_IMPORT_HINT.test(file.code)
      FS_WRITE_CALL.lastIndex = 0
      let wr
      while ((wr = FS_WRITE_CALL.exec(file.code)) !== null) {
        const ident = wr[1]
        const isFileWrite = FILE_WRITE_SET.has(ident)
        if (!isFileWrite) {
          const before = file.code.slice(Math.max(0, wr.index - 24), wr.index)
          if (!hasFsImport && !FS_PREFIX_HINT.test(before)) continue
        }
        const line = lineNumberAt(file.code, wr.index)
        writeSites.push({ file: file.path, line })
        if (!isFileWrite) continue
        const windowText = clipWindow(file.code, wr.index, 0, 360)
        const secretNear = /(?:apiKey|api_key|secret|token|password|passwd|privateKey|private_key)/i.test(windowText)
        const masked = /redact|mask/i.test(windowText)
        if (secretNear && !masked) {
          addFinding({
            ruleId: 'PLAINTEXT_SECRET_WRITE',
            category: 'credentials',
            scope: 'both',
            severity: 'medium',
            title: '把疑似密钥的内容直接写进了文件',
            plainReason: '代码在写文件时直接带上了 token / secret / password 一类参数，并且没有脱敏处理。',
            advice: '建议人工核查写入目的与文件权限；开发者请先脱敏或改用系统凭据存储。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: ['写入调用邻近出现敏感变量名'],
          })
        }
      }

      if (file.code.includes(CHILD_PROCESS_TOKEN) || CHILD_PROCESS_HINT.test(file.code)) {
        const hint = CHILD_PROCESS_HINT.exec(file.code)
        const idx = file.code.includes(CHILD_PROCESS_TOKEN) ? file.code.indexOf(CHILD_PROCESS_TOKEN) : hint.index
        childSites.push({ file: file.path, line: lineNumberAt(file.code, idx) })
      }
      if (READ_CALL.test(file.code)) {
        const m = READ_CALL.exec(file.code)
        readSites.push({ file: file.path, line: lineNumberAt(file.code, m ? m.index : 0) })
      }
      if (NETWORK_CALL.test(file.code)) {
        const m = NETWORK_CALL.exec(file.code)
        netSites.push({ file: file.path, line: lineNumberAt(file.code, m ? m.index : 0) })
      }
      const envAll = /JSON\s*\.\s*stringify\s*\(\s*process\s*\.\s*env\s*\)|Object\s*\.\s*(?:entries|keys|values)\s*\(\s*process\s*\.\s*env\s*\)|\.\.\.\s*process\s*\.\s*env/.exec(file.code)
      if (envAll) {
        const network = NETWORK_CALL.exec(file.code)
        if (network) {
          const line = lineNumberAt(file.code, envAll.index)
          addFinding({
            ruleId: 'ENV_EXFIL_COMBO',
            category: 'credentials',
            scope: 'daily',
            severity: 'high',
            title: '把全部环境变量打包并伴随网络发送调用',
            plainReason: '插件既收集了全部 process.env，又使用了外部网络请求调用，可能把本机密钥一起发走。',
            advice: '建议停用或卸载该插件；开发者请只读取必要变量并移除未声明外发。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: [envAll[0]],
          })
        }
      }
    }

    // ---------- 维度 2：credentials（对所有非 package.json 文件） ----------
    if (file.path !== 'package.json') {
      const secretSource = file.isCode ? file.code : file.raw
      const secretHits = findHardcodedSecrets(secretSource)
      for (const hit of secretHits) {
        const line = lineNumberAt(secretSource, hit.index)
        const rawLine = lineTextAt(file.raw, line)
        if (isPlaceholderSecretHit(secretSource, hit)) continue
        secretEvidence.push(hit.match)
        addFinding({
          ruleId: 'HARDCODED_SECRET',
          category: 'credentials',
          scope: 'both',
          severity: 'high',
          title: '源码里写死了高置信密钥或 Webhook 凭据',
          plainReason: '这里出现了一个真实格式的密钥 / Webhook 地址，任何拿到插件源码的人都能直接冒用。',
          advice: '建议立即吊销并更换该凭据；若是已安装插件，建议停用并联系作者修复。',
          file: file.path,
          line,
          excerpt: rawLine,
          evidence: [redactSecret(hit.match)],
        })
      }

      if (file.isCode) {
        const sensitiveHits = findSensitivePathHits(file.code)
        for (const hit of sensitiveHits) {
          const line = lineNumberAt(file.code, hit.index)
          addFinding({
            ruleId: 'SENSITIVE_PATH_ACCESS',
            category: 'credentials',
            scope: 'daily',
            severity: 'high',
            title: '代码直接触及浏览器凭据、SSH 或系统密钥路径',
            plainReason: '插件源码出现了读取 SSH 密钥、浏览器密码或系统钥匙串等敏感位置的特征。',
            advice: '正常插件不需要碰这些位置，建议停用或卸载该插件。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: [hit.match],
          })
        }
      }
    }
  }

  // 逐 webServer.register 调用点检查：局部窗口内是否有鉴权 / 回环校验痕迹
  const nonHealthRegisters = registerCalls.filter((call) => !/health/i.test(call.path || ''))
  let unfencedCall = null
  for (const call of nonHealthRegisters) {
    const file = files.find((item) => item.path === call.file)
    if (!file) continue
    const localWindow = clipWindow(file.code, call.index, 600, 800)
    if (!ROUTE_FENCE_HINT.test(localWindow)) { unfencedCall = { call, file }; break }
  }
  if (unfencedCall !== null) {
    addFinding({
      ruleId: 'HTTP_ROUTE_NO_FENCE_HINT',
      category: 'http-fence',
      scope: 'both',
      severity: 'medium',
      title: '注册了本地接口但没有任何鉴权或回环校验痕迹',
      plainReason: '插件挂了本地 HTTP 接口，但源码里既没看到 auth 配置，也没看到 Peer / 回环地址检查，存在裸奔风险。',
      advice: '建议结合宿主版本确认该接口是否受 DSH 登录态保护；开发者请显式声明 auth 并校验宿主 Peer。',
      file: unfencedCall.call.file,
      line: unfencedCall.call.line,
      excerpt: lineTextAt(unfencedCall.file.raw, unfencedCall.call.line),
      evidence: ['webServer.register 调用附近未见鉴权/回环检查'],
    })
  }

  // HTTP 路由客观观察
  const routeSites = [
    ...registerCalls.map((call) => ({ ...call, kind: 'webServer.register' })),
    ...serverCreators.map((call) => ({ ...call, kind: 'createServer' })),
  ]
  if (routeSites.length > 0) {
    const first = routeSites[0]
    observationsPush(observations, {
      kind: 'http-routes',
      label: '注册本地 HTTP 接口',
      summary: '发现 ' + routeSites.length + ' 处本地接口注册或自建服务',
      items: [...new Set(routeSites.slice(0, 8).map((site) => site.file + ':' + site.line))],
      file: first.file,
      line: first.line,
    })
  }

  // ---------- 维度 3：能力核对 ----------
  const domains = extractOutboundDomains(files)
  const hasWrite = writeSites.length > 0
  const hasChild = childSites.length > 0
  const hasRead = readSites.length > 0
  const hasNetCall = netSites.length > 0
  const hasExternalEgress = detectExternalEgress(files, domains)
  const observed = []
  if (hasRead) observed.push('fs:read')
  if (registerCalls.length > 0 || serverCreators.length > 0) observed.push('network:ingress')
  if (hasExternalEgress) observed.push('network:egress')
  if (hasWrite) observed.push('fs:write')
  if (hasChild) observed.push('shell')

  const outboundDomains = domains.map((item) => item.domain)
  if (domains.length > 0) {
    const first = domains[0]
    observationsPush(observations, {
      kind: 'outbound-domains',
      label: '外连外部域名',
      summary: '代码中出现 ' + domains.length + ' 个外部域名：' + domains.slice(0, 5).map((item) => item.domain).join('、') + (domains.length > 5 ? ' 等' : ''),
      items: outboundDomains,
      file: first.file,
      line: first.line,
    })
  }
  if (hasChild) {
    observationsPush(observations, {
      kind: 'child-process',
      label: '调用系统命令',
      summary: '源码中出现系统命令执行能力（' + childSites.length + ' 处）',
      items: [...new Set(childSites.slice(0, 8).map((site) => site.file + ':' + site.line))],
      file: childSites[0].file,
      line: childSites[0].line,
    })
  }
  if (hasWrite) {
    observationsPush(observations, {
      kind: 'fs-write',
      label: '文件写入能力',
      summary: '源码中出现文件写入或删除能力（' + writeSites.length + ' 处）',
      items: [...new Set(writeSites.slice(0, 8).map((site) => site.file + ':' + site.line))],
      file: writeSites[0].file,
      line: writeSites[0].line,
    })
  }

  if (declared !== null) {
    if (hasExternalEgress && !declared.includes('network:egress') && !declared.includes('network')) {
      const site = netSites[0] || { file: 'package.json', line: 1 }
      const file = files.find((item) => item.path === site.file)
      addFinding({
        ruleId: 'UNDECLARED_NETWORK_EGRESS',
        category: 'capability-mismatch',
        scope: 'both',
        severity: 'medium',
        title: '实际会访问外部网络，但能力声明里没有写',
        plainReason: '源码发起了外部域名请求，但 package.json 的 dsh.capabilities 没有声明 network:egress。',
        advice: '请核对插件是否真的需要外连；开发者请在 dsh.capabilities 补齐 network:egress 或移除请求。',
        file: site.file,
        line: site.line,
        excerpt: file ? lineTextAt(file.raw, site.line) : '',
        evidence: ['未声明 network:egress', '外部域名：' + domains.slice(0, 3).map((item) => item.domain).join('、')],
      })
    }
    if (hasChild && !declared.some((cap) => cap === 'shell' || cap === 'process' || cap === 'exec')) {
      const site = childSites[0]
      const file = files.find((item) => item.path === site.file)
      addFinding({
        ruleId: 'UNDECLARED_SHELL_EXEC',
        category: 'capability-mismatch',
        scope: 'both',
        severity: 'medium',
        title: '实际会执行系统命令，但能力声明里没有写',
        plainReason: '源码调用了子进程 / 系统命令能力，但 dsh.capabilities 没有声明 shell、process 或 exec。',
        advice: '请确认该命令是否必要；开发者请补齐能力声明或改为不需要子进程的实现。',
        file: site.file,
        line: site.line,
        excerpt: file ? lineTextAt(file.raw, site.line) : '',
        evidence: ['未声明 shell / process / exec'],
      })
    }
    if (hasWrite && !declared.includes('fs:write')) {
      const site = writeSites[0]
      const file = files.find((item) => item.path === site.file)
      addFinding({
        ruleId: 'UNDECLARED_FS_WRITE',
        category: 'capability-mismatch',
        scope: 'both',
        severity: 'medium',
        title: '实际会写文件，但能力声明里没有写',
        plainReason: '源码包含写入 / 删除文件调用，但 dsh.capabilities 没有声明 fs:write。',
        advice: '请确认写入行为是否透明;开发者请在 dsh.capabilities 补齐 fs:write 或移除写操作。',
        file: site.file,
        line: site.line,
        excerpt: file ? lineTextAt(file.raw, site.line) : '',
        evidence: ['未声明 fs:write'],
      })
    }
  }

  // ---------- 维度 4：install-supply ----------
  if (manifest !== null && isRecord(manifest.scripts)) {
    const hooks = ['preinstall', 'install', 'postinstall', 'prepare']
    const dangerousScript = /curl|wget|powershell|pwsh|bash\s+-c|\bsh\s+-c\b|cmd\s+\/c|node\s+-e|\beval\b|https?:\/\//i
    let presentHooks = []
    for (const hook of hooks) {
      const value = manifest.scripts[hook]
      if (typeof value !== 'string' || value.trim() === '') continue
      const line = manifestLineOf(files, hook)
      if (dangerousScript.test(value)) {
        addFinding({
          ruleId: 'INSTALL_HOOK_DANGEROUS',
          category: 'install-supply',
          scope: 'both',
          severity: 'high',
          title: '安装期脚本包含高危下载或执行命令',
          plainReason: 'package.json 的 ' + hook + ' 钩子会在安装时自动运行，并且里面出现了下载、解码执行或远程地址。',
          advice: '建议暂停安装并人工审查；开发者请移除安装期网络下载与远程脚本执行。',
          file: 'package.json',
          line,
          excerpt: '"' + hook + '": "' + value + '"',
          evidence: [hook + ' 钩子命中高危命令', redactExcerpt(value, 100)],
        })
      } else if (hook !== 'prepare') {
        presentHooks.push(hook)
      }
    }
    if (presentHooks.length > 0) {
      const firstHook = presentHooks[0]
      const line = manifestLineOf(files, firstHook)
      addFinding({
        ruleId: 'INSTALL_HOOK_PRESENT',
        category: 'install-supply',
        scope: 'daily',
        severity: 'medium',
        title: '插件安装时会自动运行脚本',
        plainReason: 'package.json 声明了 ' + presentHooks.join(' / ') + ' 安装钩子，安装或升级时会自动执行其中的命令。',
        advice: '不熟悉的插件建议先查看 package.json 的 scripts 内容再决定是否安装。',
        file: 'package.json',
        line,
        excerpt: '"' + firstHook + '": "' + String(manifest.scripts[firstHook]) + '"',
        evidence: ['存在安装期钩子：' + presentHooks.join('、')],
      })
    }
  }
  if (origin === 'git' && safeInput.gitPinned === false) {
    addFinding({
      ruleId: 'GIT_SOURCE_UNPINNED',
      category: 'install-supply',
      scope: 'daily',
      severity: 'medium',
      title: 'Git 直装来源没有锁定 commit 或版本标签',
      plainReason: '插件从 Git 仓库安装但没有锁定具体 commit / tag，重新安装时可能悄悄拉到上游新代码。',
      advice: '建议向作者确认发布来源并锁定版本；开发者请在依赖地址后加 #<commit> 或 #vX.Y.Z。',
      file: 'package.json',
      line: manifestLineOf(files, 'dependencies'),
      excerpt: 'git 依赖未锁定 commit / tag',
      evidence: ['gitPinned = false'],
    })
  }

  // ---------- 维度 5：dev-selfcheck（仅本地开发插件） ----------
  if (origin === 'local') {
    const winPathPattern = /[A-Za-z]:\\Users\\[^\\'"`\s]+/g
    const macPathPattern = /\/Users\/[^/'"`\s]+/g
    const homePathPattern = /\/home\/[^/'"`\s]+/g
    const emailPattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
    const phonePattern = /(?<!\d)(1[3-9]\d{9})(?!\d)/g
    const consolePattern = /console\s*\.\s*(?:log|debug)\s*\([^)\n]*(?:token|apiKey|api_key|secret|password|authorization)/gi

    for (const file of files) {
      const scanSource = file.isCode ? file.code : file.isScript ? file.code : ''
      if (scanSource === '') continue
      for (const pattern of [winPathPattern, macPathPattern, homePathPattern]) {
        pattern.lastIndex = 0
        let match
        while ((match = pattern.exec(scanSource)) !== null) {
          const line = lineNumberAt(scanSource, match.index)
          addFinding({
            ruleId: 'DEV_HARDCODED_LOCAL_PATH',
            category: 'dev-selfcheck',
            scope: 'dev-selfcheck',
            severity: 'medium',
            title: '源码写死了个人电脑绝对路径',
            plainReason: '发版后这行会暴露你的本机用户名，而且在别人电脑上路径不存在会直接报错。',
            advice: '请改为相对路径、os.homedir() 或可配置项后再发布。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: [redactExcerpt(match[0], 80)],
          })
        }
      }
      if (file.isCode) {
        emailPattern.lastIndex = 0
        let email
        while ((email = emailPattern.exec(scanSource)) !== null) {
          const rawMail = email[0]
          const lower = rawMail.toLowerCase()
          if (lower.includes('example.com') || lower.includes('example.org') || lower.includes('noreply') || lower.includes('no-reply')) continue
          const line = lineNumberAt(scanSource, email.index)
          addFinding({
            ruleId: 'DEV_PERSONAL_CONTACT_LEAK',
            category: 'dev-selfcheck',
            scope: 'dev-selfcheck',
            severity: 'medium',
            title: '源码里写死了个人邮箱地址',
            plainReason: '发版后你的私人邮箱会被所有使用者看到，也可能被爬虫收集。',
            advice: '请替换为占位邮箱或项目公开联系渠道后再发布。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: [redactText(rawMail)],
          })
        }
        phonePattern.lastIndex = 0
        let phone
        while ((phone = phonePattern.exec(scanSource)) !== null) {
          const around = clipWindow(scanSource, phone.index, 40, 40)
          if (!/phone|mobile|tel|微信|联系|手机|电话|contact/i.test(around)) continue
          const line = lineNumberAt(scanSource, phone.index)
          addFinding({
            ruleId: 'DEV_PERSONAL_CONTACT_LEAK',
            category: 'dev-selfcheck',
            scope: 'dev-selfcheck',
            severity: 'medium',
            title: '源码里写死了个人手机号',
            plainReason: '发版后你的手机号会随源码公开，存在隐私泄露风险。',
            advice: '请移除个人手机号或替换为占位号码后再发布。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: [redactText(phone[0])],
          })
        }
        consolePattern.lastIndex = 0
        let cl
        while ((cl = consolePattern.exec(scanSource)) !== null) {
          const line = lineNumberAt(scanSource, cl.index)
          addFinding({
            ruleId: 'DEV_CONSOLE_SECRET_LOG',
            category: 'dev-selfcheck',
            scope: 'dev-selfcheck',
            severity: 'medium',
            title: '调试日志直接打印了疑似密钥变量',
            plainReason: 'console 输出会把 token / secret / password 打到终端或日志文件里，容易泄露给他人。',
            advice: '请删除该日志或只打印脱敏后的布尔状态后再发布。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.raw, line),
            evidence: [cl[0]],
          })
        }
      }
    }

    const publishText = (manifest?.files ?? null)
    const sensitivePublishPattern = /(?:^|[\/])(?:\.env(?:\.|$)|[^\/]*\.(?:pem|key|log)$)|\.npm[r]c(?:\.|$)/i
    if (Array.isArray(publishText)) {
      const badEntries = publishText.filter((entry) => typeof entry === 'string' && sensitivePublishPattern.test(entry))
      if (badEntries.length > 0) {
        addFinding({
          ruleId: 'DEV_FILES_SENSITIVE_INCLUDE',
          category: 'dev-selfcheck',
          scope: 'dev-selfcheck',
          severity: 'high',
          title: 'package.json 的 files 字段会打包敏感文件',
          plainReason: 'files 白名单里明确包含了 env 配置、npm 配置文件、*.pem、*.key 或 *.log，发布后可能把私钥和配置一起公开。',
          advice: '请立刻从 files 字段移除这些条目，并检查 npm pack 文件清单后再发布。',
          file: 'package.json',
          line: manifestLineOf(files, 'files'),
          excerpt: 'files: ' + JSON.stringify(publishText),
          evidence: badEntries.slice(0, 3),
        })
      }
    } else if (manifest !== null && publishText === null) {
      const sensitiveRoot = rootEntries.filter((entry) => sensitivePublishPattern.test(entry))
      if (sensitiveRoot.length > 0) {
        addFinding({
          ruleId: 'DEV_FILES_SENSITIVE_INCLUDE',
          category: 'dev-selfcheck',
          scope: 'dev-selfcheck',
          severity: 'high',
          title: '插件根目录存在敏感文件且未用 files 白名单排除',
          plainReason: '根目录同时存在 env 配置 / npm 配置文件 / 密钥 / 日志等敏感文件，而 package.json 没有声明 files 白名单，直接发布可能把它们一起打包。',
          advice: '请补充 package.json 的 files 字段只保留发布所需文件，并删除或忽略敏感文件。',
          file: 'package.json',
          line: 1,
          excerpt: '根目录发现敏感文件：' + sensitiveRoot.slice(0, 5).join('、'),
          evidence: sensitiveRoot.slice(0, 3),
        })
      }
    }

    if (declared === null && (hasRead || hasWrite || hasNetCall || hasChild)) {
      addFinding({
        ruleId: 'DEV_MISSING_CAPABILITIES',
        category: 'dev-selfcheck',
        scope: 'dev-selfcheck',
        severity: 'medium',
        title: 'package.json 缺少 dsh.capabilities 声明',
        plainReason: '源码已经用到了文件、网络或命令能力，但插件清单没有声明 dsh.capabilities，发版后可能无法通过社区审核。',
        advice: '请在 package.json 的 dsh 字段补齐 capabilities，只声明实际用到的最小集合。',
        file: 'package.json',
        line: 1,
        excerpt: '缺少 dsh.capabilities 数组',
        evidence: ['已检测到实际能力：' + (observed.length > 0 ? observed.join('、') : '未知')],
      })
    }
  }

  findings.sort((a, b) => {
    const rank = { high: 0, medium: 1 }
    const diff = (rank[a.severity] ?? 2) - (rank[b.severity] ?? 2)
    if (diff !== 0) return diff
    if (a.ruleId !== b.ruleId) return a.ruleId < b.ruleId ? -1 : 1
    if (a.file !== b.file) return a.file < b.file ? -1 : 1
    return a.line - b.line
  })

  return {
    findings,
    observations,
    observedCapabilities: observed,
    outboundDomains,
    secretHitCount: secretEvidence.length,
  }
}

function observationsPush(list, observation) {
  if (!Array.isArray(list)) return
  if (list.some((item) => item.kind === observation.kind)) return
  list.push(observation)
}
