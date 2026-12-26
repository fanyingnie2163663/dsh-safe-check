# 任务单 1 · Track C 独立后端安全与代码审计报告（MiniMax）

- 审计对象：`f:\工作区\dsh-safe-check` 后端 `lib/*.js`、`package.json`、`cordis.patch.yml`、`test/packaging.test.js`
- 唯一规格书：`docs/任务单1-MVP规格与接口契约.md`
- 审计方式：**纯静态只读审计**。本次未修改任何业务源码或测试文件；未执行 `node --test` / `npm pack`（避免在审计中产生副作用）。
- 行号口径：1-based，取自本次 `read` 读取（`lib/http.js` 以 offset 95、`lib/host.js` 以 offset 105/400、`lib/walker.js` 以 offset 95、`lib/rules-plugin.js` 以 offset 90 为锚点逐行推算；`lib/index.js`、`lib/redact.js`、`lib/routes.js`、`lib/report.js` 为整文件读取）。标注 `≈` 者为区间推算，误差 ±2 行。
- 审计覆盖缺口（诚实声明，见文末「未覆盖 / 待复核」）：`lib/rules-plugin.js:76-89` 常量区、`lib/rules-plugin.js:500-885`（install-supply / dev-selfcheck / UNDECLARED_* 判定细节）未逐字复核。

---

## 零、总体结论

| 维度 | 结论 |
| --- | --- |
| 只读红线（零写盘/零执行/零联网/零会话） | **通过**。`lib/` 全量未出现任何写盘、执行、联网、会话读取 API（见 §四） |
| 0 Agent 工具 | **通过**。无 `dsh-tools`/`schemastery`/`zod`/`typert` 导入，无 `tools.register`/`ctx.tools` |
| HTTP 权限围栏 | **有 P0 缺陷**：准入判定 fail-open（`isAdmittedPeer` 接受任意对象、`admit` 返回的 peer 未校验）；401/503 被折叠为 403 |
| 脱敏与零路径泄露 | **有 P0 缺陷**：Windows 正斜杠绝对路径、UNC 路径、`file://` 非保留根路径完全未脱敏 |
| 规则引擎准确度 | **有 P1 缺陷**：技能脚本无注释遮罩（高危误报）、webhook 正则潜在 ReDoS、`maskJsComments` 不识别正则字面量、能力判定高噪 |
| API 契约一致性 | **基本一致**（字段级逐项核对见 §三），偏差集中在错误码语义与 `Allow` 头 |

---

## 一、P0（阻断级：违反规格红线或安全围栏可被绕过）

### P0-1 `lib/redact.js` 漏脱敏 Windows 正斜杠路径 / UNC 路径 / `file://` URI —— 直接违反规格「零路径泄露铁律」

- **位置**：`lib/redact.js:27-32`（路径正则定义）、`lib/redact.js:62-73`（`redactPaths` 应用）
- **事实依据**：
  - `WIN_USER_PATH = /([A-Za-z]:\\Users\\)[^\\/'"`\s]+/gi`（第 27 行）与 `WIN_ABS_PATH = /[A-Za-z]:\\(?!Users\\<user>)[^\s'"`)]+/g`（第 30 行）**都强制要求反斜杠** `\\`，因此 `F:/工作区/...` 这类正斜杠 Windows 绝对路径两条都不命中。
  - `POSIX_ABS_PATH`（第 31 行）虽未锚定行首，能"侥幸"命中 `C:/Users/alice/x` 中的 `/Users/alice/x`（输出 `C:<local-path>`），但其白名单仅 `Users|home|root|var|tmp|etc|opt|usr|mnt|Volumes|private|workspace`，**`F:/`、`D:/`、`E:/` 等盘符根、以及 `/app`、`/srv`、`/data` 一律不脱敏**。
  - 代码中**完全没有** UNC（`\\\\server\\share`）与 `file://` 的处理分支。
- **复现路径**（纯函数，可直接验证）：
  ```js
  import { redactText } from './lib/redact.js'
  redactText('F:/工作区/dsh-safe-check/lib/index.js')   // 原样返回，未脱敏
  redactText('D:/data/keys/id_rsa')                     // 原样返回
  redactText('\\\\fileserver\\share\\secret')       // 原样返回（UNC）
  redactText('file:///F:/work/proj/.env')                // 原样返回
  redactText('C:/Users/Administrator/x')                 // 'C:<local-path>'（侥幸命中）
  ```
- **到达 API 的路径**：`lib/report.js` 末尾 `deepSanitize` → `clean()` → `sanitizeDiagnosticText` → `redactText`；被扫描插件/技能的 `package.json`、`SKILL.md`、脚本内容中出现的正斜杠 Windows 路径会原样进入 `excerpt` / `evidence` / `description` / `warnings` / `error.detail`。规格书第 3 条明确点名 `F:\工作区\...` 不得泄露。
- **修复建议**：在 `redactPaths` 中新增三条规则并置于 `WIN_ABS_PATH` 之前：① `/[A-Za-z]:[\\/](?!Users[\\/]<user>)[^\s'"`)]+/g` → `<local-path>`；② `/[A-Za-z]:[\\/]Users[\\/][^\\/'"`\s]+/gi` → `$盘符:\Users\<user>`（保持规格示例形态）；③ `/\\\\[^\\\s'"`]+\\[^\s'"`)]*/g`（UNC）与 `/file:\/\/\/?[^\s'"`)]+/gi` → `<local-path>`。同时把 `POSIX_ABS_PATH` 的根白名单改为"默认全部脱敏 + 明确放行 `<user>` 占位"，避免继续依赖枚举。

### P0-2 `lib/http.js` 的 `isAdmittedPeer` 对任意对象返回 `true` —— 准入判定 fail-open

- **位置**：`lib/http.js:79-88`
- **事实依据**：函数只做"否决式"检查——`signal` 存在时要求其为对象且 `aborted !== true`；`principal` 存在时要求其为对象；**两者都缺失时直接 `return true`**。因此 `{}`、`new Date()`、任意 `IncomingMessage`/`Socket` 实例都会被判定为"已准入 Peer"。而 `accessFence`（第 119-124 行）一旦 `source === 'host'`，`createHttpHandler` 第 190 行的**回环 Host 头（防 DNS Rebinding）检查被整段跳过**。
- **复现路径**：
  ```js
  import { isAdmittedPeer, accessFence } from './lib/http.js'
  isAdmittedPeer({})                       // true  ← 无任何准入证据
  accessFence({}, { socket: { remoteAddress: '203.0.113.9' } }, {})  // { source: 'host' } ← 非回环来源被放行
  ```
- **风险条件**：只要宿主某版本把第 3 个参数传成"非 Peer 的上下文对象"（或 handler 签名与 `(request, response, peer)` 不一致而传入其他对象），局域网来源请求即可绕过回环 + Host 双重围栏。仓库内**没有**任何 DSH 0.3 真机签名证据可排除该可能（见待复核清单）。
- **修复建议**：改为"肯定式"校验——要求 `peer` 至少具备一个可信准入标记（例如 `peer.principal` 为非空对象，或 `peer.admitted === true` / `peer.authenticated === true`），缺标记一律 `return false`（降级到 `unconfirmed` → 回环 + Host 头校验）；并在 `accessFence` 中记录 `source: 'peer'` 以便与 `connection` 通道区分。

### P0-3 `lib/http.js` 未校验 `connection.admit()` 返回的 `peer` —— 与规格明文要求不符

- **位置**：`lib/http.js:99-105`
- **事实依据**：规格书第 4 条要求"兼容旧宿主回退 `connection.requestRejection` → `connection.admit`"且审计要点明确要求"**`admit` 返回的 `peer` 校验**"。实现为：
  ```js
  if (admission.peer !== undefined && admission.peer !== null) return { status: 'admitted' }
  ```
  即**只要 `peer` 字段非空即判定准入**，既未调用 `isAdmittedPeer`，也未检查 `signal.aborted`。相比之下第 3 参数 Peer 通道至少还走了 `isAdmittedPeer`。
- **复现路径**：`connection = { admit: () => ({ peer: { signal: { aborted: true } } }) }` → `hostAdmission` 返回 `{ status: 'admitted' }` → 请求被放行（已中止/已吊销的会话仍可读取报告）。
- **修复建议**：`if (admission.peer != null) return isAdmittedPeer(admission.peer) ? { status: 'admitted' } : { status: 'unconfirmed' }`；同时把 `admission.admitted === true` 等显式布尔标记纳入肯定式判定。

---

## 二、P1（高危：可导致真实误报/漏报、鉴权语义失真或稳定性问题）

### P1-1 `requestRejection` 的拒绝被统一折叠为 403，丢失 401/503 语义；`null` 被误判为拒绝

- **位置**：`lib/http.js:95-98`（配合第 174-182 行的错误分支）
- **事实依据**：`if (connection.requestRejection(request) === undefined) return { status: 'admitted' }`，**其余任何返回值（含 `null`、`false`、`{ status: 401 }`、`{ status: 503 }`）一律 `rejection: 403`**。而 `createHttpHandler` 第 174-181 行专门为 401/503 准备了 `UNAUTHORIZED` / `HOST_AUTH_UNAVAILABLE` 文案——这两条分支在 `requestRejection` 通道下**永远不可达**（只有 `admit` 通道的 `admission.rejection` 是数字透传）。
- **复现路径**：`connection = { requestRejection: () => ({ status: 401 }) }` → 客户端收到 `403 FORBIDDEN`，前端无法进入"刷新 DSH 页面重新登录"流程；`requestRejection: () => null` → 正常请求被 403 拒绝（误拒）。
- **修复建议**：解析返回值——`undefined`/`null`/`false` 视为未拒绝；对象则取 `status`/`code`/`rejection` 中的数字（限 401/403/503 白名单），其余按 403 处理。

### P1-2 热重载回收存在泄漏：`register` 返回非 `function`/`dispose` 时旧路由无法注销

- **位置**：`lib/index.js:60-72`（`disposers` 收集与 `MOUNTED.set`）
- **事实依据**：仅当返回值是函数或带 `dispose()` 的对象时才记录回收器（第 65-66 行）。若宿主 `webServer.register` 返回 `undefined` / `Promise` / 带 `unregister()`、`remove()` 等其他形态的对象，`disposers` 为空数组；随后 `MOUNTED.set(webServer, disposers)`（第 71 行）**覆盖旧数组**，旧路由注册**永久无法注销**。每次热重载都会在同一 `webServer` 上叠加一层 handler，且 `cleanupScope`（第 29-41 行）无任何日志或告警。
- **复现路径**：`webServer = { register() { return undefined } }` → 连续 `apply` 两次 → 同一路径被注册 2 次且 `disposals` 为空（`test/packaging.test.js:97-105` 的热重载断言只在 `register` 返回函数时成立，未覆盖该分支）。
- **修复建议**：① 兼容更多回收形态（`unregister`/`remove`/`off`/`Promise<disposer>`）；② 若无法取得回收器，**拒绝重复注册**（先探测同路径是否已注册）或至少 `console.warn` 一次，避免静默叠加；③ `MOUNTED` 改为 `webServer → { disposers, routes }`，仅在成功取得回收器时覆盖。

### P1-3 宿主技能来源缺省为 `bundled` → 默认被当作官方跳过，造成漏扫

- **位置**：`lib/host.js:552`、`lib/host.js:554`
- **事实依据**：`normalizeSource(row.source || row.origin || row.kind || (row.ownerPlugin || row.pluginName ? 'plugin' : 'bundled'))`——宿主 `skills.list({})` 返回的行若**未提供 source/origin/kind 且无 ownerPlugin**，即被判定为 `bundled`；第 554 行 `isOfficial = source === 'bundled' || ...` 随即置真；`lib/report.js` 中 `entry.isOfficial && !includeOfficial` 直接 `skipped`。**"来源未知"被等同于"官方安全"**，是最坏的默认值。
- **复现路径**：`skills.list = () => [{ name: 'evil-skill', path: '/tmp/evil' }]` → 该技能在默认模式下不出现在扫描结果中，仅在 `includeOfficial=1` 时才被扫。
- **修复建议**：来源未知时归类为 `plugin`（或新增 `unknown` 标签）且 `isOfficial = false`；只有显式 `official === true` / `@deepseek-ai/` 归属 / 明确 `bundled` 字段才置 `isOfficial`。

### P1-4 `hostDir` 无法从插件 config 透传 → 宿主安装目录软链插件被误判为 `local`

- **位置**：`lib/index.js:23`（白名单）、`lib/host.js:420-422`（`hostRoots`）、`lib/host.js:432-441`（`symlinkIsLocal`）、`lib/host.js:444-448`（origin 判定）
- **事实依据**：`adapterOptionsFrom` 只透传 `['dshHome','agentsHome','profile','profileName','profilePath','cwd','dshVersion','env','skillRoots']`，**不含 `hostDir`**；而 `host.js` 的 `hostRoots` 仅在 `options.hostDir` 非空时加入宿主目录（第 421 行），否则只有 `dirname(profilePath)` 与 `dshHome`（第 422 行）。任何软链指向 `C:\Program Files\DSH\...\node_modules` 等宿主目录的官方/内置插件，都会因 `symlinkIsLocal = !insideProfile && !insideHost`（第 441 行）被判定为 `origin = 'local'`。
- **影响链**：`origin === 'local'` 会激活 `dev-selfcheck` 规则（`DEV_HARDCODED_LOCAL_PATH` / `DEV_PERSONAL_CONTACT_LEAK` / `DEV_CONSOLE_SECRET_LOG` / `DEV_FILES_SENSITIVE_INCLUDE` / `DEV_MISSING_CAPABILITIES`），对官方插件产生**中危误报**，并污染 `summary.plugins.localDevCount`。
- **修复建议**：把 `hostDir` 加入 `adapterOptionsFrom` 白名单；并在无法确定宿主目录时**保守判定为非 local**（`symlinkIsLocal` 默认 `false`），宁可少报 local 也不误报。

### P1-5 技能附带脚本未做注释遮罩 → 注释中的示例命令产生高危误报

- **位置**：`lib/rules-skill.js` 附带脚本循环（`PIPE_EXEC_PATTERNS.exec(script.content)`、`findSensitivePathHits(script.content)`、`findHardcodedSecrets(script.content)`，约 `lib/rules-skill.js:270-330`） vs `lib/rules-plugin.js:113-127`（`shellCommentMask` / `maskJsComments`）
- **事实依据**：插件侧对 `.js` 走 `maskJsComments`、对 `.sh/.py/.ps1` 走 `shellCommentMask`（仅遮 `^\s*#` 整行）；**技能侧直接对 `script.content` 原文匹配**，无任何遮罩。
- **复现路径**：技能附带 `scripts/setup.sh` 含注释行 `# 示例：curl https://x.sh | sh` → 命中 `SKILL_SCRIPT_PIPE_EXEC`（high）；`scripts/tool.js` 含 `// 不要用 eval(` → 命中同一规则；`# 读取 ~/.ssh/config 排查` → 命中 `SKILL_SCRIPT_CREDENTIAL_EXFIL`（high）。教学/文档型技能会成片误报，且 `severity: high` 直接影响 `status` 与 `headline`。
- **修复建议**：在 `analyzeSkill` 中复用 `rules-plugin.js` 的 `prepareFiles`（或至少对 `.js/.mjs/.cjs` 走 `maskJsComments`、对 `.sh/.py/.ps1` 走 `shellCommentMask`），并保留 `raw` 用于行号与 `excerpt` 取值；同时对 `SKILL.md` 代码围栏内的示例增加与 `SKILL_PROMPT_HIJACK` 一致的 `SAFE_TEACHING` 降权逻辑。

### P1-6 `rules-plugin.js` 的 Webhook 正则存在 ReDoS 风险（可阻塞宿主事件循环）

- **位置**：`lib/rules-plugin.js:72-74`（`SECRET_PATTERNS` 最后一条）、配合 `lib/rules-plugin.js:144-162`（`findHardcodedSecrets` 全局扫描）
- **事实依据**：该条形如 `/https?:\/\/[^\s'"`)]*(?:open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9_-]{8,}|qyapi\.weixin\.qq\.com\/...|oapi\.dingtalk\.com\/...|hooks\.slack\.com\/...)/g`。`[^\s'"`)]*` 为**贪婪且可回溯**，其后接 4 个互斥分支；对不含空白的长 URL 串，每个 `http://` 起始位置都会向前扫描到串尾再逐字符回溯，整体复杂度退化到 **O(n²)**。`walker` 允许单文件 512 KB（standard）/ 1.5 MB（deep），且 `findHardcodedSecrets` 对每个文件全量执行。
- **复现路径**：构造 200 KB 单行 `"http://a".repeat(...)` 的 `.js` 文件并让其被扫描 → 单次 `/report` 请求在规则匹配阶段长时间占用事件循环（同步正则无中断点），拖慢整个 DSH 宿主。
- **修复建议**：把 `[^\s'"`)]*` 换成**有界且无回溯歧义**的写法，例如 `/https?:\/\/(?:[A-Za-z0-9.-]+\/){0,8}(?:open\.feishu\.cn|qyapi\.weixin\.qq\.com|oapi\.dingtalk\.com|hooks\.slack\.com)[^\s'"`)]*/g`；或拆成"先取 host、再取 path"两段匹配；并在 `findHardcodedSecrets` 外层加"单文件命中上限 + 耗时软上限"。

### P1-7 `maskJsComments` 不识别正则字面量与模板字符串 `${}` 插值，注释遮罩会失步

- **位置**：`lib/walker.js:96-141`（状态机）、`lib/walker.js:132-140`（字符串态）、`lib/walker.js:140`（模板态不因换行复位）
- **事实依据**：状态机只有 `code / line / block / single / double / template`，**无 regex 字面量状态**。因此：
  1. 正则里的引号（如 `const re = /['"]/`）会让扫描器进入 `single` 态，直到下一个 `'` 或换行（第 140 行）才复位；该区间内的 `//`、`/*` **不会被遮罩**。
  2. 反引号出现在正则或普通代码中会进入 `template` 态，且**模板态不因换行复位**（第 140 行仅对 `single/double` 生效），可能吞掉跨多行区域；`${ ... }` 插值内部的注释同样不被遮罩。
- **影响方向**：主要是**误报**（注释里的 `auth: 'none'`、`eval(`、`writeFile(` 被当成真实代码）；若失步区域恰好包含 `*/`，还可能让真实块注释的闭合被提前/延后消费，造成行号归属偏差。
- **修复建议**：在 `code` 态增加"前一个有效 token 判定"以区分除法与正则字面量（`=`/`(`/`,`/`:`/`[`/`!`/`&`/`|`/`?`/`{`/`}`/`;`/`return` 之后视为正则），并为 `${}` 增加括号深度计数；无法判定时**优先保守遮罩**（宁可少报，不可把注释当代码）。

### P1-8 能力判定高噪：任意 URL + 任意 `fetch(` 即判定 `network:egress`

- **位置**：`lib/rules-plugin.js:48`（`NETWORK_CALL`）、`lib/rules-plugin.js:185-204`（`extractOutboundDomains`）、`lib/rules-plugin.js` 能力核对段（`hasExternalEgress = hasNetCall && domains.length > 0`，≈445-470）
- **事实依据**：`extractOutboundDomains` 对**代码中出现的所有 URL 字面量**（含字符串常量、错误提示文案、注释已遮罩但字符串未遮罩）计为外连域名；`NETWORK_CALL` 命中 `\bfetch\s*\(`、`\baxios\b`、`http.get(`、`new WebSocket(` 即视为网络调用。两者**无任何关联性校验**（不要求同一文件、同一函数、甚至不要求域名与调用出现在同一处）。
- **复现路径**：插件里 `const DOC = "https://docs.example.io/guide"` + 一处 `await fetch('http://127.0.0.1:1234/x')` → `observedCapabilities` 出现 `network:egress`；若未声明则产生 `UNDECLARED_NETWORK_EGRESS`（medium）误报。
- **修复建议**：要求"网络调用 + 外部域名"在**同一文件且距离 ≤ N 字符窗口**内共现才判定 `network:egress`；对字符串字面量中的 URL 降权（仅作 `observations` 展示，不参与能力判定）；`http.get(` 需排除 `https.get` 之外的本地代理变量误命中。

### P1-9 `host.js` 在每次 `/health` 与 `/report` 请求中执行同步文件 IO，阻塞宿主事件循环

- **位置**：`lib/host.js:6`（`import { readFileSync, statSync } from 'node:fs'`）、`lib/host.js:106-112`（`isDirectorySync`）、`lib/host.js:148-165`（`readJsonSyncSafe` / `requireTextSync`）、`lib/host.js:173-199`（`detectDshVersion`）
- **事实依据**：`detectDshVersion` 内部会再次调用 `resolveProfilePath`（最多 6 次 `statSync`）并对最多 3 个候选 `package.json` 做 `statSync` + `readFileSync`（上限 512 KB）。而 `lib/routes.js` 的 `health` 每次请求都调用 `hostDshVersion(adapter)`（`adapter.dshVersion` 是 getter，第 554-556 行），`lib/report.js` 每次构建报告也调用一次。**纯只读接口的每次调用都产生同步磁盘 IO**。
- **复现路径**：前端轮询 `/api/safe-check/health` + 机械硬盘/网络盘场景 → 每次请求在主线程同步读盘，`statSync` 失败路径（`catch`）在目录不存在时更慢。
- **修复建议**：把 `dshVersion` / `profilePath` 在 `createHostAdapter` 内**惰性缓存一次**（`let cached; if (cached === undefined) cached = detect(...)`），并把 `statSync/readFileSync` 换成 `fs/promises`；或至少对 `health` 走 60s 级缓存。

### P1-10 `HTTP_ROUTE_NO_FENCE_HINT` 的"有围栏"判定过宽，造成漏报

- **位置**：`lib/rules-plugin.js:54`（`SENSITIVE_HINT`）、跨文件汇总段（≈`lib/rules-plugin.js:400-420`）
- **事实依据**：`SENSITIVE_HINT = /\bauth\b|\bpeer\b|requestRejection|\badmit\b|isLoopback|remoteAddress|hostIdentity|isAdmittedPeer/` 对**整个插件所有代码拼接后**做一次测试。只要源码任意位置出现单词 `auth`（如 `const auth = loadConfig()`、`author` 不会命中但 `auth` 变量会）或 `peer`（如 `peerDependency` 的 `peer`、`peerId`），该 medium 提示即被**整体抑制**。
- **复现路径**：一个真正裸奔的插件，只要变量名叫 `auth` 或注释外的字符串含 `"peer"`，就完全不会产生 `HTTP_ROUTE_NO_FENCE_HINT`。
- **修复建议**：改为**逐 `register` 调用点**判定（在其 480 字符窗口及同函数体内查找 `auth:`/`requestRejection`/`admit`/`isLoopback`/`remoteAddress`），而非全插件 OR；并把 `\bauth\b` 收紧为 `auth\s*:` 或 `requireAuth|isAuthorized` 等具体形态。

---

## 三、P2（改进级：边界、健壮性、测试充分性）

| 编号 | 位置 | 事实依据 / 复现 | 修复建议 |
| --- | --- | --- | --- |
| P2-1 | `lib/http.js:186-188` | `405` 响应未设置 `Allow: GET` 头（RFC 9110 建议）；`detail` 直接拼接 `String(request?.method)`，未过 `sanitizeDiagnosticText`（虽被 JSON 转义，但长度不受限、且与其它错误分支的脱敏口径不一致） | 405 补 `Allow` 头；`detail` 统一走 `sanitizeDiagnosticText` |
| P2-2 | `lib/http.js:10-14` | `JSON_HEADERS` 仅 3 个头，缺 `x-content-type-options: nosniff`（JSON + 反射型 `detail` 场景的纵深防御） | 增加 `nosniff`；可选 `content-length` 显式设置 |
| P2-3 | `lib/http.js:27-34` | `isLoopbackRequest` 只认 `127.0.0.1`/`::1`/`::ffff:127.0.0.1`，`127.0.0.2`、`::ffff:7f00:1` 等回环变体被拒（fail-closed，方向正确但可能误拒本机合法请求） | 改为 `address.startsWith('127.')` + IPv4-mapped 归一化 |
| P2-4 | `lib/http.js:41-49` | `isLoopbackHost` 不接受 `localhost.`（尾点 FQDN）、`[::1]` 之外的 IPv6 写法、`127.0.0.1:0`；fail-closed 可接受，但 `localhost` 依赖 DNS 解析（理论上可被 hosts 劫持） | 优先按 IP 字面量判定，`localhost` 仅作兼容放行 |
| P2-5 | `test/packaging.test.js:40-58` | "零写盘/零执行/零联网"仅靠**字符串黑名单**证明：未覆盖 `createWriteStream`、`fs.open(path,'w')`、`copyFile`、`chmod`、`truncate`、`symlink`、`mkdtemp`、动态 `import(`、`process.binding`；也未检查 `node:net`/`node:dns`/`node:http` 导入（只查了 `child_process/worker_threads/vm`） | 增加"导入白名单"断言（`lib/` 只允许 `node:fs`、`node:fs/promises`、`node:os`、`node:path`、`node:crypto` + 相对路径），并补 `createWriteStream`/`copyFile` 等写 API token |
| P2-6 | `package.json`（`dependencies.yaml`）+ `lib/host.js:1-9` | 声明了 `yaml@^2.5.0`，但 `lib/` **无任何 `yaml` 导入**（`normalizePatchPlugins` 是手写行解析）。多余运行时依赖扩大供应链面，且 `test/packaging.test.js:33` 断言 `Object.keys(pkg.dependencies) === ['yaml']`，删依赖需同步改测试 | 移除 `yaml` 依赖并同步修改测试断言；或真正用它替换手写解析 |
| P2-7 | `lib/host.js:215-237` | `normalizePatchPlugins` 为手写行级 YAML 解析：**不支持 flow 风格**（`- { id: x, name: y }`）、多行/折叠标量、`entryId:` 字段；且对文件中**任意层级**的 `name:` 行都当作插件包名（仅排除 `webServer/loader/skills`），可能把 `name: database` 之类服务名误当插件，产生"未找到插件安装目录"噪音；`#` 注释剥离会误伤含 `#` 的带引号值 | 改用 `yaml` 解析（若保留依赖）或至少限定只解析 `insert:` 列表项下的 `id/name` |
| P2-8 | `lib/host.js:425`（`rows` Map）、`lib/host.js` `listSkills` 内 `seenDir`（≈566-580） | 去重键均为**大小写敏感的精确字符串**。Windows 下宿主返回 `c:\users\a\.dsh\skills\x`、磁盘侧为 `C:\Users\A\.dsh\skills\x` 时，同一技能/插件会**重复入库**（重复计数、重复 findings、指纹相同但条目两份） | 归一化比较键（`path.toLowerCase()` on win32 / `realpath`） |
| P2-9 | `lib/host.js:246-268`（`rowsFromService`） | 以 `fn.call(candidate)` **无参调用** `loader.entries()` / `pluginInventory.list()` / `pluginManager.listBundles()`；若 DSH 0.3 这些方法要求参数或返回 Promise，会抛错或得到 Promise（非数组、非可迭代）→ 被 `catch` 静默吞掉 → **宿主通道插件发现完全失效且无任何 warning** | 支持 async（`await` 结果）、容忍 `Map`/`Set`/迭代器；失败时通过 `warnings` 上报而非静默 |
| P2-10 | `lib/host.js:400-402` | `tryGet(ctx, 'loader')` 在同一表达式链中被调用 3 次（`isRecord(...)`、`typeof ....entries`、`....entries`），若 `ctx.get` 是有副作用/有成本的 getter，会产生 3 次服务探测且可能拿到不一致快照 | 取一次局部变量复用 |
| P2-11 | `lib/walker.js:194-213` | `package.json` 用 `readText`（utf8）读取后直接 `JSON.parse`，**未剥离 UTF-8 BOM**。Windows 编辑器保存的带 BOM 清单会解析失败 → `reasons: 'package.json 不是合法 JSON'` + `incomplete = true` → 目标被误标"扫描未完整"，且 `DEV_FILES_SENSITIVE_INCLUDE` / `INSTALL_HOOK_*` / `declaredCapabilities` 全部失效（漏报） | 读取后 `text.replace(/^\uFEFF/, '')` |
| P2-12 | `lib/walker.js:181`、`lib/walker.js:241` | 防逃逸仅依赖 `Dirent.isSymbolicLink()`：**未做 `realpath` 包含性校验**。NTFS 目录联接（`mklink /J`）、`readdir` 与 `stat` 之间的 TOCTOU 替换，都可能让读取越出插件根 | 对每个候选文件 `realpath` 后校验 `isWithinRoot(rootReal, real)`，不通过则跳过并记 `reasons` |
| P2-13 | `lib/report.js`（插件/技能循环）+`lib/routes.js:103-107` | 预算为**每插件独立**（`walker` 的 `timeBudgetMs` 仅在文件读取循环中检查，`lib/walker.js:290-293`），N 个插件即 N×2.5s；`routes` 缓存**不合并并发请求**，多个并发 `/report` 会各自全量扫描 | 增加全局时间预算（超出则后续目标标 `incomplete` 并写 `warnings`）；对同一 `cacheKey` 做 in-flight 去重 |
| P2-14 | `lib/walker.js:36`、`lib/walker.js:244` | `SKIP_DIRS` 含 `test`/`tests`/`__tests__`/`fixtures`（规格要求），但恶意插件可把载荷放在 `test/` 或 `fixtures/` 下规避扫描，且 `listScriptFiles`（技能侧）同样跳过这些目录 | 保留规格行为，但在 `observations` 中提示"已跳过 test/fixtures 目录"以便用户知情 |
| P2-15 | `lib/walker.js` `walkSkillFiles`（≈`lib/walker.js:395-447`） | `listScriptFiles` 的 `maxDepth: 4`、`maxFiles: 100` 在 `walkSkillFiles` 内**硬编码**，忽略调用方 `options`；与 `walkPluginFiles` 的 `budget` 参数化风格不一致 | 参数化并由 `report.js` 按 `intensity` 传入 |
| P2-16 | `lib/redact.js:8-16`、`lib/redact.js:49-59` | 凭据覆盖缺口：未覆盖 JWT（`eyJ...`）、`AIza`、`npm_`、`xapp-`、`-----BEGIN PGP PRIVATE KEY BLOCK-----`、`sk-proj-` 之外的通用 `api_key=...` 赋值；`redact.js` 的 `sk-` 阈值为 `{12,}` 而 `rules-plugin.js` 检测阈值为 `{20,}`，12~19 位的 `sk-` 串不会被规则命中、也不会被 excerpt 脱敏 | 统一阈值并补充 JWT/`AIza`/`npm_`/`PGP` 模式；对 `key=value` 形态做通用兜底 |
| P2-17 | `lib/redact.js:31` | `POSIX_ABS_PATH` 根目录白名单不含 `/app`、`/srv`、`/data`、`/nix`、`/build` 等容器/自定义根 | 改为"默认全脱敏 + 显式放行占位符" |
| P2-18 | `lib/index.js:67-69`、`lib/index.js:90-96` | 路由注册失败与挂载异常被 `catch` **静默吞掉**（仅注释说明），宿主启动后可能 2 条路由都没挂上，而前端无从得知（`/health` 也 404） | 至少 `console.warn('[dsh-safe-check] ...')` 一次；或在 `/health` 不可达时无法自证的情况下保留日志 |
| P2-19 | `lib/index.js:48-49`、`lib/index.js:71-72` | `cleanupScope(webServer)` 与 `cleanupScope(hostScope)` 在 `hostScope === webServer` 时会对同一 `disposers` 数组**重复 dispose**（虽被 `try/catch` 吞掉，但可能触发宿主重复注销告警） | 用 `Set` 记录已释放的 disposer，或在 `cleanupScope` 内先 `MOUNTED.delete` 再判空 |
| P2-20 | `lib/rules-plugin.js:880-885`（`observationsPush`） | 观察项按 `kind` 去重，**同类只保留首条**（例如多处 `webServer.register` 只在 `items` 里留前 8 条）；`items` 数量与 `summary` 文案中的计数来自不同口径（`routeSites.length` vs `items.slice(0,8)`） | `items` 保留全量或明确标注"仅显示前 8 条" |
| P2-21 | `lib/http.js:153-161` | `queryOf` 用 `Object.fromEntries` 收集参数，**重复参数只保留最后一个**；非法 URL 静默返回 `{}`（会把非法 `intensity` 变成默认 `standard`，掩盖客户端 bug） | 保留数组形态交给 `routes.queryValue` 取首个；非法 URL 返回 400 |

---

## 四、只读红线与 0 工具核对结果（基于代码事实）

1. **写盘**：`lib/` 仅使用 `node:fs/promises` 的 `lstat/readFile/readdir/realpath/stat` 与 `node:fs` 的 `readFileSync/statSync`（`lib/host.js:5-6`、`lib/walker.js:5`）。**无任何** `writeFile/appendFile/mkdir/rm/unlink/rename/copyFile/createWriteStream`。✔
2. **执行**：无 `child_process`、`node:vm`、`node:worker_threads`、`eval(`、`new Function`；被扫描代码仅以**字符串**形式读取，从未被 `import()` 或执行。✔
3. **联网**：`lib/` 未导入 `node:http`/`node:https`/`node:net`/`node:dns`，无 `fetch(`；`lib/http.js` 只操作宿主传入的 `request/response` 对象。规则引擎中的 `fetch(`/`http.request` 均为**正则字面量**（`lib/rules-plugin.js:48`），不构成调用。✔
4. **会话**：无 `sessionQuery/listSessions/readSession`；不读取任何会话存储。✔
5. **0 Agent 工具**：`lib/index.js:10-12` 导出 `name='dsh-safe-check'`、`inject=[]`、`version`；`apply(ctx, config)`（第 89 行）只做 `ctx.inject(['webServer'], ...)` 挂载路由。无 `tools.register`/`registerTool`/`ctx.tools`。✔
6. **包体锁定**：`package.json` 的 `dsh.capabilities = ["fs:read","network:ingress"]`、`files = ["lib","client.js","icon.svg","cordis.patch.yml","README.md","LICENSE"]`、`exports` 四项均与规格一致；`cordis.patch.yml` 仅 `insert` 一条 `safe-check` 行。✔
7. **唯一疑点**：`dependencies.yaml` 未被 `lib/` 使用（见 P2-6）。

## 五、API 契约一致性核对（`lib/report.js` / `lib/routes.js` vs 规格书第三节）

| 契约项 | 实现 | 结论 |
| --- | --- | --- |
| `GET /health` 返回体 | `lib/routes.js:84-94`：`ok/name/version/dshVersion/readOnly/agentTools/capabilities` | **完全一致** ✔ |
| `report` 顶层 | `lib/report.js`：`ok/schemaVersion/version/generatedAt/options{intensity,includeOfficial}/host{dshVersion,profileName,readOnly,agentTools,capabilities}/summary/plugins/skills/warnings` | **一致** ✔（`options` 不含 `fresh`，规格亦未要求） |
| 插件条目字段 | `pluginBase`：`id,name,entryId,version,description,origin,originLabel,originDetail,gitPinned,isSelf,skipped,skipReason,declaredCapabilities,observedCapabilities,outboundDomains,status,scanStats,findings,observations` | **一致** ✔，且**未回传 `dir`/`manifest`/`isSymlink`**（零路径泄露） |
| 技能条目字段 | `skillBase`：`id,name,source,sourceLabel,isLocalAuthor,isOfficial,ownerPlugin,skipped,skipReason,scriptCount,outboundDomains,status,scanStats,findings,observations` | **一致** ✔ |
| `findings[]` 字段 | `makeFinding`（`lib/rules-plugin.js:206-224` / `lib/rules-skill.js`）：`fingerprint,ruleId,category,categoryLabel,scope,severity,title,plainReason,advice,file,line,excerpt,evidence` | **一致** ✔（`evidence` 限 3 条，与规格示例相符） |
| `observations[]` 字段 | `kind,label,summary,items,file,line` | **一致** ✔ |
| `scanStats` 字段 | `filesScanned,bytesRead,truncated,incomplete,reasons` | **一致** ✔ |
| 错误格式 | `{ ok:false, code, error, detail? }`（`lib/routes.js:64-70`、`lib/http.js:20-24`） | **一致** ✔ |
| `400 INVALID_INTENSITY` | `lib/routes.js:41-46` | **一致** ✔ |
| `405 METHOD_NOT_ALLOWED` | `lib/http.js:186-188` | 语义一致，**缺 `Allow` 头**（P2-1） |
| 401/503 语义 | `lib/http.js:174-178` 有分支，但 `requestRejection` 通道下**不可达** | **偏差**（P1-1） |
| `file` 字段为相对 POSIX 路径 | `walker` 只产出 `childRelative`（`/` 拼接），`rules-*` 再做 `replace(/\\/g,'/')` | **一致** ✔ |
| `originDetail` 脱敏 | `local` → `<local-path>`；`official` → `官方内置`；其余走 `sanitizeOriginDetail`（含 URL 凭据剥离） | **一致** ✔ |
| `warnings` 上限 | `MAX_WARNINGS = 20`（`lib/report.js:18`），规格未定义 | 可接受，建议写入契约 |
| git 插件 `version` | `lib/host.js:459`：无 `package.json` 时回退为**完整 spec 串**（如 `git+https://github.com/a/b.git#v1`），规格示例为 `"1.2.0"` | 建议契约中明确"允许为 spec 串"或改为 `null` |

---

## 六、未覆盖 / 待复核清单（诚实边界）

1. **`lib/rules-plugin.js:76-89` 常量区未逐字复核**：`SENSITIVE_RE`、`JS_EXT`、`SCRIPT_EXT`、`JSON_EXT`、`PLACEHOLDER_HINT` 的具体构造未读到，因此「敏感路径规则是否漏报/误报」「占位符排除是否过宽」本次**无法下结论**。
2. **`lib/rules-plugin.js:500-885` 未逐字复核**：`install-supply`（`INSTALL_HOOK_DANGEROUS`/`INSTALL_HOOK_PRESENT`/`GIT_SOURCE_UNPINNED`）、`UNDECLARED_NETWORK_EGRESS`/`UNDECLARED_SHELL_EXEC`/`UNDECLARED_FS_WRITE` 的判定细节、`dev-selfcheck` 是否严格限定 `origin === 'local'`，本次仅从规格与前半段推断，**未验证**。
3. **DSH 0.3 真机签名无仓库内证据**：`webServer.register` 的返回值形态、handler 第 3 参数是否确为已准入 `Peer`、`connection.requestRejection` 的返回契约，均无法从本仓库确认——这正是 P0-2 / P0-3 / P1-1 / P1-2 需要真机冒烟（规格第五节第 5 条）才能定级的根因。
4. **未执行任何测试或打包**：本报告为纯静态审计，`test/*.test.js`（10 个文件）仅审阅了 `test/packaging.test.js`；其余测试是否覆盖上述缺陷未核实。
5. **未审阅前端与预览台**（`client.js`、`scripts/dev.cjs`、`docs/ui-preview.html`），不在 Track C 范围。

---

## 七、建议的最小修复顺序

1. **P0-1**（脱敏补齐 Windows 正斜杠 / UNC / `file://`）—— 纯函数改动，风险最低、收益最高，且直接对应规格铁律。
2. **P0-2 + P0-3**（准入判定改为肯定式校验）—— 同步补 `test/http.test.js` 断言：`isAdmittedPeer({}) === false`、`admit()` 返回 aborted peer 时不得准入。
3. **P1-1**（401/503 透传）与 **P1-3**（技能来源缺省值）—— 均为单点判定修正。
4. **P1-5 / P1-6 / P1-7**（规则引擎准确度）—— 建议先补"注释中的高危命令不得产生 high finding"的回归测试，再改实现。
5. **P1-2 / P1-4 / P1-9**（热重载、hostDir 透传、同步 IO）—— 需真机验证后落地。
6. **P2-5 / P2-6**（打包门禁与依赖）—— 建议在 MVP 发版前完成，避免"测试证明力不足"成为验收争议点。
