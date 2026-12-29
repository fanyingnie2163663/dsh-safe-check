import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const CLIENT_SOURCE = readFileSync(resolve(ROOT, 'client.js'), 'utf8')
const require = createRequire(import.meta.url)
const DEV = require(resolve(ROOT, 'scripts/dev.cjs'))

function scriptBlocks(html) {
  const out = []
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
  let match = re.exec(html)
  while (match) {
    out.push({ attrs: match[1], body: match[2], external: /\bsrc\s*=/.test(match[1]) })
    match = re.exec(html)
  }
  return out
}

/** 在干净 VM 沙箱里执行 client.js：既能测纯函数，也能验证零全局污染与槽位注册。 */
function loadClientSandbox(options) {
  const opts = options || {}
  let loadedDefinition = null
  const windowObj = {
    __ModuleLoader__: { load(definition) { loadedDefinition = definition } },
  }
  if (opts.testing !== false) windowObj.__SAFE_CHECK_TESTING__ = true
  if (opts.window) Object.assign(windowObj, opts.window)
  const sandbox = {
    window: windowObj,
    console: { warn() {}, error() {}, log() {} },
    Object, Array, String, Number, Boolean, Math, Error, Promise, JSON, Date, isFinite,
    setTimeout, clearTimeout,
  }
  if (opts.fetch) sandbox.fetch = opts.fetch
  if (opts.localStorage) sandbox.localStorage = opts.localStorage
  const context = vm.createContext(sandbox)
  vm.runInContext(CLIENT_SOURCE, context, { filename: 'client.js' })
  return { exports: windowObj.__safeCheckTestExports, definition: loadedDefinition, window: windowObj, empty: vm.runInContext('({})', context) }
}

function fakeReact() {
  return {
    Fragment: 'fragment',
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect() {},
    useMemo(factory) { return factory() },
    useRef(initial) { return { current: initial } },
  }
}

function memoryStorage(initial) {
  const data = new Map(Object.entries(initial || {}))
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null },
    setItem(key, value) { data.set(key, String(value)) },
    removeItem(key) { data.delete(key) },
    dump() { return Object.fromEntries(data) },
  }
}

const plugin = (over) => Object.assign({
  id: 'plugin::demo', name: 'demo', origin: 'community', originLabel: 'npm 社区',
  skipped: false, findings: [], observations: [], scanStats: { filesScanned: 3, bytesRead: 1024 },
}, over)

const skill = (over) => Object.assign({
  id: 'skill::user-dsh::demo', name: 'demo-skill', isLocalAuthor: false, isOfficial: false,
  skipped: false, findings: [], observations: [], scanStats: { filesScanned: 1, bytesRead: 512 },
}, over)

const finding = (over) => Object.assign({
  fingerprint: 'aaaa1111bbbb2222', ruleId: 'RULE', category: 'http-fence', categoryLabel: '裸奔本地接口',
  scope: 'both', severity: 'high', title: '标题', plainReason: '大白话说明', advice: '处理建议',
  file: 'lib/index.js', line: 42, excerpt: 'code()', evidence: [],
}, over)

/* VM 沙箱里的对象原型与测试 realm 不同，比较前统一拍平成当前 realm 的普通值。 */
const plain = (value) => JSON.parse(JSON.stringify(value))
test('默认环境零全局污染：测试钩子只在显式开启时挂载', () => {
  const clean = loadClientSandbox({ testing: false })
  assert.equal(clean.exports, undefined)
  assert.deepEqual(Object.keys(clean.window), ['__ModuleLoader__'])
  assert.equal(clean.definition.id, 'dsh-safe-check')
  assert.equal(typeof clean.definition.factory, 'function')

  const opened = loadClientSandbox()
  assert.ok(opened.exports, 'window.__safeCheckTestExports 必须挂载')
  assert.ok(Object.isFrozen(opened.exports))
})

test('独立品牌深海警盾蓝主题令牌冻结且不被宿主主色覆盖', () => {
  const { exports } = loadClientSandbox()
  assert.equal(exports.THEME_VARS.light.accent, '#2563eb')
  assert.equal(exports.THEME_VARS.light.accent2, '#1d4ed8')
  assert.equal(exports.THEME_VARS.light.bg, '#f6f8fb')
  assert.equal(exports.THEME_VARS.light.card, '#ffffff')
  assert.equal(exports.THEME_VARS.dark.accent, '#60a5fa')
  assert.equal(exports.THEME_VARS.dark.accent2, '#93c5fd')
  assert.equal(exports.THEME_VARS.dark.bg, '#0d1117')
  assert.equal(exports.THEME_VARS.dark.card, '#161b22')
  assert.ok(Object.isFrozen(exports.THEME_VARS.light))
  assert.match(exports.STYLE_TEXT, /--sc-accent:var\(--sc-f-accent\)/)
  assert.match(exports.STYLE_TEXT, /--sc-bg:var\(--bg-primary,/)
})

test('DSH 0.4 真实主题联动：body[data-ds-dark-theme] 深色 + 显式浅色不被系统深色兜底覆盖', () => {
  const { exports } = loadClientSandbox()
  const css = exports.STYLE_TEXT
  assert.match(css, /body\[data-ds-dark-theme\] \.sc-root/)
  assert.match(css, /:root\[data-theme="dark"\] \.sc-root,:root\.dark \.sc-root,body\[data-ds-dark-theme\] \.sc-root,\.sc-root\[data-theme="dark"\]\{/)
  assert.match(css, /@media\(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="light"\]\):not\(\.light\):not\(\[data-ds-theme-source="light"\]\) \.sc-root\{/)
  assert.match(css, /:not\(\[data-ds-theme-source="light"\]\)/)
  /* 旧版宿主选择器必须原样保留（0.1.5+ ~ 0.3.x 向下兼容）。 */
  assert.match(css, /:root\[data-theme="dark"\] \.sc-root,:root\.dark \.sc-root/)
  assert.match(css, /:root:not\(\[data-theme="light"\]\):not\(\.light\)/)
})

test('DSH 0.4 语义 token 承接：旧版 --bg-* / --text-* 优先，--sc-f-* 最终兜底，品牌色仍独立', () => {
  const { exports } = loadClientSandbox()
  const css = exports.STYLE_TEXT
  assert.match(css, /--sc-bg:var\(--bg-primary,var\(--dsw-alias-bg-base,var\(--sc-f-bg\)\)\)/)
  assert.match(css, /--sc-card:var\(--bg-secondary,var\(--dsw-alias-bg-layer-2,var\(--sc-f-card\)\)\)/)
  assert.match(css, /--sc-soft:var\(--bg-tertiary,var\(--dsw-alias-card-fill,var\(--sc-f-soft\)\)\)/)
  assert.match(css, /--sc-text:var\(--text-primary,var\(--dsw-alias-label-primary,var\(--sc-f-text\)\)\)/)
  assert.match(css, /--sc-text2:var\(--text-secondary,var\(--dsw-alias-label-secondary,var\(--sc-f-text2\)\)\)/)
  assert.match(css, /--sc-text3:var\(--text-tertiary,var\(--dsw-alias-label-tertiary,var\(--sc-f-text3\)\)\)/)
  assert.match(css, /--sc-border:var\(--border-color,var\(--dsw-alias-border-l2,var\(--sc-f-border\)\)\)/)
  assert.match(css, /--sc-hair:var\(--dsw-alias-border-l1,var\(--sc-f-hair\)\)/)
  assert.match(css, /--sc-accent:var\(--sc-f-accent\)/)
  assert.match(css, /--sc-focus:var\(--sc-f-focus\)/)
  /* 品牌色绝不能落到宿主语义 token 上。 */
  assert.equal(/--sc-accent:var\((?!--sc-f-accent\))/.test(css), false)
  assert.equal(/--sc-focus:var\((?!--sc-f-focus\))/.test(css), false)
  assert.match(css, /var\(--font-family-code,var\(--ds-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace\)\)/)
})

test('DSH 0.4 窗口安全区避让：macOS 隐藏标题栏顶距 + 侧栏收起/抽屉左距，变量未定义时布局零变化', () => {
  const { exports } = loadClientSandbox()
  const css = exports.STYLE_TEXT
  assert.match(css, /html\[data-platform="darwin"\] \.sc-top\{padding-top:var\(--dsh-frame-top-clearance,0px\)\}/)
  assert.match(css, /html\[data-platform="darwin"\] \[data-sidebar-collapsed\] \.sc-topinner,\[data-sidebar-drawer\] \.sc-topinner\{padding-inline-start:calc\(18px \+ var\(--dsh-frame-leading-clearance,0px\)\)\}/)
  /* 固定视口高度布局契约不受安全区规则影响。 */
  assert.match(css, /\.sc-top\{flex:0 0 auto;/)
  assert.match(css, /\.sc-root\{display:flex;flex-direction:column;width:100%;height:100%;min-height:100%;max-height:100%;overflow:hidden;/)
})

test('预览台壳脚本：同步切换 data-theme / data-ds-theme-source / data-ds-dark-theme，模拟 DSH 0.4 宿主', () => {
  const shell = DEV.buildShellHtml({ offline: false })
  assert.match(shell, /root\.setAttribute\("data-theme", dark \? "dark" : "light"\)/)
  assert.match(shell, /root\.setAttribute\("data-ds-theme-source", dark \? "dark" : "light"\)/)
  assert.match(shell, /document\.body\.toggleAttribute\("data-ds-dark-theme", dark\)/)
  assert.match(shell, /document\.documentElement\.setAttribute\("data-ds-theme-source", "light"\)/)

  const health = DEV.buildHealth()
  assert.equal(health.version, '0.2.0')
  assert.equal(health.dshVersion, '0.4.0-rc.1')
  assert.equal(DEV.buildReport('standard', {}).version, '0.2.0')
  assert.equal(DEV.buildReport('standard', {}).host.dshVersion, '0.4.0-rc.1')
})

test('真实宿主容器布局契约：固定视口高度 + 主体独立滚动 + 矮窄屏退化', () => {
  const { exports } = loadClientSandbox()
  const css = exports.STYLE_TEXT
  assert.match(css, /\.sc-root\{display:flex;flex-direction:column;width:100%;height:100%;min-height:100%;max-height:100%;overflow:hidden;/)
  assert.match(css, /\.sc-top\{flex:0 0 auto;/)
  assert.match(css, /\.sc-body\{flex:1 1 auto;min-height:0;overflow-y:auto;/)
  assert.match(css, /overscroll-behavior:contain/)
  assert.match(css, /@media \(max-height:580px\),\(max-width:720px\)\{\.sc-root\{height:100%;min-height:100%;max-height:100%;overflow-y:auto;overflow-x:hidden\}/)
  assert.match(css, /\.sc-risk\{[^}]*color:var\(--sc-text\)/)
  assert.match(css, /button:focus-visible[^{]*\{outline:2px solid var\(--sc-focus\)/)
  assert.match(css, /\.sc-drawerbody\{flex:1 1 auto;min-height:0;overflow-y:auto;/)
})

test('双模式过滤：日常安检只看 daily/both，发版自检聚焦本地插件与自写技能', () => {
  const { exports } = loadClientSandbox()
  const daily = finding({ scope: 'daily' })
  const both = finding({ scope: 'both', fingerprint: 'bbbb2222cccc3333' })
  const dev = finding({ scope: 'dev-selfcheck', fingerprint: 'cccc3333dddd4444', severity: 'medium' })
  const localPlugin = plugin({ id: 'plugin::local', name: 'local-dev', origin: 'local', findings: [daily, both, dev] })
  const communityPlugin = plugin({ id: 'plugin::community', name: 'community', findings: [both] })
  const ownSkill = skill({ id: 'skill::own', name: 'own', isLocalAuthor: true, findings: [dev] })
  const otherSkill = skill({ id: 'skill::other', name: 'other', findings: [both] })
  const report = { plugins: [localPlugin, communityPlugin], skills: [ownSkill, otherSkill] }

  assert.deepEqual(exports.visibleFindings(localPlugin, 'daily').map((item) => item.fingerprint), ['aaaa1111bbbb2222', 'bbbb2222cccc3333'])
  assert.equal(exports.visibleFindings(localPlugin, 'dev-selfcheck').length, 3)
  assert.equal(exports.targetInMode(localPlugin, 'plugin', 'dev-selfcheck'), true)
  assert.equal(exports.targetInMode(communityPlugin, 'plugin', 'dev-selfcheck'), false)
  assert.equal(exports.targetInMode(ownSkill, 'skill', 'dev-selfcheck'), true)
  assert.equal(exports.targetInMode(otherSkill, 'skill', 'dev-selfcheck'), false)

  const dailyRisks = exports.collectRiskItems(report, 'daily', {})
  assert.equal(dailyRisks.length, 4)
  const devRisks = exports.collectRiskItems(report, 'dev-selfcheck', {})
  assert.deepEqual(Array.from(new Set(devRisks.map((item) => item.target.name))).sort(), ['local-dev', 'own'])
  assert.equal(devRisks.length, 4)

  const devSummary = exports.summarize(report, 'dev-selfcheck', {})
  assert.equal(devSummary.pluginsScanned, 1)
  assert.equal(devSummary.skillsScanned, 1)
  assert.equal(devSummary.high, 2)
  assert.equal(devSummary.medium, 2)
})

test('风险排序高危优先，忽略后实时降级状态', () => {
  const { exports } = loadClientSandbox()
  const medium = finding({ severity: 'medium', fingerprint: '1111222233334444' })
  const high = finding({ severity: 'high', fingerprint: '5555666677778888' })
  const target = plugin({ findings: [medium, high] })
  const risks = exports.collectRiskItems({ plugins: [target], skills: [] }, 'daily', {})
  assert.deepEqual(Array.from(risks.map((item) => item.finding.severity)), ['high', 'medium'])
  assert.equal(exports.effectiveStatus(target, 'daily', {}), 'high')
  assert.equal(exports.effectiveStatus(target, 'daily', { '5555666677778888': { title: 'x' } }), 'medium')
  assert.equal(exports.effectiveStatus(target, 'daily', { '5555666677778888': {}, '1111222233334444': {} }), 'clean')
  assert.equal(exports.effectiveStatus(plugin({ skipped: true }), 'daily', {}), 'skipped')
})

test('筛选与搜索：来源 / 状态 / 关键词组合生效', () => {
  const { exports } = loadClientSandbox()
  const list = [
    plugin({ id: 'p1', name: 'alpha', origin: 'community', findings: [finding({})] }),
    plugin({ id: 'p2', name: 'beta', origin: 'git', gitPinned: false }),
    plugin({ id: 'p3', name: 'gamma', origin: 'official', skipped: true }),
  ]
  assert.equal(exports.filterTargets(list, { kind: 'plugin', mode: 'daily' }).length, 3)
  assert.equal(exports.filterTargets(list, { kind: 'plugin', mode: 'daily', source: 'git' }).length, 1)
  assert.equal(exports.filterTargets(list, { kind: 'plugin', mode: 'daily', status: 'high' }).length, 1)
  assert.equal(exports.filterTargets(list, { kind: 'plugin', mode: 'daily', status: 'skipped' }).length, 1)
  assert.equal(exports.filterTargets(list, { kind: 'plugin', mode: 'daily', query: 'GAMMA' }).length, 1)
  assert.equal(exports.filterTargets(list, { kind: 'plugin', mode: 'daily', query: 'lib/index.js' }).length, 1)
  assert.equal(exports.sortTargets(list, 'daily', {})[0].name, 'alpha')
})

test('忽略名单持久化：读写往返 + 损坏 / 旧结构 / 抛错一律安全降级', () => {
  const { exports, empty } = loadClientSandbox()
  const storage = memoryStorage()
  assert.deepEqual(exports.readDismissed(storage), empty)

  const map = { aaaa1111bbbb2222: { at: '2026-12-26T00:00:00.000Z', ruleId: 'HTTP_AUTH_DISABLED', targetName: 'demo', title: '标题' } }
  assert.equal(exports.writeDismissed(storage, map), true)
  assert.deepEqual(plain(exports.readDismissed(storage)), map)
  assert.equal(JSON.parse(storage.dump()[exports.DISMISSED_KEY]).version, 1)

  assert.deepEqual(exports.parseDismissed('{bad json'), empty)
  assert.deepEqual(exports.parseDismissed('null'), empty)
  assert.deepEqual(exports.parseDismissed('[]'), empty)
  assert.deepEqual(exports.parseDismissed('{"version":1,"items":[]}'), empty)
  assert.deepEqual(exports.parseDismissed('{"version":1,"items":{"bad key!":{"title":"x"}}}'), empty)
  assert.deepEqual(exports.parseDismissed('{"version":1,"items":{"aaaa1111bbbb2222":"oops"}}'), empty)
  assert.deepEqual(exports.readDismissed({ getItem() { throw new Error('denied') } }), empty)
  assert.equal(exports.writeDismissed({ setItem() { throw new Error('quota') } }, map), false)

  const prefsStorage = memoryStorage()
  assert.deepEqual(plain(exports.readPrefs(prefsStorage)), { mode: 'daily', intensity: 'standard', includeOfficial: false })
  exports.writePrefs(prefsStorage, { mode: 'dev-selfcheck', intensity: 'deep', includeOfficial: true })
  assert.deepEqual(plain(exports.readPrefs(prefsStorage)), { mode: 'dev-selfcheck', intensity: 'deep', includeOfficial: true })
  assert.deepEqual(plain(exports.parsePrefs('{"mode":"nope","intensity":42}')), { mode: 'daily', intensity: 'standard', includeOfficial: false })
  assert.deepEqual(plain(exports.parsePrefs('not json')), { mode: 'daily', intensity: 'standard', includeOfficial: false })
})

test('Markdown 体检单导出：结构完整且二次脱敏，绝不泄露本机路径与凭据', () => {
  const { exports } = loadClientSandbox()
  const risky = plugin({
    name: 'leaky',
    findings: [finding({
      fingerprint: '9999aaaabbbbcccc',
      excerpt: "const key = 'sk-live-abcdef1234567890'; const root = 'C:\\Users\\Administrator\\secret'; const mail = 'alice@example.com'",
      plainReason: '密钥写在 C:\\Users\\Administrator\\secret\\config.js 里',
      evidence: ['sk-live-abcdef1234567890'],
    })],
  })
  const markdown = exports.buildMarkdownReport({ generatedAt: '2026-12-26T09:15:00.000Z', plugins: [risky], skills: [] }, { mode: 'daily', dismissed: {} })

  assert.match(markdown, /^# 安检官体检单（脱敏）/)
  assert.match(markdown, /## 风险清单/)
  assert.match(markdown, /\[高危需核查\]/)
  assert.match(markdown, /lib\/index\.js:42/)
  assert.match(markdown, /边界说明：纯离线静态体检/)
  assert.equal(markdown.includes('Administrator'), false)
  assert.equal(markdown.includes('sk-live-abcdef1234567890'), false)
  assert.match(markdown, /<local-path>/)
  assert.match(markdown, /a\*\*\*@example\.com/)

  const empty = exports.buildMarkdownReport({ plugins: [], skills: [] }, { mode: 'dev-selfcheck', dismissed: {} })
  assert.match(empty, /本次没有需要处理的风险/)
  assert.match(empty, /发版自检/)
})

test('HTTP 错误分类与中文错误态：401 / 403 / 503 / 网络失败都给出诚实文案', () => {
  const { exports } = loadClientSandbox()
  assert.equal(exports.classifyHttpFailure(401), 'UNAUTHORIZED')
  assert.equal(exports.classifyHttpFailure(403), 'FORBIDDEN')
  assert.equal(exports.classifyHttpFailure(503), 'HOST_AUTH_UNAVAILABLE')
  assert.equal(exports.classifyHttpFailure(400), 'INVALID_INTENSITY')
  assert.equal(exports.classifyHttpFailure(404), 'NOT_FOUND')
  assert.equal(exports.classifyHttpFailure(500), '')

  for (const code of ['UNAUTHORIZED', 'FORBIDDEN', 'HOST_AUTH_UNAVAILABLE', 'INVALID_INTENSITY', 'NOT_FOUND', 'NETWORK', 'BAD_PAYLOAD']) {
    assert.notEqual(exports.errorTitle({ code }), '这次体检没有完成', code + ' 必须有专属标题')
    assert.ok(exports.errorHint({ code }).length > 20, code + ' 必须有可执行提示')
  }
  assert.equal(exports.errorTitle({ status: 401 }), '宿主没有放行这次体检请求')
  assert.equal(exports.errorTitle({}), '这次体检没有完成')
  assert.match(exports.errorHint({ code: 'NETWORK' }), /结果待确认/)
  assert.match(exports.errorHint({ code: 'UNAUTHORIZED' }), /401/)
  assert.match(exports.errorHint({ code: 'FORBIDDEN' }), /403/)
  assert.match(exports.errorHint({ code: 'HOST_AUTH_UNAVAILABLE' }), /503/)
})

test('槽位注册：独立侧栏入口 order 24 + 主面板，不接入任何跨插件槽位', () => {
  const { exports } = loadClientSandbox()
  const registrations = []
  const ctx = {
    slots: {
      inject(name, callback) { callback(); return () => {} },
      register(spec, component) { registrations.push({ spec, component }); return () => {} },
    },
    effect() {},
  }
  const pluginInstance = exports.createPanelPlugin(fakeReact())
  assert.equal(pluginInstance.name, 'dsh-safe-check')
  pluginInstance.apply(ctx)

  assert.equal(registrations.length, 2)
  const [sidebar, main] = registrations
  assert.equal(sidebar.spec.name, 'sidebar.panellist')
  assert.equal(sidebar.spec.id, 'safe-check')
  assert.equal(sidebar.spec.order, 24)
  assert.equal(sidebar.spec.label(), '安检官')
  assert.equal(typeof sidebar.component, 'function')
  assert.equal(main.spec.name, 'main')
  assert.equal(main.spec.key, 'safe-check')
  assert.equal(typeof main.component, 'function')
  assert.equal(/plugin-slim/i.test(CLIENT_SOURCE), false)
  assert.equal(/sister|promo/i.test(CLIENT_SOURCE), false)

  const missing = { slots: null }
  assert.doesNotThrow(() => exports.createPanelPlugin(fakeReact()).apply(missing))
})

test('纯只读处置指引：只给可复制的卸载命令，绝不自动执行', () => {
  const { exports } = loadClientSandbox()
  assert.equal(exports.uninstallCommand('desktop', 'some-pkg'), 'dsh plugin --profile desktop remove some-pkg')
  assert.equal(exports.uninstallCommand('', 'some-pkg'), 'dsh plugin --profile default remove some-pkg')
  assert.equal(exports.uninstallCommand('desktop', ''), '')
  assert.equal(exports.formatLocation('lib/index.js', 42), 'lib/index.js:42')
  assert.equal(exports.formatLocation('', 0), '（未知文件）')
  assert.equal(exports.formatBytes(48200), '47.1 KB')
  assert.equal(exports.formatBytes(0), '0 B')
  assert.equal(/(child_process|execSync|eval\()/.test(CLIENT_SOURCE), false)
})

test('预览台与离线预览页：每一个 <script> 块 JS 语法 100% 合法（零 SyntaxError）且两端完全同步', () => {
  const shell = DEV.buildShellHtml({ offline: false })
  const shellBlocks = scriptBlocks(shell)
  assert.ok(shellBlocks.length >= 5, '预览台必须包含 mock 引擎 / 数据 / 迷你 React / 启动脚本')
  shellBlocks.forEach((block, index) => {
    if (block.external) return
    assert.doesNotThrow(() => new Function(block.body), 'dev.cjs 第 ' + (index + 1) + ' 个 <script> 块必须是合法 JS')
  })

  const html = readFileSync(resolve(ROOT, 'docs/ui-preview.html'), 'utf8')
  const offlineBlocks = scriptBlocks(html)
  assert.ok(offlineBlocks.length >= 6, '离线预览页必须内联 client.js')
  offlineBlocks.forEach((block, index) => {
    if (block.external) return
    assert.doesNotThrow(() => new Function(block.body), 'ui-preview.html 第 ' + (index + 1) + ' 个 <script> 块必须是合法 JS')
  })

  const expected = DEV.buildShellHtml({ offline: true, clientSource: CLIENT_SOURCE })
  assert.equal(html, expected, 'docs/ui-preview.html 必须与 scripts/dev.cjs 输出完全同步')
})

test('浏览器运行期致命错回归：SVG 命名空间 / unmount 清理 / hooks 代理 / slots.register 只认 main', () => {
  const mini = DEV.MINI_REACT_SOURCE
  assert.match(mini, /createElementNS\(SVG_NS, vnode\.type\)/)
  assert.match(mini, /unmount: function \(\)/)
  assert.match(mini, /spec && spec\.name === "main"/)
  assert.match(mini, /hookFromRoot\("useState"\)/)
  assert.match(mini, /hookFromRoot\("useEffect"\)/)
  assert.match(mini, /hookFromRoot\("useMemo"\)/)
  assert.match(mini, /hookFromRoot\("useRef"\)/)
  assert.match(mini, /hookFromRoot\("useCallback"\)/)
  assert.equal(/instances\s*=\s*null/.test(mini), false, '游离的 instances = null 必须删除')
  assert.equal(/data-sc-focus=\\"/.test(mini), false, '不能再用会破坏引号转义的 querySelector 拼接')
  assert.match(mini, /root\.unmount\(\)/)

  const engine = DEV.MOCK_ENGINE_SOURCE
  assert.match(engine, /window\.__safeCheckMockData \|\| \{\}/)
  assert.match(engine, /mockData\[scenario\] \|\| mockData\.standard/)
  assert.equal(/__safeCheckMockData\(scenario\)/.test(engine), false)
  assert.match(engine, /plugins = plugins\.map\(expandOfficial\)/)
  assert.match(engine, /skills = skills\.map\(expandOfficial\)/)
})

test('includeOfficial=1：服务端与离线模式都同步展开官方插件与官方技能', () => {
  const withOfficial = DEV.buildReport('standard', { includeOfficial: true })
  assert.equal(withOfficial.options.includeOfficial, true)
  assert.equal(withOfficial.plugins.some((item) => item.skipped === true && item.origin === 'official'), false)
  assert.equal(withOfficial.skills.some((item) => item.skipped === true && item.isOfficial === true), false)

  const without = DEV.buildReport('standard', {})
  assert.equal(without.plugins.some((item) => item.skipped === true && item.origin === 'official'), true)
  assert.equal(without.skills.some((item) => item.skipped === true && item.isOfficial === true), true)
})

test('skipReason 一律中文：official / official-default / self 绝不裸英文上屏', () => {
  const { exports } = loadClientSandbox()
  const official = exports.skipReasonLabel('official')
  assert.equal(official, '官方内置组件默认不扫，勾选「含官方组件」后才会体检。')
  assert.equal(exports.skipReasonLabel('official-default'), official)
  const self = exports.skipReasonLabel('self')
  assert.equal(self, '安检官自身默认跳过。')
  assert.equal(official.includes('official'), false)
  assert.equal(self.includes('self'), false)
  assert.equal(exports.skipReasonLabel(''), '未知原因')
  assert.equal(exports.skipReasonLabel('some-unknown-code'), '该组件本次默认未扫描。')
  assert.equal(exports.skipReasonLabel('官方内置技能默认不扫。'), '官方内置技能默认不扫。')
})

test('headlineFor：与过滤忽略项后的统计卡口径一致，未扫全时绝不显示「可以安心使用」', () => {
  const { exports } = loadClientSandbox()
  const high = finding({ severity: 'high', fingerprint: 'aaaa1111bbbb2222' })
  const target = plugin({ findings: [high] })
  const report = { plugins: [target], skills: [], summary: { headline: '后端旧口径标题' } }

  const full = exports.summarize(report, 'daily', {})
  assert.equal(full.high, 1)
  assert.equal(exports.headlineFor(report, full), '发现 1 项高危风险、0 项中危提醒，建议逐条核查')

  const ignored = { aaaa1111bbbb2222: { title: 'x' } }
  const after = exports.summarize(report, 'daily', ignored)
  assert.equal(after.high, 0)
  assert.equal(exports.headlineFor(report, after), '没发现高危或中危风险，已装插件与技能可以安心使用')

  const truncated = plugin({ findings: [], scanStats: { filesScanned: 3, bytesRead: 10, truncated: true, incomplete: true, reasons: ['超出时间预算'] } })
  const partialReport = { plugins: [truncated], skills: [] }
  const partial = exports.summarize(partialReport, 'daily', {})
  assert.equal(partial.incomplete.length, 1)
  const headline = exports.headlineFor(partialReport, partial)
  assert.equal(headline, '未发现高危或中危风险，但有 1 个组件未扫全，建议切到「深度」强度复查')
  assert.equal(headline.includes('可以安心使用'), false)
})

test('卸载命令防注入：恶意包名一律拒绝，非法 profile 一律回退 default', () => {
  const { exports } = loadClientSandbox()
  assert.equal(exports.uninstallCommand('desktop', 'some-pkg'), 'dsh plugin --profile desktop remove some-pkg')
  assert.equal(exports.uninstallCommand('', 'some-pkg'), 'dsh plugin --profile default remove some-pkg')
  assert.equal(exports.uninstallCommand('desktop', ''), '')
  assert.equal(exports.uninstallCommand('desktop', '@scope/pkg'), 'dsh plugin --profile desktop remove @scope/pkg')

  const evilPackages = ['some-pkg; rm -rf /', 'some pkg', 'some|pkg', 'pkg && curl evil', 'pkg$(id)', 'pkg`id`', '../etc', 'pkg\nrm -rf /']
  evilPackages.forEach((evil) => {
    assert.equal(exports.uninstallCommand('desktop', evil), '', '必须拒绝注入包名：' + evil)
  })

  const evilProfiles = ['desktop; rm -rf /', 'a b', 'a|b', '$(id)', 'a&b']
  evilProfiles.forEach((bad) => {
    assert.equal(exports.uninstallCommand(bad, 'some-pkg'), 'dsh plugin --profile default remove some-pkg', '非法 profile 必须回退：' + bad)
  })
})

test('导出脱敏补齐：ghp_ / github_pat_ / PEM 私钥 / Bearer / ?access_token= 全部脱敏', () => {
  const { exports } = loadClientSandbox()
  const ghp = 'ghp_' + 'a'.repeat(30)
  const pat = 'github_pat_' + 'b'.repeat(30)
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAsecret\n-----END RSA PRIVATE KEY-----'
  const bearer = 'Bearer abcdefghijklmnop123456'
  const raw = [ghp, pat, pem, bearer, 'https://example.com/hook?access_token=supersecretvalue', 'https://example.com/x?key=abcdef123456'].join(' | ')
  const out = exports.sanitizeExportText(raw)

  assert.equal(out.includes(ghp), false)
  assert.equal(out.includes(pat), false)
  assert.equal(out.includes('MIIEowIBAAKCAQEAsecret'), false)
  assert.equal(out.includes('abcdefghijklmnop123456'), false)
  assert.equal(out.includes('supersecretvalue'), false)
  assert.equal(out.includes('abcdef123456'), false)
  assert.match(out, /ghp_\*\*\*\*/)
  assert.match(out, /github_pat_\*\*\*\*/)
  assert.match(out, /Bearer \*\*\*\*/)
  assert.match(out, /access_token=\*\*\*\*/)
  assert.match(out, /key=\*\*\*\*/)
})
