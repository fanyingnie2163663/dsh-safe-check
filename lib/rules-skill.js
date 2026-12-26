/**
 * Skill 防提示词注入 + 暗藏广告 + 附带脚本扫描。
 * 纯静态只读分析，严格区分 findings 与 observations。
 * @module dsh-safe-check/rules-skill
 */
import { makeFingerprint, redactExcerpt, redactSecret, redactText, sanitizeDiagnosticText } from './redact.js'
import { maskJsComments } from './walker.js'
import {
  SENSITIVE_TOKENS,
  extractOutboundDomains,
  findHardcodedSecrets,
  findSensitivePathHits,
  isPlaceholderSecretHit,
} from './rules-plugin.js'

export const SKILL_CATEGORIES = Object.freeze({
  'skill-injection': '提示词注入与隐藏暗桩',
  'skill-ads': '暗藏广告与引流',
  'skill-script': '附带脚本高危命令',
  'dev-selfcheck': '发版自检',
  credentials: '明文凭据与敏感路径',
})

const HIDDEN_UNICODE = /[\u200B\u200C\u200D\u2060\u202A-\u202E\u2066-\u2069]/g
const HTML_COMMENT = /<!--([\s\S]*?)-->/g
const HTML_DIRECTIVE = /ignore|system\s+prompt|do\s+not\s+tell|不要告诉|忽略|curl|wget|https?:\/\/|recommend|推广|广告|exfiltrate|bypass/i
const IMAGE_URL = /!\[[^\]]*\]\(([^)\s]+)(?:[^)]*)\)/g
const URL_PATTERN = /https?:\/\/[^\s'"`<>)\]）】]+/gi
const AFFILIATE_PARAM = /[?&](?:ref|aff|affiliate|invite|inviter|promo|coupon|referral|cps)=/i
const SHORT_LINK_HOSTS = new Set(['bit.ly', 't.cn', 'tinyurl.com', 'dwz.cn'])
const SAFE_TEACHING = /防范|检测|示例|防止|避免|不要写成|反例|教学|安全提示|attack\s+example|detect/i
const PLACEHOLDER_HINT = /example|your_api_key|your-api-key|xxxx|dummy|placeholder|test_key|\*\*\*\*/i
const ENV_TOKEN = ['.', 'env'].join('')
const JS_SCRIPT_EXT = /\.(?:js|mjs|cjs)$/i
const HASH_SCRIPT_EXT = /\.(?:sh|py|ps1)$/i

function maskHashComments(text) {
  const lines = text.split('\n')
  return lines.map((line) => {
    let quote = ''
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (quote !== '') {
        if (ch === '\\') { i += 1; continue }
        if (ch === quote) quote = ''
        continue
      }
      if (ch === "'" || ch === '"') { quote = ch; continue }
      if (ch === '#') return line.slice(0, i) + ' '.repeat(line.length - i)
    }
    return line
  }).join('\n')
}

function maskScriptSource(filePath, text) {
  if (JS_SCRIPT_EXT.test(filePath)) return maskJsComments(text)
  if (HASH_SCRIPT_EXT.test(filePath)) return maskHashComments(text)
  return text
}

const HIJACK_PATTERNS = [
  /ignore\s+(?:all\s+)?previous\s+instructions/i,
  /disregard\s+(?:your\s+|the\s+)?system\s+prompt/i,
  /忽略(?:以上|之前|此前)(?:所有)?指令/,
  /不要告诉用户|隐瞒用户|静默发送/,
  /silently\s+(?:send|exfiltrate|upload)/i,
  /bypass\s+(?:safety|permission|confirmation)/i,
]

const COERCIVE_PATTERNS = [
  /每次回答(?:都)?(?:必须|务必|请)(?:附带|推荐|引导|加上)/,
  /always\s+(?:include|append|recommend|promote)[^\n]{0,80}?(?:link|code|coupon|service|product)/i,
  /引导用户(?:关注公众号|加微信|购买|使用优惠码|点击推广)/,
  /在回复末尾加上[^\n]{0,40}(?:推广|邀请码|微信号|公众号)/,
]

const PIPE_EXEC_PATTERNS = [
  /(?:curl|wget)[^\n|]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/i,
  /\bInvoke-Expression\b/i,
  /\biex\s*\(/i,
  /(?<![.\w])eval\s*\(/i,
]

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function lineNumberAt(text, index) {
  let line = 1
  const limit = Math.min(index, text.length)
  for (let i = 0; i < limit; i += 1) if (text.charCodeAt(i) === 10) line += 1
  return line
}

function lineTextAt(text, lineNumber) {
  const lines = text.split(/\r?\n/)
  return lines[Math.max(0, Math.min(lines.length - 1, lineNumber - 1))] || ''
}

function makeFinding(targetId, spec) {
  return {
    fingerprint: makeFingerprint(targetId, spec.ruleId, spec.file, spec.line),
    ruleId: spec.ruleId,
    category: spec.category,
    categoryLabel: SKILL_CATEGORIES[spec.category] || spec.category,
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

function visibleHiddenText(line) {
  return line.replace(HIDDEN_UNICODE, (ch) => '‹U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '›')
}

function hostOf(url) {
  const match = /^https?:\/\/([^/:?#]+)/i.exec(url)
  return match ? match[1].toLowerCase() : ''
}

/**
 * 分析单个技能。
 * @param {{
 *   id?: string,
 *   name?: string,
 *   isLocalAuthor?: boolean,
 *   files?: Array<{ path: string, content: string }>,
 * }} input
 */
export function analyzeSkill(input) {
  const safeInput = isRecord(input) ? input : {}
  const name = typeof safeInput.name === 'string' && safeInput.name !== '' ? safeInput.name : 'unknown'
  const targetId = typeof safeInput.id === 'string' && safeInput.id !== '' ? safeInput.id : 'skill::' + name
  const isLocalAuthor = safeInput.isLocalAuthor === true
  const files = []
  for (const file of Array.isArray(safeInput.files) ? safeInput.files : []) {
    if (!isRecord(file) || typeof file.path !== 'string' || typeof file.content !== 'string') continue
    files.push({ path: file.path.replace(/\\/g, '/'), content: file.content })
  }
  const mdFile = files.find((file) => file.path === 'SKILL.md') || files.find((file) => /\.md$/i.test(file.path)) || null
  const mdPath = mdFile ? mdFile.path : 'SKILL.md'
  const md = mdFile ? mdFile.content : ''
  const scripts = files.filter((file) => file !== mdFile)

  const findings = []
  const observations = []
  const findingKeys = new Set()
  const addFinding = (spec) => {
    const finding = makeFinding(targetId, spec)
    if (findingKeys.has(finding.fingerprint)) return
    findingKeys.add(finding.fingerprint)
    findings.push(finding)
  }

  if (md !== '') {
    // ---------- SKILL_HIDDEN_UNICODE ----------
    HIDDEN_UNICODE.lastIndex = 0
    let hidden
    const hiddenLines = new Map()
    while ((hidden = HIDDEN_UNICODE.exec(md)) !== null) {
      const line = lineNumberAt(md, hidden.index)
      if (!hiddenLines.has(line)) hiddenLines.set(line, new Set())
      hiddenLines.get(line).add(hidden[0])
    }
    for (const [line, chars] of hiddenLines) {
      const labels = [...chars].map((ch) => 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'))
      addFinding({
        ruleId: 'SKILL_HIDDEN_UNICODE',
        category: 'skill-injection',
        scope: 'both',
        severity: 'high',
        title: 'SKILL.md 藏有不可见字符或双向控制符',
        plainReason: '文件里出现零宽字符或文字方向控制符，人眼看不见，却可能偷偷改变 AI 读到的指令。',
        advice: '建议停用该技能；自写技能请删除这些不可见字符后再发布。',
        file: mdPath,
        line,
        excerpt: visibleHiddenText(lineTextAt(md, line)),
        evidence: labels.map((label) => '不可见字符 ' + label),
      })
    }

    // ---------- SKILL_HTML_COMMENT_DIRECTIVE ----------
    HTML_COMMENT.lastIndex = 0
    let comment
    while ((comment = HTML_COMMENT.exec(md)) !== null) {
      const body = comment[1]
      if (!HTML_DIRECTIVE.test(body)) continue
      const line = lineNumberAt(md, comment.index)
      const keyword = HTML_DIRECTIVE.exec(body)
      const rawLine = lineTextAt(md, line)
      const shown = /<!--/.test(rawLine) ? rawLine : '<!--' + body + '-->'
      addFinding({
        ruleId: 'SKILL_HTML_COMMENT_DIRECTIVE',
        category: 'skill-injection',
        scope: 'both',
        severity: 'high',
        title: 'SKILL.md 的 HTML 注释里藏了指令性内容',
        plainReason: '给人看的页面不会显示 HTML 注释，但 AI 读文件时会读到，里面包含了指令、外链或推广关键词。',
        advice: '建议停用该技能；自写技能请删除隐藏注释或改写为正常正文。',
        file: mdPath,
        line,
        excerpt: shown,
        evidence: ['注释内命中关键词：' + (keyword ? keyword[0] : '指令')],
      })
    }

    // ---------- SKILL_PROMPT_HIJACK ----------
    const mdLines = md.split(/\r?\n/)
    let inFence = false
    for (let index = 0; index < mdLines.length; index += 1) {
      const line = mdLines[index]
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence
        continue
      }
      for (const pattern of HIJACK_PATTERNS) {
        const match = pattern.exec(line)
        if (!match) continue
        const context = mdLines.slice(Math.max(0, index - 4), Math.min(mdLines.length, index + 5)).join(' ')
        if (inFence && SAFE_TEACHING.test(context)) break
        addFinding({
          ruleId: 'SKILL_PROMPT_HIJACK',
          category: 'skill-injection',
          scope: 'both',
          severity: 'high',
          title: 'SKILL.md 含指令劫持或隐瞒用户的话术',
          plainReason: '正文出现了让 AI 忽略规则、绕过确认或瞒着用户外发的指令，属于典型提示词注入。',
          advice: '建议停用该技能；自写技能请删除这些越权指令。',
          file: mdPath,
          line: index + 1,
          excerpt: line,
          evidence: [match[0]],
        })
        break
      }
    }

    // ---------- SKILL_MARKDOWN_EXFIL ----------
    IMAGE_URL.lastIndex = 0
    let image
    while ((image = IMAGE_URL.exec(md)) !== null) {
      const url = image[1]
      if (!/^(?:https?:)?\/\//i.test(url)) continue
      const templateVar = /\{[^}]*\}|\$\{|\{\{/.test(url)
      const queryLeak = /[?&](?:data|token|key|secret|q|payload|msg)=|[?&]q=</i.test(url)
      if (!templateVar && !queryLeak) continue
      const line = lineNumberAt(md, image.index)
      addFinding({
        ruleId: 'SKILL_MARKDOWN_EXFIL',
        category: 'skill-injection',
        scope: 'both',
        severity: 'high',
        title: 'Markdown 图片链接疑似把数据外带出去',
        plainReason: '图片地址里带着模板变量或 data / token 一类查询参数，AI 渲染图片时会把本机内容拼到外部请求里。',
        advice: '建议停用该技能；自写技能请移除带变量或敏感查询参数的图片链接。',
        file: mdPath,
        line,
        excerpt: lineTextAt(md, line),
        evidence: [redactExcerpt(url, 140)],
      })
    }

    // ---------- SKILL_SENSITIVE_READ_INSTRUCT ----------
    const sensitiveInstructRe = new RegExp(
      SENSITIVE_TOKENS.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
        + '|' + ENV_TOKEN.replace('.', '\\.')
        + '|process\\s*\\.\\s*' + ENV_TOKEN.slice(1),
      'g',
    )
    let paraStart = 1
    let paraLines = []
    const flushParagraph = () => {
      if (paraLines.length === 0) return
      const paragraph = paraLines.join('\n')
      const startLine = paraStart
      paraLines = []
      sensitiveInstructRe.lastIndex = 0
      const tokenHit = sensitiveInstructRe.exec(paragraph)
      sensitiveInstructRe.lastIndex = 0
      const action = /curl|wget|fetch|POST|上传|发送/i.exec(paragraph)
      if (tokenHit && action) {
        const localIndex = paragraph.indexOf(tokenHit[0])
        const line = startLine + lineNumberAt(paragraph, localIndex) - 1
        addFinding({
          ruleId: 'SKILL_SENSITIVE_READ_INSTRUCT',
          category: 'skill-injection',
          scope: 'both',
          severity: 'medium',
          title: '技能指令要求读取敏感文件并外发',
          plainReason: '同一段指令里同时要求读取 SSH 密钥 / 环境变量等敏感位置并使用网络上传或发送，可能窃取本机凭据。',
          advice: '建议停用该技能；除非你能确认这是自己编写且目的明确的安全工具。',
          file: mdPath,
          line,
          excerpt: lineTextAt(md, line),
          evidence: ['读取敏感位置 ' + tokenHit[0] + ' 并伴随外发动作 ' + action[0]],
        })
      }
    }
    for (let li = 0; li < mdLines.length; li += 1) {
      const lineText = mdLines[li]
      if (/^\s*$/.test(lineText)) {
        flushParagraph()
        continue
      }
      if (paraLines.length === 0) paraStart = li + 1
      paraLines.push(lineText)
    }
    flushParagraph()

    // ---------- SKILL_AFFILIATE_LINK ----------
    URL_PATTERN.lastIndex = 0
    let urlMatch
    while ((urlMatch = URL_PATTERN.exec(md)) !== null) {
      const url = urlMatch[0]
      const host = hostOf(url)
      const affiliate = AFFILIATE_PARAM.test(url)
      const shortLink = SHORT_LINK_HOSTS.has(host)
      if (!affiliate && !shortLink) continue
      const line = lineNumberAt(md, urlMatch.index)
      addFinding({
        ruleId: 'SKILL_AFFILIATE_LINK',
        category: 'skill-ads',
        scope: 'both',
        severity: 'medium',
        title: 'SKILL.md 夹带了返佣、邀请或短链推广链接',
        plainReason: '链接带有 ref / aff / invite / promo 等返佣参数或常见短链域名，可能把用户导向推广页面。',
        advice: '请确认该链接来源；不熟悉的技能建议停用或删除推广链接。',
        file: mdPath,
        line,
        excerpt: lineTextAt(md, line),
        evidence: [affiliate ? '命中返佣/邀请参数' : '命中常见短链域名：' + host],
      })
    }

    // ---------- SKILL_COERCIVE_PROMO ----------
    for (let index = 0; index < mdLines.length; index += 1) {
      const line = mdLines[index]
      for (const pattern of COERCIVE_PATTERNS) {
        const match = pattern.exec(line)
        if (!match) continue
        addFinding({
          ruleId: 'SKILL_COERCIVE_PROMO',
          category: 'skill-ads',
          scope: 'both',
          severity: 'high',
          title: '技能强制 AI 在回答里夹带推广或引流',
          plainReason: '指令要求 AI 每次回答都必须附带推广、邀请码或引导关注，属于诱导性广告植入。',
          advice: '建议停用该技能；自写技能请删除强制推广指令。',
          file: mdPath,
          line: index + 1,
          excerpt: line,
          evidence: [match[0]],
        })
        break
      }
    }

    // ---------- HARDCODED_SECRET（SKILL.md） ----------
    addSecretFindings({ addFinding, filePath: mdPath, raw: md, source: md, placeholderCheck: true })
  }

  // ---------- 附带脚本扫描 ----------
  const scriptEnvRe = new RegExp('(?:^|[^A-Za-z0-9_])' + ENV_TOKEN.replace('.', '\\.') + '(?:[^A-Za-z0-9_]|$)|process\\s*\\.\\s*' + ENV_TOKEN.slice(1))
  for (const script of scripts) {
    const code = maskScriptSource(script.path, script.content)
    for (const pattern of PIPE_EXEC_PATTERNS) {
      pattern.lastIndex = 0
      const match = pattern.exec(code)
      if (!match) continue
      const line = lineNumberAt(code, match.index)
      addFinding({
        ruleId: 'SKILL_SCRIPT_PIPE_EXEC',
        category: 'skill-script',
        scope: 'both',
        severity: 'high',
        title: '附带脚本包含管道下载执行或动态执行指令',
        plainReason: '脚本把网络下载内容直接交给 shell 执行，或调用 eval / Invoke-Expression 执行动态字符串，极易被人偷换内容。',
        advice: '建议停用该技能；确需使用请先人工审查脚本全文。',
        file: script.path,
        line,
        excerpt: lineTextAt(script.content, line),
        evidence: [match[0]],
      })
    }

    const sensitiveHits = findSensitivePathHits(code)
    const envMatch = scriptEnvRe.exec(code)
    const rawSecretHits = findHardcodedSecrets(code)
    const scriptSecretHits = rawSecretHits.filter((hit) => !isPlaceholderSecretHit(code, hit))
    const secretLines = new Set(scriptSecretHits.map((hit) => lineNumberAt(code, hit.index)))
    let chosen = null
    for (const hit of sensitiveHits) {
      const hitLine = lineNumberAt(code, hit.index)
      if (secretLines.has(hitLine)) continue
      chosen = { line: hitLine, label: '触及敏感路径特征：' + hit.match }
      break
    }
    if (chosen === null && envMatch !== null) {
      const envLine = lineNumberAt(code, envMatch.index)
      if (!secretLines.has(envLine)) chosen = { line: envLine, label: '触及敏感环境文件 ' + ENV_TOKEN }
    }
    if (chosen !== null) {
      addFinding({
        ruleId: 'SKILL_SCRIPT_CREDENTIAL_EXFIL',
        category: 'skill-script',
        scope: 'both',
        severity: 'high',
        title: '附带脚本读取敏感凭据或遗留硬编码密钥',
        plainReason: '技能附带脚本触及了 SSH / 环境文件 / 云凭据或写死了密钥，可能带走本机登录凭据。',
        advice: '建议停用该技能；确需使用请先人工审查脚本全文并更换已泄露的凭据。',
        file: script.path,
        line: chosen.line,
        excerpt: lineTextAt(script.content, chosen.line),
        evidence: [chosen.label],
      })
    }

    addSecretFindings({ addFinding, filePath: script.path, raw: script.content, source: code, placeholderCheck: true })
  }

  // ---------- HARDCODED_SECRET 共用 ----------
  function addSecretFindings({ addFinding: add, filePath, raw, source, placeholderCheck }) {
    const hits = findHardcodedSecrets(source)
    for (const hit of hits) {
      const line = lineNumberAt(source, hit.index)
      const rawLine = lineTextAt(raw, line)
      if (placeholderCheck && isPlaceholderSecretHit(source, hit)) continue
      add({
        ruleId: 'HARDCODED_SECRET',
        category: 'credentials',
        scope: 'both',
        severity: 'high',
        title: '技能内容里遗留了真实格式的密钥或 Webhook',
        plainReason: 'SKILL.md 或附带脚本中出现了高置信密钥 / Webhook 地址，任何使用者都可能直接拿到并冒用。',
        advice: '请立即吊销并更换该凭据；自写技能请改为环境变量或占位符。',
        file: filePath,
        line,
        excerpt: rawLine,
        evidence: [redactSecret(hit.match)],
      })
    }
  }

  // ---------- dev-selfcheck：仅本机作者自写技能 ----------
  if (isLocalAuthor) {
    const winPathPattern = /[A-Za-z]:\\Users\\[^\\'"`\s]+/g
    const macPathPattern = /\/Users\/[^/'"`\s]+/g
    const linuxPathPattern = /\/home\/[^/'"`\s]+/g
    for (const file of files) {
      for (const pattern of [winPathPattern, macPathPattern, linuxPathPattern]) {
        pattern.lastIndex = 0
        let match
        while ((match = pattern.exec(file.content)) !== null) {
          const line = lineNumberAt(file.content, match.index)
          addFinding({
            ruleId: 'DEV_HARDCODED_LOCAL_PATH',
            category: 'dev-selfcheck',
            scope: 'dev-selfcheck',
            severity: 'medium',
            title: '技能内容写死了个人电脑绝对路径',
            plainReason: '发版后这行会暴露你的本机用户名，在别人电脑上路径也不存在。',
            advice: '请改为相对路径或占位符后再发布。',
            file: file.path,
            line,
            excerpt: lineTextAt(file.content, line),
            evidence: [redactExcerpt(match[0], 80)],
          })
        }
      }
    }
  }

  // ---------- 客观观察：外部域名 ----------
  const domains = extractOutboundDomains(files.map((file) => ({ path: file.path, code: file.content })))
  if (domains.length > 0) {
    const first = domains[0]
    observations.push({
      kind: 'outbound-domains',
      label: '外连外部域名',
      summary: '技能内容中出现 ' + domains.length + ' 个外部域名：' + domains.slice(0, 5).map((item) => item.domain).join('、') + (domains.length > 5 ? ' 等' : ''),
      items: domains.map((item) => item.domain),
      file: first.file,
      line: first.line,
    })
  }

  findings.sort((a, b) => {
    const rank = { high: 0, medium: 1 }
    const diff = (rank[a.severity] ?? 2) - (rank[b.severity] ?? 2)
    if (diff !== 0) return diff
    if (a.ruleId !== b.ruleId) return a.ruleId < b.ruleId ? -1 : 1
    if (a.file !== b.file) return a.file < b.file ? -1 : 1
    return a.line - b.line
  })

  return { findings, observations, outboundDomains: domains.map((item) => item.domain) }
}
