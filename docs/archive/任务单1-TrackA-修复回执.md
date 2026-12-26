# 任务单 1 · Track A 修复回执

## 修复范围（仅白名单文件）
- `lib/redact.js`：补齐 file:/// URI、UNC 路径、Windows 正反斜杠用户路径与绝对路径、POSIX 绝对路径根（/app /srv /data 等）与前置边界；`git@` 邮箱跳过；补齐 AIza / npm_ / PGP 私钥头脱敏。
- `lib/report.js`：`deepSanitize` 跳过 fingerprint/id/ruleId/status/origin/source/generatedAt/category/scope/severity/outboundDomains/declaredCapabilities/observedCapabilities；`file` 字段仅规范化校验为干净相对 POSIX 路径，不再误伤 `lib/tmp/foo.js`；`virtual` 技能来源纳入允许列表。
- `lib/index.js`：通过 `captureLiveService` 用 `ctx.inject` 捕获 skills/pluginManager/pluginInventory/loader/connection 并在 dispose 释放；`liveCtx.get` 优先 live 再回退 scope/parent；`adapterOptionsFrom` 增加 `hostDir`；版本从 `../package.json` 动态读取（失败回退 0.1.0）；cleanupScope 使用 Set 去重并兼容 dispose/unregister/remove；挂载失败与 webServer 缺失输出脱敏告警（logger.warn 降级 console.warn）。
- `lib/http.js`：`JSON_HEADERS` 增加 `x-content-type-options: nosniff`；isAdmittedPeer 拒绝 Date/RegExp/数组/非 plain-ish、aborted signal 与非对象 principal（兼容宿主准入对象）；`connection.admit` 的 peer 必须过 isAdmittedPeer；`requestRejection` 将 undefined/null/false 视为未拒绝，数字或 `status`/`statusCode`/`rejection` 对象保留 401/503/403；405 附带 `allow: GET` 且 detail 经 sanitizeDiagnosticText 清洗。
- `lib/walker.js`：maskJsComments 支持正则字面量（`\\.` 转义与 `[...]` 字符类）及模板字符串 `${...}` 花括号嵌套追踪；读取 package.json 前剥离 UTF-8 BOM；walkPluginFiles/walkSkillFiles/listScriptFiles 对候选做 realpath 根内校验（io 无 realpath 时优雅跳过）；walkSkillFiles 支持 options.maxDepth/maxFiles/maxSingleFileBytes（默认 4/100/512KB）。
- `lib/host.js`：使用 `yaml` 的 parse 解析 cordis.patch.yml 的 insert 列表与顶层行；skills.list 缺少来源默认 `virtual` 且 isOfficial=false（仅 bundled 或 @deepseek-ai/ 归属为官方）；rowsFromService 异步/Map/Set/数组归一，loader 仅 tryGet 一次；缓存 dshVersion 与 profilePath；Windows 路径去重 toLowerCase；hostDir 未知时 symlinkIsLocal 更保守、官方包名校验走 packageSegments；技能根自身可软链、内部软链仍跳过。
- `lib/rules-plugin.js`：SENSITIVE_PATH_ACCESS 裸 Cookies 需浏览器凭据语境或分隔符后 `/Cookies`；PLAINTEXT_SECRET_WRITE 仅真实写调用（writeFile/appendFile/createWriteStream），rm/rename/unlink 等需 fs 导入或 fs. 前缀才计入 fs:write；Webhook 正则改为无嵌套回溯的锚定主机模式；UNDECLARED_NETWORK_EGRESS 要求网络调用与外部域名邻近/变量引用共现，文档 URL + 回环 fetch 不再误报（域名仍列 observations）；HTTP_ROUTE_NO_FENCE_HINT 改为逐 register 调用点窗口并收紧围栏提示词；PLACEHOLDER_HINT 仅检查命中值及 ±40 字符。
- `lib/rules-skill.js`：脚本按扩展名做注释遮罩（js/mjs/cjs 用 maskJsComments，sh/py/ps1 用 # 遮罩）；SKILL_SENSITIVE_READ_INSTRUCT 支持 process.env 并修正多空行分段行号；SKILL_SCRIPT_CREDENTIAL_EXFIL 接入占位符排除，同行已命中 HARDCODED_SECRET 时不重复报；DEV_HARDCODED_LOCAL_PATH 补 /home/；移除无用 EMAIL_PATTERN。
- `lib/routes.js`：同 cacheKey 的并发 /report 请求合并为一次 in-flight 扫描。
- 测试：补齐以上所有回归用例；packaging 增加 lib 导入白名单与写盘 API 检查并适配实时服务捕获；保留自身 0 误报自检。

## 验证结果
- 语法检查：`Get-ChildItem lib -Filter *.js | ForEach-Object { node --check $_.FullName }` 全部通过。
- 单元测试：`node --test test/redact.test.js test/walker.test.js test/host.test.js test/http.test.js test/rules-plugin.test.js test/rules-skill.test.js test/report.test.js test/routes.test.js test/packaging.test.js` 通过：55 tests / 55 pass / 0 fail（含 dsh-safe-check 自检自身 0 高危/中危误报）。
