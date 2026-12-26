# 任务单 1 · Track A 交付回执

- 交付日期：2026-12-26
- 工作目录：`f:\工作区\dsh-safe-check`
- 唯一规格来源：`docs/任务单1-MVP规格与接口契约.md`
- 角色：Track A（后端引擎、静态规则库、HTTP 围栏与单元测试）

## 一、改动清单（仅白名单内文件）

### 新增后端模块（`lib/`）
| 文件 | 职责 |
| --- | --- |
| `lib/redact.js` | `redactSecret` / `redactExcerpt` / `redactText` / `sanitizeDiagnosticText` / `makeFingerprint`；密钥、Webhook、私钥头、Windows/macOS/Linux 本机绝对路径、邮箱、手机号脱敏 |
| `lib/walker.js` | `BUDGETS`（standard/deep 两档契约预算）、`packageSegments`、`walkPluginFiles`、`walkSkillFiles`、`listScriptFiles`、`maskJsComments`（换行 1:1 保留、跳过字符串/模板） |
| `lib/host.js` | `tryGet`、`describeError`、`detectDshVersion`、`resolveDshHome`、`resolveAgentsHome`、`resolveProfilePath`、`createHostAdapter`；4 类来源识别（official/local/git/community）与脱敏 `originDetail`，双通道技能发现与附带脚本清单 |
| `lib/http.js` | DSH 0.3 实战围栏：`isAdmittedPeer` → `connection.requestRejection` → `connection.admit` → 回环地址 + `isLoopbackHost`；非 GET 405；固定 JSON 头且无 CORS 通配头 |
| `lib/rules-plugin.js` | 插件 5 大维度静态规则引擎；`findHardcodedSecrets` / `findSensitivePathHits` / `extractOutboundDomains`；findings 与 observations 严格分离 |
| `lib/rules-skill.js` | Skill 4 类别规则引擎：提示词注入、暗藏广告/引流、附带脚本高危命令、本机作者隐私自检 |
| `lib/report.js` | `buildReport`：编排扫描、统计、大白话 `headline`、状态排序、零抛出、递归脱敏 |
| `lib/routes.js` | 2 条只读 GET 路由 `/api/safe-check/health`、`/api/safe-check/report`；查询参数校验（非法 `intensity` → 400 `INVALID_INTENSITY`）、短 TTL 缓存与 `fresh` 绕过 |
| `lib/index.js` | 导出 `name = 'dsh-safe-check'`、`inject = []`、`apply(ctx, config)`；`ctx.inject(['webServer'], ...)` 挂载 2 条 `kind:'exact', auth:'required'` 路由；WeakMap 热重载回收与 `scope.effect` 清理 |

### 新增后端单测（`test/`）
`test/redact.test.js`、`test/walker.test.js`、`test/host.test.js`、`test/http.test.js`、`test/rules-plugin.test.js`、`test/rules-skill.test.js`、`test/report.test.js`、`test/routes.test.js`、`test/packaging.test.js`。

### 新增文档
`docs/任务单1-TrackA-交付回执.md`（本文件）。

> 未修改 `package.json`、`cordis.patch.yml`、`client.js`、`scripts/*`、`test/client.test.js`、`README.md` 及规格书；未触碰仓库外任何目录。

## 二、规则清单

### 插件规则（`lib/rules-plugin.js`）
- **http-fence（裸奔本地接口）**：`HTTP_AUTH_DISABLED`(high,both)、`HTTP_SERVER_WILDCARD_BIND`(high,both)、`HTTP_CORS_WILDCARD`(high,both)、`HTTP_ROUTE_NO_FENCE_HINT`(medium,both)；客观观察 `http-routes`。
- **credentials（明文凭据与敏感路径）**：`HARDCODED_SECRET`(high,both，含占位符排除)、`SENSITIVE_PATH_ACCESS`(high,daily)、`PLAINTEXT_SECRET_WRITE`(medium,both)、`ENV_EXFIL_COMBO`(high,daily)。
- **capability-mismatch（能力声明与行为不符）**：`UNDECLARED_NETWORK_EGRESS`、`UNDECLARED_SHELL_EXEC`、`UNDECLARED_FS_WRITE`(medium,both，仅 `dsh.capabilities` 存在时比对)、`DYNAMIC_CODE_EXEC`(high,both)；客观观察 `outbound-domains` / `child-process` / `fs-write`。
- **install-supply（安装期脚本与供应链）**：`INSTALL_HOOK_DANGEROUS`(high,both)、`INSTALL_HOOK_PRESENT`(medium,daily)、`GIT_SOURCE_UNPINNED`(medium,daily)。
- **dev-selfcheck（仅 `origin === 'local'`）**：`DEV_HARDCODED_LOCAL_PATH`、`DEV_PERSONAL_CONTACT_LEAK`、`DEV_CONSOLE_SECRET_LOG`、`DEV_FILES_SENSITIVE_INCLUDE`(high)、`DEV_MISSING_CAPABILITIES`；`scope: 'dev-selfcheck'`。

### 技能规则（`lib/rules-skill.js`）
- **skill-injection**：`SKILL_HIDDEN_UNICODE`、`SKILL_HTML_COMMENT_DIRECTIVE`、`SKILL_PROMPT_HIJACK`（代码块 + 安全教学语境抗误报）、`SKILL_MARKDOWN_EXFIL`、`SKILL_SENSITIVE_READ_INSTRUCT`。
- **skill-ads**：`SKILL_AFFILIATE_LINK`（忽略 `utm_*`）、`SKILL_COERCIVE_PROMO`；客观观察 `outbound-domains`。
- **skill-script**：`SKILL_SCRIPT_PIPE_EXEC`、`SKILL_SCRIPT_CREDENTIAL_EXFIL`。
- **dev-selfcheck（仅 `isLocalAuthor === true`）**：`DEV_HARDCODED_LOCAL_PATH`。
- **credentials**：`HARDCODED_SECRET`（SKILL.md 与附带脚本，占位符排除）。

## 三、静态红线与自检结果

- `test/packaging.test.js` 全量校验 `lib/` 9 个文件：
  - 0 Agent 工具：无 `@deepseek-ai/dsh-tools` / `schemastery` / `zod` / `typert` / `registerTool` / `ctx.tools`；
  - 0 写盘、0 执行、0 外网、0 会话读取：无 `writeFile` / `writeFileSync` / `appendFile` / `mkdir` / `rmdir` / `unlink` / `rename` / `child_process` / `eval(` / `new Function` / `fetch(` / `http.request` / `https.request` / `sessionQuery` / `listSessions` / `readSession`，无外部 `https://` 或非回环 `http://` 字面量；
  - `package.json` 身份与 capabilities 锁定校验通过（`["fs:read","network:ingress"]`，files 白名单未变）；
  - Cordis 入口契约与 2 条 `kind: 'exact', auth: 'required'` 只读 GET 路由挂载 + 热重载回收验证通过。
- **安检官自扫描自检**（`test/report.test.js`）：按发布包体口径（`package.json` + `lib/` + `client.js`）用自身 `walkPluginFiles` + `analyzePlugin` 扫描 `dsh-safe-check`，结果 **0 条高危 / 中危 findings**，仅保留 `http-routes` 客观观察。
- 抗误报：规则源码中敏感词采用运行期拼接（`W(...)` 片段）与安全正则写法，自扫描零误报；注释遮罩保留行号并跳过字符串/模板；所有输出经递归脱敏，单测断言报告 JSON 不含真实宿主机目录、用户名与完整密钥。

## 四、验证命令与测试输出

命令（PowerShell 7，工作目录 `f:\工作区\dsh-safe-check`）：

```powershell
Get-ChildItem lib -Filter *.js | ForEach-Object { node --check $_.FullName; if ($LASTEXITCODE -ne 0) { exit 1 } }
node --test test/redact.test.js test/walker.test.js test/host.test.js test/http.test.js test/rules-plugin.test.js test/rules-skill.test.js test/report.test.js test/routes.test.js test/packaging.test.js
```

结果：`lib/` 9 个文件 `node --check` 全部退出码 0；后端单测 **41 个用例全部通过（41 pass / 0 fail）**，耗时约 0.28s。

涵盖：脱敏与零路径泄露、遍历预算与软链/测试目录/嵌套 node_modules 跳过、注释遮罩行号 1:1、4 类插件来源与双通道技能发现及脱敏 originDetail、HTTP 围栏（Peer 准入 / requestRejection / admit 401/503/403 / 回环 Host 防 DNS Rebinding / 405 / 无 CORS 通配头）、插件 5 维度规则与误报抑制、技能 4 类别规则与抗误报（`utm_*`、安全教学代码块）、报告汇总排序与零抛出脱敏、路由契约与缓存/400/500 降级、打包红线与 0 工具门禁、安检官自扫描 0 告警。
