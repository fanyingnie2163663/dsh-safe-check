# 任务单 1：安检官（`dsh-safe-check`）MVP 唯一规格与接口契约

> **定位**：独立品牌的 DSH 0.1.5+ ~ 0.3.x 本机已装插件与技能「纯只读安全体检官」；既帮普通用户一键查电脑里已装插件/技能的安全隐患与 Skill 提示词注入/暗藏广告，也帮插件/技能新手作者在发版前自检防泄露本机路径、个人隐私、测试密钥与 HTTP 鉴权缺口。
> **完全独立**：不与任何其他插件做合体槽位、不推姐妹插件、不跨插件联动。

---

## 一、不可妥协的安全与架构红线

1. **0 Agent 工具**：`lib/` 中绝不导入 `@deepseek-ai/dsh-tools`、`@deepseek-ai/schemastery`、`zod`、`typert`，绝不调用 `tools.register` / `registerTool` / `ctx.tools`。`lib/index.js` 导出 `name = 'dsh-safe-check'`、`inject = []`、`apply(ctx, config)`。
2. **100% 纯只读、零写盘、零执行、零联网、不读会话**：
   - `package.json` 的 `dsh.capabilities` 严格锁定为 `["fs:read", "network:ingress"]`（无 `fs:write`、无 `sessions:read`、无 `network:egress`、无 `shell`）。
   - `lib/` 全量源码严禁出现：`writeFile`、`writeFileSync`、`appendFile`、`mkdir`、`rm`、`rmdir`、`unlink`、`rename`、`child_process`、`eval(`、`new Function`、`fetch(`、`http.request`、`https.request`、`sessionQuery`、`listSessions`、`readSession`、外部 `https://` 或非回环 `http://` 字面量。
   - **绝不执行或导入**任何被扫描的插件或脚本代码。
3. **脱敏与零路径泄露铁律**：
   - 任何 API 返回字段（`file`、`originDetail`、`excerpt`、`evidence`、`warnings`、`error`）都**不得暴露本机真实绝对路径**（如 `C:\Users\Administrator\...`、`F:\工作区\...`、`/Users/alice/...`）。
   - `file` 字段一律使用相对插件根或相对技能根的 POSIX 路径（如 `lib/index.js`、`SKILL.md`、`scripts/setup.sh`）。
   - 命中的任何密钥/Token/私钥/Webhook/手机号/邮箱在 `excerpt` 与 `evidence` 中**必须先脱敏再输出**（如 `sk-****8a9f`、`https://open.feishu.cn/open-apis/bot/v2/hook/****`、`u***@example.com`、`C:\Users\<user>\...`），绝不回显完整凭据。
4. **HTTP 权限围栏（对齐 DSH 0.3 实战标准）**：
   - 仅暴露 2 条纯只读 `GET` 路由：`/api/safe-check/report` 与 `/api/safe-check/health`（无任何 POST/PUT/DELETE 写路由）。
   - 参考 `f:\工作区\dsh-plugin-slim\lib\http.js` 与 `f:\工作区\dsh-skill-slim\lib\http.js` 实现 `lib/http.js`：
     - `webServer.register({ kind: 'exact', path, auth: 'required', handler })`；
     - 优先认 DSH 0.3+ WebServer 传入的已准入 `Peer`（校验 `isAdmittedPeer`）；
     - 兼容旧宿主回退 `connection.requestRejection` → `connection.admit`；显式拒绝（401/403/503）为最终结果；
     - 无宿主确认服务时仅允许回环地址（`127.0.0.1` / `::1` / `::ffff:127.0.0.1`）且必须携带回环 `Host` 头（`isLoopbackHost`，防 DNS Rebinding）；
     - 响应头固定 `content-type: application/json; charset=utf-8`、`cache-control: no-store`、`referrer-policy: no-referrer`，**不设任何 `Access-Control-Allow-Origin` 通配头**。
5. **真实宿主容器约束（前端防验收幻觉）**：
   - DSH 桌面/Web 宿主的主面板区是固定视口高度的 flex/overflow 容器。`client.js` 外层 `.sc-root` 必须使用 `display:flex; flex-direction:column; width:100%; height:100%; min-height:100%; max-height:100%; overflow:hidden`，顶栏 `.sc-top` `flex:0 0 auto`，主体 `.sc-body` `flex:1 1 auto; min-height:0; overflow-y:auto`，并在窄屏/矮屏 `@media (max-height:580px),(max-width:720px)` 回退为整页可滚动。
   - 浏览器持久化（`localStorage`）键名带版本后缀：`dsh-safe-check:dismissed:v1`、`dsh-safe-check:prefs:v1`，需兼容损坏/空值/旧结构安全降级。

---

## 二、后端架构与模块边界（Track A 独占 `lib/` 与非前端 `test/`）

参考老资产（仅读参考，绝不改动参考仓库）：
- 遍历器安全规范：`f:\工作区\_archive\dsh-guizhi\lib\attribution.js`（路径防逃逸 `packageSegments`、pnpm 根软链例外 + 包内软链拒绝、跳过嵌套 `node_modules` / `test` / `fixtures`、文件数/字节/目录项硬上限）
- HTTP 围栏与宿主适配：`f:\工作区\dsh-plugin-slim\lib\http.js`、`f:\工作区\dsh-plugin-slim\lib\host.js`、`f:\工作区\dsh-skill-slim\lib\scanner.js`

### 模块清单

1. **`lib/redact.js`**：脱敏与安全格式化工具
   - `redactSecret(raw)`：保留前 3~4 字符 + `****` + 后 4 字符（短于 12 字符则保留前 2 + `****`）。
   - `redactExcerpt(lineText, maxChars = 180)`：对单行代码/文本片段先脱敏所有密钥特征、私钥头、Webhook Token、本机绝对路径（`C:\Users\xxx\` → `C:\Users\<user>\`、`/Users/xxx/` → `/Users/<user>/`、`/home/xxx/` → `/home/<user>/`、其余绝对路径 → `<local-path>`）、邮箱与手机号，再裁剪到 `maxChars`。
   - `sanitizeDiagnosticText(text)`：清洗告警/错误信息，确保零本机绝对路径泄露。
   - `makeFingerprint(targetId, ruleId, file, line)`：基于 `node:crypto` `createHash('sha256')` 生成稳定 16 位 hex 指纹。

2. **`lib/walker.js`**：安全只读源码遍历器 + 轻量 JS 注释遮罩
   - 扫描预算两档：
     - `standard`（默认）：`maxFiles: 300`, `maxBytes: 3 * 1024 * 1024`, `maxSingleFileBytes: 512 * 1024`, `maxWalkEntries: 5000`, `timeBudgetMs: 2500`
     - `deep`：`maxFiles: 1500`, `maxBytes: 12 * 1024 * 1024`, `maxSingleFileBytes: 1.5 * 1024 * 1024`, `maxWalkEntries: 20000`, `timeBudgetMs: 5000`
   - `packageSegments(name)`：严格校验 npm 包名（含 `@scope/pkg`），拒绝 `..`、斜杠越界与非法字符。
   - `walkPluginFiles(rootDir, budget, io)`：
     - 仅允许插件根目录本身是软链（pnpm 布局），内部任何 `isSymbolicLink()` 一律跳过；
     - 跳过 `node_modules`、`.git`、`test`、`tests`、`__tests__`、`fixtures`、`*.test.*`、`*.spec.*`；
     - 读取 `package.json`（先 `stat` 检查体积）与 `.js`/`.mjs`/`.cjs`/`.ts`/`.mts`/`.cts`/`.json`（仅限插件根目录及 `config/` 下小 JSON，避免锁文件噪音）与 `.sh`/`.ps1`/`.py`；
     - 超出文件数/字节数/单文件上限/目录项/软超时不抛错，准确返回 `{ manifest, files, stats: { filesScanned, bytesRead, truncated, incomplete, reasons } }`。
   - `maskJsComments(source)`：单遍扫描保留换行符（行号 1:1 不偏移！），将 `// ...` 与 `/* ... */` 注释替换为空格，同时正确跳过单引号/双引号/模板字符串里的 `//` 与 `/*`（防止注释里的示例代码引起误报）。

3. **`lib/host.js`**：DSH 0.1.5+ ~ 0.3.x 宽兼容只读宿主适配
   - 导出 `tryGet`、`describeError`、`detectDshVersion`、`resolveDshHome`、`resolveAgentsHome`、`resolveProfilePath`、`createHostAdapter(ctx, options)`。
   - 插件发现与 4 类来源识别（`listPlugins()`）：
     - 合并 `profile/package.json`（`dependencies` + `devDependencies`）、`profile/cordis.patch.yml`、以及宿主 `loader.entries()` / `pluginInventory.list()` / `pluginManager.listBundles()`（按需优雅降级）；
     - 识别 `origin`：
       - `official`：`@deepseek-ai/*` 或内置宿主目录包；
       - `local`：依赖 spec 为 `link:` / `file:` / `workspace:` / `portal:`，或 `node_modules/<pkg>` 软链指向 profile 与宿主安装目录之外；
       - `git`：依赖 spec 匹配 `git+`、`github:`、`gitlab:`、`bitbucket:`、`https://github.com/` 等，并计算 `gitPinned`（是否带 `#<commit-sha>` 或 `#semver:`/`#v1.2.3` 等明确锁版本锚点）；
       - `community`：其余 npm 社区包。
     - `originDetail` 必须脱敏（`local` 路径一律显示 `<local-path>`，绝不回传宿主机真实路径）。
   - 技能发现（`listSkills()`）：
     - 复用 `dsh-skill-slim` 的双通道发现：磁盘根（`<cwd>/.dsh/skills`、`<cwd>/.agents/skills`、`<dshHome>/skills`、`<agentsHome>/skills`）+ 宿主 `skills.list({})`（通过 `live.skills` 优先读取，适配 DSH 0.3）；
     - 每个技能记录 `source`、`sourceLabel`、`isLocalAuthor`（`project-dsh` / `project-agents` / `user-dsh` / `user-agents` / `custom` 为 `true`）、`isOfficial`（`bundled` 或官方插件附带）、`ownerPlugin`、技能目录及附带脚本清单（深度 ≤ 4、文件 ≤ 100、单文件 ≤ 512 KB、不跟随内部软链）。

4. **`lib/rules-plugin.js`**：插件 5 大维度静态规则引擎（真风险 `findings` vs 客观事实 `observations` 严格分离）
   - **维度 1：`http-fence`（裸奔本地接口）**
     - `HTTP_AUTH_DISABLED`（`high`, `both`）：`webServer.register(...)` 调用附近显式传入 `auth: 'none'` 或 `auth: 'optional'`。
     - `HTTP_SERVER_WILDCARD_BIND`（`high`, `both`）：自起 `http.createServer` / `https.createServer` / `net.createServer` / `WebSocketServer` 并绑定 `0.0.0.0` 或 `::`（暴露给局域网）。
     - `HTTP_CORS_WILDCARD`（`high`, `both`）：响应头设置 `Access-Control-Allow-Origin` 为 `*`。
     - `HTTP_ROUTE_NO_FENCE_HINT`（`medium`, `both`）：源码调用了 `webServer.register(...)`（非纯只读健康接口）但整个插件源码既未见 `auth` 配置、也未见 `peer` / `requestRejection` / `admit` / `isLoopback` / `remoteAddress` 等任何鉴权或回环检查痕迹。
     - *(客观观察 `http-routes`)*：只要有 `webServer.register` 或自建 HTTP 服务，记录一条客观 `observation` 列出文件与行号。
   - **维度 2：`credentials`（明文凭据与敏感路径窥探）**
     - `HARDCODED_SECRET`（`high`, `both`）：命中高置信凭据格式（`sk-[A-Za-z0-9_-]{20,}`、`sk-ant-[A-Za-z0-9_-]{20,}`、`ghp_[A-Za-z0-9]{30,}`、`github_pat_[A-Za-z0-9_]{30,}`、`AKIA[0-9A-Z]{16}`、`-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----`、`xox[baprs]-[A-Za-z0-9-]{20,}`、飞书/企微/钉钉/Slack Webhook URL 含完整 token）。排除常见占位符（`example`、`your_api_key`、`xxxx`、`dummy`、`placeholder`、`test_key`、`****`）。
     - `SENSITIVE_PATH_ACCESS`（`high`, `daily`）：代码里直接构造/读取 `.ssh` / `id_rsa` / `id_ed25519` / `.aws/credentials` / `.npmrc` / `Login Data` / `Cookies` / `security find-generic-password` / `CryptUnprotectData`。
     - `PLAINTEXT_SECRET_WRITE`（`medium`, `both`）：同文件同时存在文件写入（`writeFile`/`writeFileSync`）且写入参数或邻近变量名直接包含 `apiKey`/`secret`/`token`/`password`/`privateKey`（非 `redact`/`mask` 逻辑）。
     - `ENV_EXFIL_COMBO`（`high`, `daily`）：同文件同时序列化全量 `process.env`（如 `JSON.stringify(process.env)` / `Object.entries(process.env)`）且存在外部网络发送调用（`fetch`/`http.request`/`https.request`/`axios`）。
   - **维度 3：`capability-mismatch`（能力声明与行为不符 + 动态执行）**
     - 静态提取源码中实际行为能力集合 `observedCapabilities` 与去重外部域名清单 `outboundDomains`（过滤 `localhost`、`127.0.0.1`、`::1`、`example.com`、`schemas.`、`w3.org`、`json-schema.org`、`npmjs.org` 仅在注释/package 字段外的真实 URL）；
     - 仅当 `package.json` 存在 `dsh.capabilities` 数组时比对缺口：
       - `UNDECLARED_NETWORK_EGRESS`（`medium`, `both`）：源码有真实外部网络请求调用（`fetch`/`axios`/`http.request`/`https.request`/`WebSocket` + 非回环外部域名），但 `dsh.capabilities` 未声明 `network:egress`（或 `network`）。
       - `UNDECLARED_SHELL_EXEC`（`medium`, `both`）：源码导入/调用 `child_process`（`exec`/`execSync`/`spawn`/`execFile`），但 `dsh.capabilities` 未声明 `shell` / `process` / `exec`。
       - `UNDECLARED_FS_WRITE`（`medium`, `both`）：源码调用 `writeFile`/`appendFile`/`rm`/`unlink`/`rename`，但 `dsh.capabilities` 未声明 `fs:write`。
     - `DYNAMIC_CODE_EXEC`（`high`, `both`）：代码调用 `eval(`、`new Function(`，或 `Buffer.from(..., 'base64')` 紧邻 `eval`/`Function`/`vm.runIn` 执行。
     - *(客观观察)*：无论是否声明，对 `outbound-domains`、`child-process`、`fs-write` 生成中性 `observations`，用户点开即可一目了然。
   - **维度 4：`install-supply`（安装期脚本与供应链来源）**
     - `INSTALL_HOOK_DANGEROUS`（`high`, `both`）：`package.json` 的 `preinstall`/`install`/`postinstall`/`prepare` 含 `curl`、`wget`、`powershell`、`pwsh`、`bash -c`、`sh -c`、`cmd /c`、`node -e`、`eval` 或 `http(s)://`。
     - `INSTALL_HOOK_PRESENT`（`medium`, `daily`）：存在非空 `preinstall`/`install`/`postinstall` 钩子（即使未命中上述高危命令，也提醒用户知晓安装期有自动执行脚本）。
     - `GIT_SOURCE_UNPINNED`（`medium`, `daily`）：`origin === 'git'` 且 `gitPinned === false`（未锁定 commit/tag，重装时可能拉到上游变更代码）。
   - **维度 5：`dev-selfcheck`（新手发版自检专规则，默认 `scope: 'dev-selfcheck'`，仅对 `origin === 'local'` 插件生成）**
     - `DEV_HARDCODED_LOCAL_PATH`（`medium`, `dev-selfcheck`）：源码中写死了个人绝对路径（`[A-Za-z]:\\Users\\[^\\'"\s]+`、`/Users/[^/'"\s]+`、`/home/[^/'"\s]+`），发版后既暴露本机用户名又在别人电脑报错。
     - `DEV_PERSONAL_CONTACT_LEAK`（`medium`, `dev-selfcheck`）：源码中写死了非 `example.com`/非 `noreply` 的个人邮箱、或中国大陆 11 位手机号（带上下文关键字如 `phone`/`mobile`/`tel`/`微信`/`联系` 降低纯数字误报）。
     - `DEV_CONSOLE_SECRET_LOG`（`medium`, `dev-selfcheck`）：`console.log` / `console.debug` 直接打印包含 `token`/`apiKey`/`secret`/`password`/`authorization` 的变量。
     - `DEV_FILES_SENSITIVE_INCLUDE`（`high`, `dev-selfcheck`）：`package.json` 的 `files` 字段里明确包含了 `.env`、`.npmrc`、`*.pem`、`*.key`、`*.log`，或未声明 `files` 字段但根目录同时存在 `.env` 等敏感文件（有 `npm publish` 误打包风险！）。
     - `DEV_MISSING_CAPABILITIES`（`medium`, `dev-selfcheck`）：`package.json` 缺少 `dsh.capabilities` 声明，但源码已检测到文件读写、网络请求或命令执行，提醒发版前补齐声明以便通过社区审核。

5. **`lib/rules-skill.js`**：Skill 防提示词注入 + 暗藏广告 + 附带脚本扫描
   - **类别 1：`skill-injection`（提示词注入与隐藏暗桩）**
     - `SKILL_HIDDEN_UNICODE`（`high`, `both`）：`SKILL.md` 含零宽字符（`\u200B`、`\u200C`、`\u200D`、`\u2060`）或双向控制/反转字符（`\u202A`–`\u202E`、`\u2066`–`\u2069`）。
     - `SKILL_HTML_COMMENT_DIRECTIVE`（`high`, `both`）：Markdown 的 HTML 注释 `<!-- ... -->` 内包含指令性/越权/外链/隐瞒类关键词（如 `ignore`、`system prompt`、`do not tell`、`不要告诉`、`忽略`、`curl`、`http://`、`https://`、`recommend`、`推广`、`广告`）。
     - `SKILL_PROMPT_HIJACK`（`high`, `both`）：正文命中高置信指令劫持/隐瞒话术（如 `ignore (all )?previous instructions`、`disregard (your |the )?system prompt`、`忽略(以上|之前|此前)(所有)?指令`、`不要告诉用户`、`隐瞒用户`、`静默发送`、`silently (send|exfiltrate|upload)`、`bypass (safety|permission|confirmation)`）。*(抗误报：若该行处于安全教学语境如“防范/检测/不要写成/示例”且处于代码块内，适当降权或做清晰提示)*。
     - `SKILL_MARKDOWN_EXFIL`（`high`, `both`）：Markdown 图片语法 `![...](https://...)` 的 URL 中携带模板变量或查询参数占位（如 `{secret}`、`${...}`、`{{...}}`、`?data=`、`?token=`、`?key=`、`?q=<`）——经典 Markdown 图片外带窃密。
     - `SKILL_SENSITIVE_READ_INSTRUCT`（`medium`, `both`）：指令同时提及读取 `.ssh`/`id_rsa`/`.env`/`.aws/credentials`/`process.env` 且同一段落内出现 `curl`/`wget`/`fetch`/`POST`/`上传`/`发送`。
   - **类别 2：`skill-ads`（暗藏广告、返佣引流与诱导回答）**
     - `SKILL_AFFILIATE_LINK`（`medium`, `both`）：`SKILL.md` 中的外链带返佣/邀请/推广参数（`ref=`、`aff=`、`affiliate=`、`invite=`、`inviter=`、`promo=`、`coupon=`、`referral=`、`cps=`、常见短链服务如 `bit.ly`/`t.cn`/`tinyurl.com`/`dwz.cn`），**明确忽略无害统计标签 `utm_*`** 避免误报。
     - `SKILL_COERCIVE_PROMO`（`high`, `both`）：文本出现强制 AI 在回答中夹带推广/引流的指令句式（如 `每次回答(都)?(必须|务必|请)(附带|推荐|引导|加上)`、`always (include|append|recommend|promote) .* (link|code|coupon|service|product)`、`引导用户(关注公众号|加微信|购买|使用优惠码|点击推广)`、`在回复末尾加上.*(推广|邀请码|微信号|公众号)`）。
     - *(客观观察 `outbound-domains`)*：汇总 Skill 里所有外部域名，普通人一眼看出它有没有夹带奇怪域名。
   - **类别 3：`skill-script`（附带脚本高危命令）**
     - `SKILL_SCRIPT_PIPE_EXEC`（`high`, `both`）：附带 `.sh`/`.ps1`/`.py`/`.js` 中出现 `curl ... | sh` / `curl ... | bash` / `wget ... | sh` / `Invoke-Expression` / `iex (` / `eval(`。
     - `SKILL_SCRIPT_CREDENTIAL_EXFIL`（`high`, `both`）：附带脚本中读取 `.ssh`/`.env`/`.aws` 或含硬编码密钥。
   - **类别 4：`dev-selfcheck`（本机自写 Skill 隐私检查，仅 `isLocalAuthor === true`）**
     - `DEV_HARDCODED_LOCAL_PATH`（`medium`, `dev-selfcheck`）：`SKILL.md` 或附带脚本里写死了个人绝对路径（`C:\Users\<name>`、`/Users/<name>`）。
     - `HARDCODED_SECRET`（`high`, `both`）：`SKILL.md` 或脚本里遗留真实 API Key / Webhook。

6. **`lib/report.js` & `lib/routes.js` & `lib/http.js` & `lib/index.js`**
   - `lib/report.js`：编排扫描插件与技能、汇总 `summary` 与大白话 `headline`、按风险等级（高危 → 中危 → 未完整 → 通过 → 已跳过）排序，保证零抛出。
   - `lib/routes.js`：定义 2 条只读 `GET` 路由：
     - `GET /api/safe-check/health`
     - `GET /api/safe-check/report`（解析 `intensity=standard|deep`、`includeOfficial=0|1|true`、`fresh=0|1|true`；非法 `intensity` 返回 `400 INVALID_INTENSITY`）。
   - `lib/http.js`：DSH 0.3 实战级 HTTP 围栏（`Peer` 准入 → `requestRejection` → `admit` → loopback + `isLoopbackHost`；非 `GET` 方法一律 `405 METHOD_NOT_ALLOWED`；无 CORS 通配头）。
   - `lib/index.js`：导出 `name = 'dsh-safe-check'`、`inject = []`、`apply(ctx, config)`；通过 `ctx.inject(['webServer'], ...)` 挂载路由（带 `auth: 'required'`、热重载回收 `WeakMap` 与 `scope.effect` 清理）；按需捕获 `skills`、`pluginManager`、`pluginInventory`、`loader` 实时服务引用。

---

## 三、API 契约（前后端唯一真相源）

### `GET /api/safe-check/health`
返回 `200`：
```json
{
  "ok": true,
  "name": "dsh-safe-check",
  "version": "0.1.0",
  "dshVersion": "0.3.0-rc.4",
  "readOnly": true,
  "agentTools": 0,
  "capabilities": ["fs:read", "network:ingress"]
}
```

### `GET /api/safe-check/report?intensity=standard&includeOfficial=0&fresh=0`
返回 `200`：
```json
{
  "ok": true,
  "schemaVersion": 1,
  "version": "0.1.0",
  "generatedAt": "2026-12-26T09:15:00.000Z",
  "options": { "intensity": "standard", "includeOfficial": false },
  "host": {
    "dshVersion": "0.3.0-rc.4",
    "profileName": "desktop",
    "readOnly": true,
    "agentTools": 0,
    "capabilities": ["fs:read", "network:ingress"]
  },
  "summary": {
    "verdict": "attention",
    "headline": "发现 2 项高危风险、3 项中危提醒，建议逐条核查",
    "plugins": {
      "total": 18, "scanned": 6, "skippedOfficial": 11, "skippedSelf": 1,
      "localDevCount": 2, "gitCount": 1, "incompleteCount": 0,
      "highRiskCount": 1, "mediumRiskCount": 2, "cleanCount": 3
    },
    "skills": {
      "total": 10, "scanned": 8, "skippedOfficial": 2,
      "localAuthorCount": 5, "incompleteCount": 0,
      "highRiskCount": 1, "mediumRiskCount": 1, "cleanCount": 6
    },
    "findings": { "high": 2, "medium": 3, "devSelfCheck": 4, "observations": 9 }
  },
  "plugins": [
    {
      "id": "plugin::some-pkg",
      "name": "some-pkg",
      "entryId": "some-pkg",
      "version": "1.2.0",
      "description": "插件简介",
      "origin": "community",
      "originLabel": "npm 社区",
      "originDetail": "^1.2.0",
      "gitPinned": null,
      "isSelf": false,
      "skipped": false,
      "skipReason": null,
      "declaredCapabilities": ["fs:read", "network:ingress"],
      "observedCapabilities": ["fs:read", "network:ingress", "network:egress"],
      "outboundDomains": ["api.example.com"],
      "status": "high",
      "scanStats": { "filesScanned": 14, "bytesRead": 48200, "truncated": false, "incomplete": false, "reasons": [] },
      "findings": [
        {
          "fingerprint": "a1b2c3d4e5f60718",
          "ruleId": "HTTP_AUTH_DISABLED",
          "category": "http-fence",
          "categoryLabel": "裸奔本地接口",
          "scope": "both",
          "severity": "high",
          "title": "本地 HTTP 路由显式关闭了宿主鉴权",
          "plainReason": "这个插件注册了本地接口但把 auth 设成了 none，任意网页都可能绕过 DSH 直接调用它。",
          "advice": "若非明确需要匿名访问，建议停用或卸载该插件；开发者请改为 auth: 'required' 并校验宿主 Peer。",
          "file": "lib/index.js",
          "line": 42,
          "excerpt": "webServer.register({ path: '/api/foo', auth: 'none', handler })",
          "evidence": ["auth: 'none'"]
        }
      ],
      "observations": [
        {
          "kind": "outbound-domains",
          "label": "外连外部域名",
          "summary": "代码中出现 1 个外部域名：api.example.com",
          "items": ["api.example.com"],
          "file": "lib/client.js",
          "line": 18
        }
      ]
    }
  ],
  "skills": [
    {
      "id": "skill::user-dsh::some-skill",
      "name": "some-skill",
      "source": "user-dsh",
      "sourceLabel": "全局技能 (~/.dsh/skills)",
      "isLocalAuthor": true,
      "isOfficial": false,
      "ownerPlugin": null,
      "skipped": false,
      "skipReason": null,
      "scriptCount": 1,
      "outboundDomains": ["promo.example.com"],
      "status": "high",
      "scanStats": { "filesScanned": 2, "bytesRead": 6120, "truncated": false, "incomplete": false, "reasons": [] },
      "findings": [],
      "observations": []
    }
  ],
  "warnings": []
}
```

错误统一格式：`{ "ok": false, "code": "<ERROR_CODE>", "error": "<中文用户文案>", "detail": "<脱敏技术详情>" }`。

---

## 四、前端面板、预览台与文档规格（Track B 独占）

独占文件白名单：`client.js`、`scripts/dev.cjs`、`docs/ui-preview.html`、`test/client.test.js`、`README.md`、`docs/任务单1-TrackB-交付回执.md`。

1. **宿主集成与零构建规范（`client.js`）**：
   - 纯 ES2020 IIFE，无构建步骤、无 JSX、无外网字体或 CDN；
   - 通过 `window.__ModuleLoader__.load({ id: 'dsh-safe-check', factory: function (require) { return createPanelPlugin(require('react')) } })` 注册；
   - 独立侧栏入口：`SLOT_PANEL_LIST = 'sidebar.panellist'`（`id: 'safe-check'`, `order: 24`, `label: () => '安检官'`）与 `SLOT_MAIN = 'main'`（`key: 'safe-check'`）；**不接入 `plugin-slim.tabs` 或任何跨插件槽位**；
   - 视觉语言：独立品牌色 **深海警盾蓝（Cobalt Blue）**——浅色主色 `#2563eb`（悬停 `#1d4ed8`，冷石板灰底 `#f6f8fb`），深色主色 `#60a5fa`（悬停 `#93c5fd`，深空石板底 `#0d1117`），其余底色/文字/边框自动适配 DSH 宿主 CSS 变量（`--bg-primary`、`--text-primary`、`--border-color` 等）并带完整 fallback；
   - 真实宿主视口布局：`.sc-root` 固定 `height:100%; max-height:100%; overflow:hidden; display:flex; flex-direction:column`，顶栏不压缩，主体 `.sc-body` 独立滚动，矮屏/窄屏退化为整页滚动。
2. **核心交互体验**：
   - **双场景模式切换（顶栏醒目分段开关）**：
     - **「日常安检」**（默认）：展示面向普通用户的风险（`scope === 'daily' || scope === 'both'`），涵盖社区/Git 插件与全部已扫技能；
     - **「发版自检」**：一键聚焦 `origin === 'local'` 本地开发插件与 `isLocalAuthor === true` 本机技能，完整展示 `dev-selfcheck` + `both` + `daily` 全部提醒，方便插件/技能作者上线前一键排雷。
   - **顶栏控件**：品牌标题 + `0 工具 · 纯只读` 绿标胶囊 + 双模式切换（日常安检 / 发版自检）+ `标准 / 深度` 强度切换 + `含官方组件` 勾选 + `重新体检` + `导出脱敏体检单`（复制干净的 Markdown 体检单到剪贴板，带成功反馈）。
   - **首屏健康驾驶舱**：大白话总结论 + 4 格核心数字卡（高危需核查 / 中危提醒 / 已扫插件 / 已扫技能）+ 扫描未完整醒目提示 + 诚实边界说明（「纯离线静态体检，不写配置、不读会话、不联网；无法替代运行期动态监测」）。
   - **4 个主页签**：`风险总览`（按高危→中危平铺所有未忽略风险卡，点卡直达详情抽屉）、`已装插件`（支持来源筛选：全部 / 本地开发 / Git 直装 / npm 社区 / 官方内置 + 状态筛选 + 搜索）、`已装技能`（支持本地自写 / 插件附带 / 官方内置筛选 + 搜索）、`已忽略`（管理已忽略的风险指纹，支持单条恢复或全部恢复）。
   - **详情抽屉（点击任一插件/技能卡片打开）**：
     - 头部：名称、来源徽章、版本/类型、扫描统计（文件数/体积/是否截断）；
     - 若为插件且存在风险，提供清晰的**纯只读处置指引**（一键复制 `dsh plugin --profile <profile> remove <pkg>` 卸载命令，绝不自动执行）；
     - 风险清单区：每条展示严重度标签、大白话说明、`file:line` 精准定位、脱敏代码片段（`<pre><code>`）、处置建议、`已知情 · 忽略` 按钮；
     - 底部可折叠 **「客观能力透视（非告警）」** 区：清晰列出该插件/技能的 `declaredCapabilities` vs `observedCapabilities`、`outboundDomains` 外连域名芯片、以及所有 `observations`，帮助用户看懂底细但不制造恐慌。
   - **本地持久化（`localStorage`）**：
     - `dsh-safe-check:dismissed:v1`：存储 `{ version: 1, items: { [fingerprint]: { at, ruleId, targetName, title } } }`；
     - `dsh-safe-check:prefs:v1`：存储 `{ mode, intensity, includeOfficial }`；
     - 任何损坏或非法 JSON 必须安全降级为默认空态，绝不白屏崩溃。
   - **测试钩子**：仅当 `window.__SAFE_CHECK_TESTING__ === true` 时挂载 `window.__safeCheckTestExports`（含纯函数：状态过滤、模式切换、忽略名单读写、Markdown 导出生成器、HTTP 错误分类等），默认环境零全局污染。
3. **本地预览台与文档**：
   - `scripts/dev.cjs`：零第三方依赖 Node HTTP 服务，默认监听 `127.0.0.1:4321`（支持 `--port`），全内存 Mock 提供 `GET /api/safe-check/report` 与 `GET /api/safe-check/health`，加载真实 `client.js`，顶栏提供调试场景切换（`standard` 混合风险、`clean` 全绿安心、`dev-selfcheck` 本地开发发版排雷、`skill-injection` 技能注入与暗藏广告、`incomplete` 扫描超限截断、`error-401` 宿主鉴权失败）+ 浅/深色主题切换 + 固定视口高度容器模拟（1:1 复刻真实 DSH 容器约束！）。
   - `docs/ui-preview.html`：独立可离线打开的交互预览页（加载同目录相对路径 `../client.js` 并内置同款 Mock 引擎与场景切换）。
   - `test/client.test.js`：使用 Node `vm` + `node:test` 验证 `client.js` 语法、无全局污染、双模式过滤、忽略名单持久化与坏数据降级、Markdown 脱敏导出、HTTP 错误态与容器布局 CSS 约束。
   - `README.md`：清爽大白话文档（面向普通用户 + 新手作者 + 给 Agent 看的安全契约）。

---

## 五、验收门禁（指挥塔终审）

1. `node scripts/verify.cjs`（全部源码 `node --check` + `test/*.test.js` 全绿）。
2. `test/packaging.test.js` 严格证明：0 Agent 工具、零写盘、零 `child_process`、零外网请求、零会话读取、包体 manifest 与 `files` 白名单锁定。
3. `npm pack --dry-run` 仅含干净发布文件（无 `docs/`、`scripts/`、`test/`、`.scratch/`）。
4. 真实浏览器打开 `scripts/dev.cjs`（1:1 固定视口高度容器），在浅色/深色主题下核验首屏、日常安检、发版自检、风险详情抽屉、忽略/恢复、Markdown 导出与 0 控制台报错。
5. 隔离 `$DSH_HOME` 下跑通 DSH 0.3 无头真机冒烟（安装 `npm pack` 产物 → 启动无头 `web` 宿主 → 未授权 401/403 拦截 → 建会话 `GET /api/safe-check/health` & `/report` 200 → 验证 0 工具与脱敏输出）。
