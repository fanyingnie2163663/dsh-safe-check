# Changelog

## 0.2.1 (2026-12-29)

### 品牌同步与求星标配（保持 0 工具、零写盘、完全不联网）
- **归入「轻装系列」同家族（保持独立侧栏、不做合体槽位）**：
  - 面板侧栏、顶栏、提示文案、导出体检单、`package.json` 简介、`locale/zh.json` 与 `icon.svg` 统一为 **「轻装 · 安检（Safe Check）」**（英文元数据保持 `Safe Check`）；
  - `README.md` 新增「轻装系列三件套」说明，并与 `dsh-plugin-slim`、`dsh-skill-slim` 双向建立文档互链。
- **轻装系列顶栏标配（纯静默零联网版）**：
  - 顶栏右侧新增深海警盾蓝 × 暖金 **「求个 Star」5 层协调流光胶囊**（`@property --sc-beam` 绕沿单轮廓流光 + 呼吸渐变内芯 + 周期玻璃扫光 + 20×20 双层星标与清透暖金光晕 + 3 枚错相闪烁并悬停向外绽放的 4 角星芒），悬停/聚焦丝滑横向滑出 `· 喜欢轻装安检？欢迎点亮`；
  - 紧邻配对 **「反馈」** 按钮（指向本仓 GitHub Issues），悬停/聚焦滑出 `· 提个 Issue`；通过结构化断点保证各视口（1600+/1280/688px）展开零跳行抖动，完整支持浅/深色（含 DSH 0.4 `body[data-ds-dark-theme]` / `data-ds-theme-source="light"`）与 `prefers-reduced-motion: reduce` 静态降级；全程纯 `<a href>` 外链、零网络请求、零写盘。
  - 新增 `assets/star-badge.svg`（284×42 深海警盾蓝 × 暖金动效 SVG 徽章，不打入 npm 包，保持包体精确 17 文件）并接入 `README.md` 顶部；离线预览页 `docs/ui-preview.html` 与 `scripts/dev.cjs` 字节级同步。

## 0.2.0 (2026-12-27)

### 适配与新增（DSH 0.4 全量适配，向下兼容 0.1.5+ ~ 0.3.x）
- **宽兼容版本策略**：`engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh"]` 放宽为 `>=0.1.5-alpha.1`（不封死上限），全靠运行期按需探测与优雅降级保护，避免被 DSH 0.4+ 静态版本兼容门禁误拦截。
- **DSH 0.4 插件管理页原生元数据**：新增 `package.json` `icon: "./icon.svg"` 与 `locale/en.json`、`locale/zh.json`（导出 `./locale/*.json`），在 DSH 0.4 插件列表直接展示中文名「安检官 · Safe Check」、简介与盾牌图标。
- **后端宿主适配升级**：
  - 动态探测 `ctx.profileContext`（支持 Cordis 晚注入/热重载，实时读取 `dir`、`name`、`runtimeVersion`、`home`、`cwd`）与 `DSH_AGENTS_HOME` 环境变量，旧版 DSH 自动降级；
  - 适配 DSH 0.4 `pluginInventory.list()` 新快照结构（`entries`/`agentPresets`/`moduleName`/`entryId`）及 `pluginManager.listBundles()`（自动跳过未安装目录推荐项并忽略 `cordis:` 内部行）；
  - 适配 DSH 0.4 Skill 发现：新增根目录单文件 `.md` 技能只读安全扫描（`walkSingleSkillFile`，防软链与目录逃逸）、`user-dsh` 跳过 `.system`、`resourceBase`（含远程执行宿主安全拦截与相对路径校验）及 `path` 为 `SKILL.md` 文件路径的自动归一；
  - 裸奔本地接口规则新增检出 DSH 0.4 显式关闭鉴权写法 `auth: 'anonymous'`。
- **前端 DSH 0.4 主题与窗口安全区适配**：
  - 同步响应 DSH 0.4 `body[data-ds-dark-theme]` 深色属性与 `html[data-ds-theme-source="light"]` 显式浅色标记，承接 `--dsw-alias-*` / `--ds-font-family-code` 语义 token，同时保持独立深海警盾蓝品牌色；
  - 新增 macOS 隐藏标题栏（`--dsh-frame-top-clearance`）与侧栏收起/抽屉（`--dsh-frame-leading-clearance`）安全区避让；同步更新本地与离线预览台。

## 0.1.0 (2026-12-26)

### 新增
- 首个独立品牌版本 **安检官（`dsh-safe-check`）**：0 Agent 工具、100% 纯只读零写盘（`["fs:read", "network:ingress"]`）、不联网、不读会话，宽兼容 DSH `0.1.5+ ~ 0.3.x`。
- 6 大静态体检维度：裸奔本地 HTTP 接口、明文凭据与敏感路径窥探、能力声明与行为不符及外连域名透视、安装脚本与 4 类来源识别（官方/npm/Git 直装/本地开发）、新手发版自检、Skill 防提示词注入与暗藏返佣/推广广告检测。
- 零构建 ES2020 深海警盾蓝主面板（`client.js`）：支持「日常安检 / 发版自检」双模式、标准/深度两档、含官方组件开关、详情抽屉与「客观能力透视（非告警）」折叠区、`localStorage` 忽略名单持久化、一键复制脱敏 Markdown 体检单。
- 本地全内存 Mock 预览台（`scripts/dev.cjs`）、离线预览页（`docs/ui-preview.html`）、语法+单测门禁（`scripts/verify.cjs`，73 项单测）与隔离 `$DSH_HOME` 无头 DSH 0.3 冒烟脚本（`scripts/smoke-dsh.mjs`，18 项检查）。
