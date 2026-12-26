# 安检官（`dsh-safe-check`）交接与架构摘要（HANDOFF）

- 当前版本：`v0.1.0`（MVP 首版已验收就绪，尚未 `git commit` / `npm publish`）
- 仓库位置：`f:\工作区\dsh-safe-check`
- 定位：独立品牌的 DSH `0.1.5+ ~ 0.3.x` 纯只读安全体检插件，不与其他插件联动。

## 一、核心红线与能力清单
- **0 Agent 工具**：`inject = []`，不导入任何 Agent Tool SDK，不调用 `tools.register`。
- **100% 纯只读零写盘**：`dsh.capabilities = ["fs:read", "network:ingress"]`（无 `fs:write`、无 `shell`、无 `network:egress`、无 `sessions:read`）；「已知情 · 忽略」与偏好全存浏览器 `localStorage`（`dsh-safe-check:dismissed:v1` / `dsh-safe-check:prefs:v1`）。
- **2 条纯只读 GET 路由**：`/api/safe-check/health`、`/api/safe-check/report`（DSH 0.3 `auth: 'required'` + `Peer` 准入 → `requestRejection` → `admit` → 回环 + `isLoopbackHost` 防 DNS Rebinding；非 GET 统一 `405` + `Allow: GET`；`no-store` + `nosniff` + 无 CORS 通配头）。
- **6 大体检维度 & 双场景视图**：
  1. 裸奔本地 HTTP 接口（`HTTP_AUTH_DISABLED`、`HTTP_SERVER_WILDCARD_BIND`、`HTTP_CORS_WILDCARD`、`HTTP_ROUTE_NO_FENCE_HINT`）；
  2. 明文凭据与敏感路径窥探（强制脱敏，绝不回显完整凭据或本机真实路径）；
  3. 能力声明与实际行为不符 + 动态执行（真告警与客观能力透视严格分离）；
  4. 高危安装脚本与 4 类供应链来源（官方 / npm 社区 / Git 直装 / 本地开发）；
  5. 新手发版自检（`发版自检` 模式聚焦本地开发插件与本机自写技能，检查本机路径、个人联系信息、调试密钥日志、`files` 误打包 `.env`、权限漏声明）；
  6. Skill 防提示词注入（含零宽/双向隐藏字符、HTML 注释暗桩、Markdown 图片外带窃密）、暗藏返佣广告/强制推广与附带脚本高危命令。

## 二、已实测验证记录（2026-12-26）
- **语法与单元测试**：`node scripts/verify.cjs` — 23/23 文件语法通过，**73/73 单测全绿**（含 `dsh-safe-check` 自扫描自身 0 高危/中危误报、`lib/` 导入白名单、预览台 `<script>` 语法全检）。
- **发布包白名单**：`npm pack --dry-run` — 精确 **15 个文件（65.2 kB）**，无 `docs/`、`scripts/`、`test/`、`.scratch/`。
- **隔离 `$DSH_HOME` 无头真机冒烟**：`node scripts/smoke-dsh.mjs --require-dsh` — **18/18 项通过**（真实安装 tarball 到隔离 DSH 0.3 profile、未授权 401 拦截、鉴权 200、POST 405、非法参数 400、真实扫描 271 插件 + 7 技能、检出注入/返佣/脚本高危技能、全文零本机路径泄露、干净卸载）。
- **真实浏览器固定视口容器实渲染验收**：`node scripts/dev.cjs --port 4321` — 0 控制台报错，浅/深色主题对比度、徽章文案、双模式切换、抽屉与 `localStorage` 持久化恢复、401 报错态、窄屏（`680x860`）滚轮滚动全部实测通过。

## 三、尚未验证的真机盲区（诚实边界）
- 尚未在用户日常真实 Electron DSH 桌面端侧栏中本地加载看一眼真实侧栏图标与宿主深/浅主题 CSS 变量联动效果（推荐先用 `dsh plugin --profile desktop add <本地路径或tarball>` 本地看一眼，再拍板 `git commit` 与对外发版）。
- 历史过程文档（规格书、Track A/B 回执与修复回执、Track C 审计报告）均已归档至 `docs/archive/`。
