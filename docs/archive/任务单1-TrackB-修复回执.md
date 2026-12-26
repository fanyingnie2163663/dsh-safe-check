# 任务单1 · Track B 修复回执

范围：前端主面板、本地预览台、离线预览页、前端单测与文档。
写入白名单：`client.js`、`scripts/dev.cjs`、`docs/ui-preview.html`、`test/client.test.js`、`README.md`、本回执。**未触碰 `lib/*`、`package.json`、`cordis.patch.yml`、`icon.svg`、`scripts/verify.cjs` 及其他 `test/*`。**

## 一、P0：浏览器运行崩溃（4 处致命错）修复

| 问题 | 根因 | 修复 |
| --- | --- | --- |
| `SyntaxError`（引号转义） | `scripts/dev.cjs` 生成的 `querySelector("[data-sc-focus=\"" + focusKey + "\"]")` 在单引号字符串里 `\"` 退化成裸 `"`，注入 HTML 后语法非法 | 改为遍历 `querySelectorAll("[data-sc-focus]")` 比对 `getAttribute`，彻底不再拼引号；迷你 React 与 Mock 引擎整块改用 `String.raw` 模板常量，杜绝二次转义 |
| `ReferenceError: instances is not defined` | 重挂载里游离的 `instances = null;` 指向 `createRoot` 闭包外的未定义变量 | 删除该语句；`createRoot` 返回对象新增 `unmount()`（执行全部已注册 `useEffect` cleanup、清空 DOM 与 hook 实例、释放 `activeRoot`），场景切换/重挂载前先 `root.unmount()`，不再泄漏 `keydown` 监听与旧 fetch |
| `Error: hook outside root` | 注入 `client.js` 的 `ReactStub` 把 `useState` 写死成抛错 | `ReactStub` 的 `useState` / `useEffect` / `useMemo` / `useRef` / `useCallback` 全部经 `hookFromRoot(name)` 代理到当前渲染中的 `activeRoot.React`；渲染开始即绑定 `activeRoot` |
| `window.__safeCheckMockData is not a function` | Mock 引擎把注入的对象当函数调用 | 改为对象索引 `window.__safeCheckMockData[scenario] || window.__safeCheckMockData.standard`；`includeOfficial=1` 时服务端 `buildReport` 与离线引擎都通过 `expandOfficial` 同步展开**官方插件与官方技能** |
| SVG 图标不显示 | `document.createElement('svg'/'path')` 建的是 HTML 元素 | `svg/path/circle/rect/line/polyline/polygon/g/defs/linearGradient/radialGradient/stop/ellipse/text/use/clipPath/mask` 走 `document.createElementNS('http://www.w3.org/2000/svg', tag)`，并补 `stroke-width` 等属性名映射 |
| `slots.register` 覆盖 | 侧栏注册把 `Panel` 覆盖成 Icon | 仅在 `spec && spec.name === 'main'` 时赋值 `Panel` |
| 离线页同步 | 旧 `docs/ui-preview.html` 与预览台不同源 | 用 `buildShellHtml({ offline: true, clientSource })` 重新生成，单测断言与 `scripts/dev.cjs` 输出**逐字节相等** |

## 二、P1：`client.js` 契约对齐、安全加固与交互缺陷

1. **`skipReason` 中文映射**：新增 `skipReasonLabel(reason)`，`official` / `official-default` → 「官方内置组件默认不扫，勾选「含官方组件」后才会体检。」，`self` → 「安检官自身默认跳过。」，已是中文原样透传，其余英文枚举兜底「该组件本次默认未扫描。」，空值「未知原因」。卡片与抽屉两处均已替换，裸英文不再上屏。
2. **`headlineFor()` 口径统一 + 未扫全诚实文案**：不再引用后端 `summary.headline`，统一按前端当前模式 + 已过滤忽略项后的 `summary` 计算，与 4 张统计卡数字一致；`high === 0 && medium === 0 && incomplete.length > 0` 时输出「未发现高危或中危风险，但有 N 个组件未扫全，建议切到「深度」强度复查」，绝不出现「可以安心使用」。
3. **卸载命令防注入**：包名必须匹配 `/^(@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/`，不合法返回 `''`（UI 不展示复制按钮）；profile 匹配 `/^[A-Za-z0-9._-]+$/`，不合法回退 `default`。
4. **导出脱敏补齐**：新增 `ghp_[A-Za-z0-9]{20,}`、`github_pat_[A-Za-z0-9_]{20,}`、`-----BEGIN ... PRIVATE KEY-----` 整块、`Bearer ...`、`?access_token=` / `?key=` 查询参数脱敏。
5. **`report.warnings[]` 与后端错误文案**：首屏驾驶舱下方新增非阻塞提示条 `renderWarnings()`（逐条二次脱敏，最多 5 条）；`renderError()` 优先展示后端 `error.message`（脱敏），再给分类提示与技术详情。
6. **P2 细节**：
   - 技能「插件附带」筛选改为 `(target.source === 'plugin' || Boolean(target.ownerPlugin)) && target.isOfficial !== true && target.isLocalAuthor !== true`；
   - `fresh=1` 粘滞修复：改用 `freshRef`，仅用户点击「重新体检」时置位、请求发出后立即复位，切换强度/官方开关不再永久绕过后端 15s 缓存；
   - `setDismissed` / `setNonce` 全部改函数式更新，忽略名单持久化改由 `useEffect([dismissed])` 承担，规避闭包陈旧；
   - 矮屏/窄屏媒体查询内 `.sc-toast` 改 `position: fixed`；
   - 「已扫插件」卡片说明随 `includeOfficial` 切换（勾选时显示「已包含官方内置组件」）；`declaredCapabilities === null` 显示「未声明 dsh.capabilities。」，空数组显示「已声明空权限清单（dsh.capabilities 为空数组）。」；
   - 抽屉打开时焦点移入关闭按钮（`ref` + `data-sc-focus`），关闭时恢复原焦点（节点仍在则直接 `focus()`，否则按 `data-sc-focus` 回查）。

## 三、验证结果

```
node --check client.js          → 通过
node --check scripts/dev.cjs    → 通过
node --check test/client.test.js→ 通过
node --test test/client.test.js → tests 18 / pass 18 / fail 0
```

新增回归单测（`test/client.test.js`）：

- 预览台 `buildShellHtml({ offline: false })` 与 `docs/ui-preview.html` **每一个 `<script>` 块**用 `new Function(scriptBody)` 校验，零 `SyntaxError`；并断言离线页与 `scripts/dev.cjs` 输出完全同步；
- 浏览器运行期致命错回归：SVG `createElementNS`、`unmount()` 存在且重挂载前调用、hooks 代理齐全、`slots.register` 只认 `main`、无 `instances = null`、无破坏引号的 `querySelector` 拼接、Mock 引擎对象索引 + 官方插件/技能同步展开；
- `includeOfficial=1` 服务端与离线模式都展开官方插件与官方技能（默认仍跳过）；
- `skipReasonLabel('official' / 'official-default' / 'self')` 全中文；
- `headlineFor()` 过滤后与未扫全诚实文案；
- `uninstallCommand` 拦截 `; rm -rf` / 空格 / 管道符 / `&&` / `$( )` / 反引号 / `../` / 换行等恶意包名，非法 profile 回退 `default`；
- `sanitizeExportText` 脱敏 `ghp_` / `github_pat_` / PEM 私钥 / `Bearer` / `?access_token=` / `?key=`。

原有 11 条单测全部保持通过，未做任何削弱。
