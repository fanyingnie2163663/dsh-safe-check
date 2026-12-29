<p align="center">
  <img src="https://raw.githubusercontent.com/fanyingnie2163663/dsh-safe-check/main/assets/logo-128.png" width="88" height="88" alt="轻装 · 安检 Safe Check">
</p>

<h1 align="center">轻装 · 安检（Safe Check）</h1>

<p align="center">
  <b>一键给电脑里已装的 DSH 插件与技能做纯只读安全体检——揪出裸奔本地接口、明文凭据、Skill 提示词注入与暗藏广告，也帮插件新手发版前一键排雷。</b>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-safe-check"><img src="https://img.shields.io/npm/v/dsh-safe-check?color=2563eb&label=npm" alt="npm version"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-2563eb" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20-2563eb" alt="Node >= 20">
  <img src="https://img.shields.io/badge/DSH-0.1.5%2B%20~%200.4.x%2B-2563eb" alt="DSH 0.1.5+ ~ 0.4.x+">
  <img src="https://img.shields.io/badge/Agent%20tools-0-2563eb" alt="0 Agent tools">
  <img src="https://img.shields.io/badge/permissions-read--only-2563eb" alt="Read-only zero disk write">
  <a href="https://github.com/fanyingnie2163663/dsh-safe-check"><img src="https://img.shields.io/github/stars/fanyingnie2163663/dsh-safe-check?style=flat&color=2563eb" alt="GitHub stars"></a>
</p>

<p align="center">
  <a href="https://github.com/fanyingnie2163663/dsh-safe-check"><img src="https://raw.githubusercontent.com/fanyingnie2163663/dsh-safe-check/main/assets/star-badge.svg" alt="求个 Star · 喜欢轻装安检？欢迎点亮"></a>
</p>

<p align="center">
  <a href="#轻装系列三件套">轻装系列三件套</a> ·
  <a href="#10-秒看懂怎么用">10 秒看懂</a> ·
  <a href="#怕误报怕改坏先吃-3-颗定心丸">3 颗定心丸</a> ·
  <a href="#6-大体检维度与双模式">6 大体检维度</a> ·
  <a href="#手把手安装">手把手安装</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="#给你的-agent-看技术评估与安全契约">给 Agent 看的安全契约</a>
</p>

---

## 轻装系列三件套

三款插件各管一件事，**彼此独立安装、互不捆绑**，想用哪个装哪个：

- **轻装 · 插件（[`dsh-plugin-slim`](https://github.com/fanyingnie2163663/dsh-plugin-slim)）**：盘点插件与 Agent 工具的常驻开销、一键可逆休眠、查重与版本兼容排查（翠绿叶）。
- **轻装 · 技能（[`dsh-skill-slim`](https://github.com/fanyingnie2163663/dsh-skill-slim)）**：算清 Skill 常驻目录与按需正文双体积、休眠与触发分析（暮山兰紫；与轻装 · 插件同装可合体）。
- **轻装 · 安检（`dsh-safe-check`，本插件）**：纯只读、零写盘、不联网的安全体检，查裸奔接口、明文凭据、能力不符、Skill 提示词注入与暗藏广告，以及发版前隐私自检（深海警盾蓝，独立运行）。

---

## 10 秒看懂怎么用

装了不少社区插件、Git 直装插件和各种 Skill，心里总犯嘀咕：有没有插件开了本地接口却没锁门？有没有 Skill 在给 AI 偷偷塞提示词注入或返佣广告？或者你自己刚写完一个插件准备开源，怕不小心把本机路径和测试 API Key 打包发出去？

打开 DSH 左侧栏 **「轻装 · 安检」**，无需配置直接出体检单（支持自动跟随 DSH / GitHub 浅色与深色模式）：

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/fanyingnie2163663/dsh-safe-check/main/assets/readme/02-overview-dark.png">
    <img src="https://raw.githubusercontent.com/fanyingnie2163663/dsh-safe-check/main/assets/readme/01-overview-light.png" width="880" alt="轻装 · 安检 Safe Check 首屏总览：0 工具纯只读徽章、日常安检与发版自检双模式、四格统计与大白话风险清单">
  </picture>
</p>

---

## 怕误报、怕改坏？先吃 3 颗定心丸

1. **连写文件权限都不申请，绝不乱动你电脑**：`dsh.capabilities` 只有 `fs:read` 和 `network:ingress`——**零写盘、零 `shell`、零联网、不读聊天记录、0 Agent 工具**。不挂运行时拦截钩子拖慢对话，纯粹当一把照亮底细的手电筒。
2. **真风险告警 vs 客观能力透视严格分开，不制造焦虑**：不玩玄学打分，也不把正常调 `child_process` 或外连域名的工具动辄标红吓人。只有实锤隐患才进告警；外连域名和敏感能力放在可折叠的「客观能力透视（非告警）」里由你知情判断。默认跳过官方核心组件（可勾选「含官方组件」一起核查）。
3. **每条结论都有可核实证据，且强制脱敏**：点开任意卡片就能看到精确 `file:line`、自动打码后的代码片段与处理建议（命中密钥、Webhook、邮箱、手机号与本机绝对路径一律先脱敏再展示，绝不二次泄密）；确认无害的项可点「已知情 · 忽略」（存本机浏览器 `localStorage`，随时可恢复）。

---

## 6 大体检维度与双模式

### 模式一：日常安检（面向所有 DSH 用户）
聚焦社区插件、Git 直装插件与全部已装 Skill：
1. **裸奔本地接口**：检查 `webServer.register` 是否显式关掉鉴权（`auth: 'none' / 'optional' / 'anonymous'`）或全程缺失 `peer`/回环校验；检查自建 HTTP/WebSocket 是否监听 `0.0.0.0` / `::` 或返回 `Access-Control-Allow-Origin: *`。
2. **明文凭据与敏感路径窥探**：揪出硬编码 API Key / Token / 私钥 / 飞书企微钉钉 Slack Webhook、敏感凭据明文落盘、窃取 `.ssh` / `.aws/credentials` / `.npmrc` / 浏览器凭据库，以及全量 `process.env` 配合外发组合。
3. **声明与实际行为不符**：对照 `package.json` 的 `dsh.capabilities` 检查未声明的外部联网、命令执行、写文件行为，以及 `eval` / `new Function` / Base64 解码执行等高危动态手法；同时汇总全部外连域名清单。
4. **高危安装脚本与来源透明**：识别 **官方内置 / npm 社区 / Git 直装 / 本地开发** 4 类来源；检查 `preinstall` / `install` / `postinstall` / `prepare` 中的 `curl` / `powershell` / `bash -c` 等命令，并提醒未锁 commit/tag 的 Git 直装包。
5. **Skill 防提示词注入与暗藏广告**：
   - **显性与隐性注入**：揪出覆盖系统指令/隐瞒用户话术、**肉眼看不见的零宽字符与双向反转符**、**HTML 注释 `<!-- ... -->` 里的隐藏指令**，以及 **Markdown 图片 URL 拼接外带窃密**；
   - **暗藏广告与诱导回答**：抓出强制 AI 每次回答附带推广/加微信/邀请码的指令，以及带返佣/邀请参数（`ref=` / `aff=` / `invite=` / `coupon`）和短链的引流链接（自动忽略无害 `utm_*` 统计标签）；
   - **附带脚本高危命令**：对 `.sh` / `.ps1` / `.py` / `.js` 先做注释遮罩再扫描 `curl | sh`、`Invoke-Expression` 与凭据窃取，避免教学注释误报。

### 模式二：发版自检（面向插件与技能新手作者）
顶栏一键切到 **「发版自检」**，自动聚焦你本机开发的插件（`link:` / `file:` / 指向工作区的软链）与本机自写技能，额外排查上线前最容易社死的坑：
- 源码里写死的本机个人路径（`C:\Users\用户名\`、`/Users/用户名/`、`/home/用户名/`）；
- 遗留的个人邮箱、手机号、Webhook、测试 API Key 或 `console.log(token)`；
- `package.json` 的 `files` 清单误打包 `.env` / `.npmrc` / `.key` / `.log`，或未设 `files` 时根目录存在 `.env`；
- 缺少 `dsh.capabilities` 声明或 HTTP 路由漏掉 DSH 0.3 鉴权围栏。

<p align="center">
  <img src="https://raw.githubusercontent.com/fanyingnie2163663/dsh-safe-check/main/assets/readme/03-dev-selfcheck.png" width="880" alt="轻装 · 安检发版自检模式：聚焦本地开发插件与本机自写技能，揪出误打包 .env、本机路径与个人联系方式泄露">
</p>

### 详情抽屉与脱敏体检单
点击任意风险或组件卡片即可滑出详情抽屉，查看脱敏证据、处理建议、一键复制卸载命令（轻装 · 安检绝不自动执行）以及可折叠的「客观能力透视（非告警）」；顶栏支持一键复制脱敏后的 Markdown 体检单，方便贴给作者排查或发社区审核：

<p align="center">
  <img src="https://raw.githubusercontent.com/fanyingnie2163663/dsh-safe-check/main/assets/readme/04-drawer-detail-dark.png" width="880" alt="轻装 · 安检详情抽屉（深色模式）：精确 file:line 定位、脱敏证据片段、已知情忽略与客观能力透视折叠区">
</p>

---

## 手把手安装

### 方式一：最省事，直接交给你的 DSH Agent
把本仓库链接发给你的 DSH，直接说一句：
> **“帮我评估一下这个插件安不安全，没问题就帮我装上 `dsh-safe-check@0.2.1`。”**

下方准备了专门写给 Agent 看的[安全与技术契约](#给你的-agent-看技术评估与安全契约)，它核验完就能帮你装好。

### 方式二：自己复制粘贴（30 秒）
1. 打开终端（Windows 搜 **PowerShell**，macOS 打开 **终端**）；
2. 执行下面这行（桌面端用 `desktop`，纯 Web 版把 `desktop` 改成 `web`）：

   ```sh
   dsh plugin --profile desktop add dsh-safe-check@0.2.1
   ```

3. 刷新或重启一次 DSH，点击左侧栏 **「轻装 · 安检」** 即可直接使用，零配置。

---

## 常见问题

<details>
<summary>轻装 · 安检会帮我自动卸载或拦截恶意插件吗？</summary>

不会。轻装 · 安检坚持 **100% 纯只读、零写盘权限**，不改你的配置文件、也不挂运行时拦截钩子。发现高危插件时，抽屉里会给出已做字符安全校验的卸载命令供你一键复制执行，或者你可以直接在 DSH 插件页停用。

</details>

<details>
<summary>为什么有些正经插件被提示「外连域名」或「调用终端」？</summary>

请注意区分卡片里的 **「风险清单」** 与底部折叠的 **「客观能力透视（非告警）」**：只要插件在 `dsh.capabilities` 里如实声明了权限，它的外连域名、文件写入或终端调用只会作为中性客观事实列在「能力透视」里帮你知情，**不会**计入高危或中危告警。

</details>

<details>
<summary>某些插件我确认安全，怎么不再被反复提醒？</summary>

打开该插件/技能的详情抽屉，在对应风险条点 **「已知情 · 忽略」** 即可。忽略名单仅存在你的浏览器 `localStorage`（`dsh-safe-check:dismissed:v1`），不写磁盘文件；随时可以在 **「已忽略」** 页签单条或全部恢复。

</details>

<details>
<summary>为什么提示「未扫全」？</summary>

为了防止超大插件或畸形目录拖慢 DSH，静态扫描设有硬上限（标准档：单插件 300 文件 / 3 MB / 单文件 512 KB / 2.5 秒；深度档：1500 文件 / 12 MB / 单文件 1.5 MB / 5 秒）。触达上限时轻装 · 安检绝不冒充「可以安心使用」，而是诚实标出未扫全，方便你切到「深度」档复查。

</details>

<details>
<summary>彻底卸载怎么操作？</summary>

终端执行 `dsh plugin --profile desktop remove dsh-safe-check`（Web 版将 `desktop` 改为 `web`），刷新或重启 DSH 即可。本插件不落盘任何数据文件，卸载零残留。

</details>

---

## 给你的 Agent 看：技术评估与安全契约

> 本节面向帮用户做安装评估、安全审计或排错的 Agent / 开发者，所有约束均与源码及单测严格对齐。

| 维度 | 确定性承诺 |
| :--- | :--- |
| **0 Agent 工具 & 零上下文负担** | `inject: []`，绝不导入 `@deepseek-ai/dsh-tools` / `@deepseek-ai/schemastery` / `zod` / `typert`，绝不调用 `tools.register` / `ctx.tools`，不增加模型每轮上下文 token 开销。 |
| **极致最小权限（零写盘 / 零执行 / 零联网）** | `dsh.capabilities` 严格锁定为 `["fs:read", "network:ingress"]`；单一运行时依赖仅 `yaml`（用于解析 `cordis.patch.yml`）。`lib/` 导入受白名单单测锁定（仅 `node:fs`、`node:fs/promises`、`node:os`、`node:path`、`node:crypto`、`yaml` 与相对路径），无任何写盘 API、`child_process`、`eval`/`new Function`、外网请求或 `sessionQuery` 会话读取。 |
| **静态只读与防逃逸上限** | 纯静态文本读取，绝不执行或导入被扫插件/脚本。`packageSegments` 拒绝路径穿越；允许 pnpm 插件根目录软链，拒绝包内子软链并通过 `realpath` 校验防止 NTFS Junction / TOCTOU 越界；支持带正则字面量与模板插值追踪的 `maskJsComments` 及脚本 `#` 注释遮罩；单插件与技能扫描均受文件数、单文件、总字节、目录项与软超时硬上限约束。 |
| **DSH 0.3 实战级 HTTP 围栏** | 仅暴露 2 条纯只读 `GET` 路由（`/api/safe-check/health`、`/api/safe-check/report`），注册声明 `kind: 'exact', auth: 'required'`；优先认 DSH 0.3+ WebServer 已准入 `Peer`（校验 `isAdmittedPeer`），旧宿主回退 `connection.requestRejection` → `connection.admit`（同步校验返回 `peer`）；无宿主确认时仅放行回环 socket 且强制校验回环 `Host` 头防 DNS Rebinding。非 GET 统一返回 `405 METHOD_NOT_ALLOWED` + `Allow: GET`；固定响应头 `cache-control: no-store`、`referrer-policy: no-referrer`、`x-content-type-options: nosniff`，**无任何 CORS 通配头**。 |
| **脱敏与零路径泄露** | `file` 字段一律相对 POSIX 路径；所有 `excerpt`、`evidence`、`originDetail`、`warnings` 与错误 `detail` 均经脱敏处理（密钥、私钥头、Webhook、邮箱、手机号、Windows 正反斜杠/UNC/`file://`/POSIX 绝对路径），前端 Markdown 导出再做二次脱敏；卸载命令经严格包名与 profile 字符白名单校验防命令注入。 |
| **兼容与实测证据** | `engines.node >= 20.0.0`，`engines.dsh: ">=0.1.5-alpha.1"`（不封死上限，依靠运行期按需探测与优雅降级保护宽兼容 DSH `0.1.5+ ~ 0.4.x+`），附带 DSH 0.4 原生中英文展示元数据（`locale/en.json`、`locale/zh.json`）与 `icon: "./icon.svg"`。已通过 `node scripts/verify.cjs`（23 语法 / **90 单测全绿**，含轻装 · 安检自扫描自身 0 误报）、`npm pack` 精确 **17 文件**、隔离 `$DSH_HOME` 下 **DSH `0.4.0-rc.1` 无头真机 19/19 项冒烟**，以及固定视口容器真实浏览器浅/深色实渲染验收（0 控制台报错）。 |

<details>
<summary>展开查看：本地预览台与验证命令（无需安装 DSH）</summary>

```sh
pnpm install
# 启动本地全内存 Mock 预览台（默认 http://127.0.0.1:4321，支持 --port）
npm run dev
# 全量语法检查 + 90 项单元测试
npm run verify
# 隔离临时 $DSH_HOME 下的 DSH 无头真机冒烟（绝不触碰真实 ~/.dsh）
node scripts/smoke-dsh.mjs --require-dsh
```

也可直接双击打开仓库内 `docs/ui-preview.html` 离线体验 6 种预设场景与浅/深色切换。

</details>

---

## 诚实边界 & License

- **静态扫描边界**：轻装 · 安检只读取本机源码与技能文件，无法捕捉运行期从远程动态拉取执行的恶意逻辑，也无法替代操作系统沙箱；高危告警需要你结合插件来源与用途人工确认。
- 问题与误报反馈欢迎提交至 [GitHub Issues](https://github.com/fanyingnie2163663/dsh-safe-check/issues)（请勿附带真实密钥或隐私路径）。
- 本项目基于 [MIT](./LICENSE) 协议开源。
