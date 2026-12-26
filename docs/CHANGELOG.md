# Changelog

## 0.1.0 (2026-12-26)

### 新增
- 首个独立品牌版本 **安检官（`dsh-safe-check`）**：0 Agent 工具、100% 纯只读零写盘（`["fs:read", "network:ingress"]`）、不联网、不读会话，宽兼容 DSH `0.1.5+ ~ 0.3.x`。
- 6 大静态体检维度：裸奔本地 HTTP 接口、明文凭据与敏感路径窥探、能力声明与行为不符及外连域名透视、安装脚本与 4 类来源识别（官方/npm/Git 直装/本地开发）、新手发版自检、Skill 防提示词注入与暗藏返佣/推广广告检测。
- 零构建 ES2020 深海警盾蓝主面板（`client.js`）：支持「日常安检 / 发版自检」双模式、标准/深度两档、含官方组件开关、详情抽屉与「客观能力透视（非告警）」折叠区、`localStorage` 忽略名单持久化、一键复制脱敏 Markdown 体检单。
- 本地全内存 Mock 预览台（`scripts/dev.cjs`）、离线预览页（`docs/ui-preview.html`）、语法+单测门禁（`scripts/verify.cjs`，73 项单测）与隔离 `$DSH_HOME` 无头 DSH 0.3 冒烟脚本（`scripts/smoke-dsh.mjs`，18 项检查）。
