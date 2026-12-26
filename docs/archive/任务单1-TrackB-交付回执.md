# 任务单 1 · Track B 交付回执

## 一、改动清单（严格在白名单内）

| 文件 | 状态 | 说明 |
| --- | --- | --- |
| client.js | 新建 | 纯 ES2020 IIFE 零构建主面板：独立品牌深海警盾蓝、双场景模式、驾驶舱、4 页签、详情抽屉、忽略名单、Markdown 导出、HTTP 错误态、Esc / focus-visible 无障碍 |
| scripts/dev.cjs | 新建 | 零依赖本地 Mock 预览台：127.0.0.1:4321（--port）、6 场景切换、浅/深主题、固定视口高度宿主容器、GET /api/safe-check/report 与 /health |
| docs/ui-preview.html | 新建 | 由 scripts/dev.cjs 的 buildShellHtml({ offline: true }) 生成，可离线打开，内联同款 Mock 引擎与真实 client.js |
| test/client.test.js | 新建 | node:test + node:vm 前端单测，11 个用例 |
| README.md | 新建 | 大白话文档 + 给 Agent 看的安全契约 |
| docs/任务单1-TrackB-交付回执.md | 新建 | 本回执 |

未触碰任何白名单外文件（package.json、cordis.patch.yml、icon.svg、lib/*、scripts/verify.cjs、其他 test/*、规格书均未修改）。

## 二、关键设计落实

1. 独立品牌、零跨插件联动：PANEL_ID = safe-check，侧栏 sidebar.panellist（order 24，标签「安检官」）+ main 槽；通过 window.__ModuleLoader__.load({ id: 'dsh-safe-check', factory }) 注册；源码中不存在任何其他插件槽位或推荐横幅（单测已断言）。
2. 真实宿主容器约束：.sc-root 为 display:flex;flex-direction:column;width:100%;height:100%;min-height:100%;max-height:100%;overflow:hidden；.sc-top 为 flex:0 0 auto；.sc-body 为 flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain；@media (max-height:580px),(max-width:720px) 退化为整页可滚动。预览台与离线预览页均用 height:100vh + flex:1;min-height:0;overflow:hidden 的主面板槽 1:1 复刻。
3. 双场景：日常安检只看 scope 为 daily / both；发版自检只看 origin === 'local' 插件与 isLocalAuthor === true 技能，并展示全部 scope（含 dev-selfcheck）。
4. 顶栏：0 工具 · 纯只读 胶囊、标准/深度强度、含官方组件、重新体检、导出脱敏体检单（剪贴板 + 成功/失败反馈）。
5. 详情抽屉：大白话说明、file:line、脱敏片段、处理建议、已知情 · 忽略、一键复制卸载命令（dsh plugin --profile <profile> remove <pkg>，绝不自动执行）、可折叠「客观能力透视（非告警）」。
6. 持久化：dsh-safe-check:dismissed:v1 与 dsh-safe-check:prefs:v1，损坏 / 旧结构 / 抛错一律安全降级为空态。
7. 测试钩子：仅当 window.__SAFE_CHECK_TESTING__ === true 时挂载冻结的 window.__safeCheckTestExports，默认环境零全局污染（单测已断言 window 上只有 __ModuleLoader__）。

## 三、预览台启动方式

    node scripts/dev.cjs            # 默认 http://127.0.0.1:4321
    node scripts/dev.cjs --port 4500

或直接用浏览器离线打开 docs/ui-preview.html。

## 四、验证结果（本机实际执行）

    node --check client.js scripts/dev.cjs test/client.test.js   → 通过（退出码 0）
    node --test test/client.test.js                              → 11 pass / 0 fail

单测覆盖：零全局污染、主题令牌冻结、布局 CSS 契约、双模式过滤、风险排序与忽略降级、筛选与搜索、忽略名单读写与坏数据降级、Markdown 导出二次脱敏、HTTP 错误分类（401/403/503/400/404/网络失败）、槽位注册、卸载命令与位置格式化。

## 五、验证过程中修复的真实缺陷

- 卸载命令在 profile 名为空字符串时产生双空格，已改为回退到 default。
- formatLocation 在文件名为空字符串时返回空串，已改为回退到「（未知文件）」。
- 导出脱敏顺序调整：先整体抹掉 Windows 绝对路径，再处理 /Users/ 与 /home/，避免残留片段。

## 六、尚未验证（需指挥塔 / 真机环节）

- 未在真实浏览器中人工核验浅色 / 深色主题、首屏、抽屉、忽略恢复、导出与控制台报错（预览台与离线预览页已就绪，待人工打开）。
- 未跑 scripts/verify.cjs、test/packaging.test.js、npm pack --dry-run（属 Track A 与终审范围）。
- 未做 DSH 0.3 无头真机冒烟。
