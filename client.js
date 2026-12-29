(function () {
  'use strict'

  var PANEL_ID = 'safe-check'
  var REPO_URL = 'https://github.com/fanyingnie2163663/dsh-safe-check'
  var ISSUES_URL = REPO_URL + '/issues'
  var STYLE_MARKER = 'data-safe-check-style'
  var API_REPORT = 'api/safe-check/report'
  var API_HEALTH = 'api/safe-check/health'
  var SLOT_PANEL_LIST = 'sidebar.panellist'
  var SLOT_MAIN = 'main'
  var DISMISSED_KEY = 'dsh-safe-check:dismissed:v1'
  var PREFS_KEY = 'dsh-safe-check:prefs:v1'
  var SEARCH_DEBOUNCE_MS = 140
  var BT = String.fromCharCode(96)

  var MODES = [
    { id: 'daily', label: '日常安检', hint: '看社区 / Git 插件与全部已扫技能的风险' },
    { id: 'dev-selfcheck', label: '发版自检', hint: '只看你本机开发的插件与自写技能的发版排雷项' },
  ]
  var TABS = [
    { id: 'risks', label: '风险总览' },
    { id: 'plugins', label: '已装插件' },
    { id: 'skills', label: '已装技能' },
    { id: 'dismissed', label: '已忽略' },
  ]
  var PLUGIN_SOURCES = [
    { id: 'all', label: '全部来源' },
    { id: 'local', label: '本地开发' },
    { id: 'git', label: 'Git 直装' },
    { id: 'community', label: 'npm 社区' },
    { id: 'official', label: '官方内置' },
  ]
  var SKILL_SOURCES = [
    { id: 'all', label: '全部来源' },
    { id: 'local-author', label: '本地自写' },
    { id: 'plugin', label: '插件附带' },
    { id: 'official', label: '官方内置' },
  ]
  var STATUS_FILTERS = [
    { id: 'all', label: '全部状态' },
    { id: 'high', label: '高危' },
    { id: 'medium', label: '中危' },
    { id: 'incomplete', label: '未扫全' },
    { id: 'clean', label: '通过' },
    { id: 'skipped', label: '已跳过' },
  ]

  /* 独立品牌：深海警盾蓝（Cobalt Blue）。--sc-accent / --sc-focus 绝不继承宿主主色。 */
  var THEME_VARS = {
    light: {
      bg: '#f6f8fb', card: '#ffffff', soft: '#eef2f9', text: '#0f172a', text2: '#475569', text3: '#64748b',
      border: '#dbe2ee', hair: '#e6ebf4', accent: '#2563eb', accent2: '#1d4ed8', onaccent: '#ffffff', focus: '#2563eb',
      brandtint: 'rgba(37,99,235,.10)', brandline: 'rgba(37,99,235,.30)',
      success: '#166534', successbg: '#ecfdf3', warn: '#9a5a08', warnbg: '#fff6e5', warnline: '#eed8ae',
      danger: '#b42318', dangerbg: '#fef3f2', info: '#1d4ed8', infobg: '#eef4ff',
    },
    dark: {
      bg: '#0d1117', card: '#161b22', soft: '#1c2430', text: '#e6edf3', text2: '#a9b6c6', text3: '#8b98a8',
      border: '#2b3441', hair: '#232b36', accent: '#60a5fa', accent2: '#93c5fd', onaccent: '#0b1220', focus: '#93c5fd',
      brandtint: 'rgba(96,165,250,.14)', brandline: 'rgba(96,165,250,.34)',
      success: '#7ee2a8', successbg: '#12241c', warn: '#f2c47c', warnbg: '#2c2416', warnline: '#5f4a26',
      danger: '#ff9b92', dangerbg: '#331c1b', info: '#93c5fd', infobg: '#16223a',
    },
  }

  function themeVarsText(theme) {
    return Object.keys(THEME_VARS[theme]).map(function (key) { return '--sc-f-' + key + ':' + THEME_VARS[theme][key] }).join(';')
  }

  var ALIAS_VARS = '--sc-bg:var(--bg-primary,var(--dsw-alias-bg-base,var(--sc-f-bg)));--sc-card:var(--bg-secondary,var(--dsw-alias-bg-layer-2,var(--sc-f-card)));--sc-soft:var(--bg-tertiary,var(--dsw-alias-card-fill,var(--sc-f-soft)));--sc-text:var(--text-primary,var(--dsw-alias-label-primary,var(--sc-f-text)));--sc-text2:var(--text-secondary,var(--dsw-alias-label-secondary,var(--sc-f-text2)));--sc-text3:var(--text-tertiary,var(--dsw-alias-label-tertiary,var(--sc-f-text3)));--sc-border:var(--border-color,var(--dsw-alias-border-l2,var(--sc-f-border)));--sc-hair:var(--dsw-alias-border-l1,var(--sc-f-hair));--sc-accent:var(--sc-f-accent);--sc-focus:var(--sc-f-focus)'

  var STAR_DARK_ROOTS = [':root[data-theme="dark"] .sc-root', ':root.dark .sc-root', 'body[data-ds-dark-theme] .sc-root', '.sc-root[data-theme="dark"]']
  var STAR_DARK_MEDIA = ':root:not([data-theme="light"]):not(.light):not([data-ds-theme-source="light"]) .sc-root'
  /* 深色四套宿主选择器逐个完整展开（DSH 0.1.5+ ~ 0.4 向下兼容），保证旧断言的完整选择器串可匹配。 */
  function starDark(selector, body) {
    return STAR_DARK_ROOTS.map(function (root) { return root + ' ' + selector }).join(',') + '{' + body + '}'
  }

  var STYLE_TEXT = [
    '.sc-root{' + themeVarsText('light') + ';' + ALIAS_VARS + '}',
    ':root[data-theme="dark"] .sc-root,:root.dark .sc-root,body[data-ds-dark-theme] .sc-root,.sc-root[data-theme="dark"]{' + themeVarsText('dark') + '}',
    '@media(prefers-color-scheme:dark){:root:not([data-theme="light"]):not(.light):not([data-ds-theme-source="light"]) .sc-root{' + themeVarsText('dark') + '}}',
    /* 真实宿主容器约束：主面板区是固定视口高度的 flex 容器，绝不允许内容把外层撑高后被裁切。 */
    '.sc-root{display:flex;flex-direction:column;width:100%;height:100%;min-height:100%;max-height:100%;overflow:hidden;position:relative;box-sizing:border-box;margin:0;padding:0;color:var(--sc-text);background:var(--sc-bg);font:13px/1.55 var(--font-family,var(--dsw-font-family,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif))}',
    '.sc-top{flex:0 0 auto;border-bottom:1px solid var(--sc-hair);background:var(--sc-bg)}',
    '.sc-topinner{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:11px 18px}',
    /* DSH 0.4 窗口安全区避让：macOS 隐藏标题栏顶距 + 侧栏收起/抽屉模式左距；变量未定义时默认布局零变化。 */
    'html[data-platform="darwin"] .sc-top{padding-top:var(--dsh-frame-top-clearance,0px)}',
    'html[data-platform="darwin"] .sc-drawerhead{padding-top:calc(14px + var(--dsh-frame-top-clearance,0px))}',
    'html[data-platform="darwin"] [data-sidebar-collapsed] .sc-topinner,[data-sidebar-drawer] .sc-topinner{padding-inline-start:calc(18px + var(--dsh-frame-leading-clearance,0px))}',
    '.sc-body{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain}',
    '.sc-bodyinner{display:flex;flex-direction:column;gap:13px;max-width:1120px;margin:0 auto;padding:16px 18px 30px}',
    '@media (max-height:580px),(max-width:720px){.sc-root{height:100%;min-height:100%;max-height:100%;overflow-y:auto;overflow-x:hidden}.sc-root > .sc-body{flex:0 0 auto;overflow:visible}.sc-drawer{position:fixed}.sc-toast{position:fixed}}',
    '.sc-root *{box-sizing:border-box}.sc-root button,.sc-root input{font:inherit}.sc-root button{cursor:pointer}.sc-root button:disabled{cursor:not-allowed;opacity:.55}',
    '.sc-root button:focus-visible,.sc-root input:focus-visible,.sc-root summary:focus-visible,.sc-root [tabindex]:focus-visible{outline:2px solid var(--sc-focus);outline-offset:2px}',
    '.sc-brand{display:flex;align-items:center;gap:10px;min-width:0}.sc-brandmark{display:grid;place-items:center;width:32px;height:32px;flex:0 0 32px;border:1px solid var(--sc-f-brandline);border-radius:10px;color:var(--sc-accent);background:var(--sc-f-brandtint)}',
    '.sc-title{margin:0;font-size:16px;line-height:1.3;letter-spacing:.02em}.sc-sub{margin:1px 0 0;color:var(--sc-text2);font-size:12px}',
    '.sc-zerobadge{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;color:var(--sc-f-success);background:var(--sc-f-successbg);font-size:12px;font-weight:650;white-space:nowrap}.sc-zerobadge:before{content:"";width:5px;height:5px;border-radius:50%;background:currentColor}',
    '.sc-segment{display:inline-flex;gap:3px;padding:3px;border:1px solid var(--sc-border);border-radius:11px;background:var(--sc-soft)}.sc-segbtn{min-height:30px;padding:3px 12px;border:0;border-radius:8px;color:var(--sc-text2);background:transparent;font-size:12px;font-weight:600}.sc-segbtn:hover{color:var(--sc-text);background:var(--sc-card)}.sc-segbtn[aria-pressed="true"]{color:var(--sc-f-onaccent);background:var(--sc-accent)}',
    '.sc-spacer{flex:1 1 auto;min-width:0}',
    '.sc-actions{display:flex;align-items:center;gap:7px;flex-wrap:wrap}',
    '@property --sc-beam{syntax:"<angle>";inherits:false;initial-value:0deg}',
    '.sc-ghdivider{width:1px;height:20px;flex:0 0 1px;background:var(--sc-border);opacity:.7}',
    /* ===== 求 Star 胶囊 · 5 层协调动效：立体流光外环 / 流动渐变内芯 / 周期玻璃扫光 / 双层星标呼吸 / 错相星芒 ===== */
    '.sc-starbtn{position:relative;display:inline-flex;align-items:center;gap:7px;min-height:32px;padding:5px 14px 5px 9px;border:0;border-radius:999px;color:#1d4ed8;background:transparent;font-size:12px;font-weight:650;line-height:1.35;text-decoration:none;white-space:nowrap;isolation:isolate;transition:transform .32s cubic-bezier(.34,1.56,.64,1)}',
    '.sc-starbtn:hover{transform:translateY(-1.5px) scale(1.02);text-decoration:none}',
    '.sc-starbtn:active{transform:translateY(0) scale(.985)}',
    '.sc-starbtn:focus-visible{outline:2px solid var(--sc-focus);outline-offset:2px}',
    '.sc-starbtn-ring{position:absolute;inset:-1.5px;z-index:1;border-radius:inherit;pointer-events:none;opacity:.96;background:conic-gradient(from var(--sc-beam,0deg),rgba(37,99,235,0) 0deg,rgba(37,99,235,.92) 48deg,rgba(242,196,124,1) 96deg,rgba(37,99,235,0) 150deg,rgba(37,99,235,0) 360deg),linear-gradient(112deg,rgba(37,99,235,.62) 0%,rgba(96,165,250,.5) 26%,rgba(242,196,124,.66) 50%,rgba(96,165,250,.5) 74%,rgba(37,99,235,.62) 100%);box-shadow:0 4px 16px -6px rgba(37,99,235,.3);animation:sc-ghspin 4.4s linear infinite;transition:opacity .25s ease,box-shadow .2s ease}',
    '.sc-starbtn:hover .sc-starbtn-ring,.sc-starbtn:focus-visible .sc-starbtn-ring{opacity:1;animation-duration:2.2s}',
    '.sc-starbtn:hover .sc-starbtn-ring,.sc-starbtn:focus-visible .sc-starbtn-ring{box-shadow:0 8px 22px -6px rgba(37,99,235,.46)}',
    '.sc-starbtn-core{position:absolute;inset:0;z-index:2;overflow:hidden;border-radius:inherit;pointer-events:none;background-color:#ffffff;background-image:linear-gradient(112deg,#f5f9ff 0%,#e7f0ff 26%,#fff7e8 50%,#e7f0ff 74%,#f5f9ff 100%);background-size:220% 100%;background-position:50% 50%;box-shadow:inset 0 1px 0 rgba(255,255,255,.92),inset 0 -1px 0 rgba(37,99,235,.1);animation:sc-starflow 6.4s cubic-bezier(.45,0,.25,1) infinite;transition:box-shadow .2s ease}',
    '.sc-starbtn-core:after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:radial-gradient(120% 150% at 50% 0%,rgba(255,255,255,.6) 0%,rgba(255,255,255,0) 58%);opacity:.9}',
    '.sc-starbtn:hover .sc-starbtn-core,.sc-starbtn:focus-visible .sc-starbtn-core{animation-duration:2.6s;box-shadow:inset 0 1px 0 rgba(255,255,255,.96),inset 0 -1px 0 rgba(37,99,235,.14)}',
    '.sc-starbtn-sheen{position:absolute;top:-30%;bottom:-30%;left:0;width:52%;pointer-events:none;opacity:0;background:linear-gradient(104deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.32) 26%,rgba(255,255,255,.82) 50%,rgba(255,255,255,.32) 74%,rgba(255,255,255,0) 100%);transform:translateX(-150%) skewX(-20deg);animation:sc-sheen-idle 4.2s cubic-bezier(.22,1,.36,1) infinite}',
    '.sc-starbtn:hover .sc-starbtn-sheen,.sc-starbtn:focus-visible .sc-starbtn-sheen{animation:sc-sheen .9s cubic-bezier(.22,1,.36,1) 1}',
    '.sc-starbtn-star{position:relative;z-index:3;display:grid;place-items:center;width:20px;height:20px;flex:0 0 20px;color:#b8791f}',
    '.sc-starbtn-star:before{content:"";position:absolute;inset:-7px;border-radius:50%;pointer-events:none;background:radial-gradient(circle,rgba(242,196,124,.6) 0%,rgba(255,224,160,.32) 42%,rgba(255,224,160,0) 72%);animation:sc-starhalo 3.6s ease-in-out infinite;transition:opacity .25s ease}',
    '.sc-starbadge{display:block;width:20px;height:20px;animation:sc-staridle 3.6s cubic-bezier(.45,0,.55,1) infinite;transition:transform .34s cubic-bezier(.34,1.56,.64,1)}',
    '.sc-starbtn:hover .sc-starbadge,.sc-starbtn:focus-visible .sc-starbadge{animation:none;transform:rotate(-14deg) scale(1.14)}',
    '.sc-starbtn:active .sc-starbadge{animation:none;transform:rotate(-7deg) scale(1.05)}',
    '.sc-starbadge-outline{fill:currentColor;fill-opacity:.1;stroke:currentColor;stroke-width:1.05;stroke-linejoin:round}',
    '.sc-starbadge-core{fill:currentColor;fill-opacity:.42;transform-box:fill-box;transform-origin:center;animation:sc-starcore 3.6s ease-in-out infinite;transition:fill-opacity .22s ease}',
    '.sc-starbtn:hover .sc-starbadge-core,.sc-starbtn:focus-visible .sc-starbadge-core{animation:none;fill-opacity:1}',
    '.sc-spark{fill:currentColor;stroke:none;opacity:.55;transform-box:fill-box;transform-origin:center;transform:scale(.82);animation:sc-twinkle 2.9s ease-in-out infinite;transition:opacity .22s ease,transform .34s cubic-bezier(.34,1.56,.64,1)}',
    '.sc-spark-2{animation:sc-twinkle-b 3.7s ease-in-out .5s infinite}',
    '.sc-spark-3{animation:sc-twinkle-c 3.1s ease-in-out 1.3s infinite}',
    '.sc-starbtn:hover .sc-spark,.sc-starbtn:focus-visible .sc-spark{animation:none;opacity:.96;transform:scale(1.06)}',
    '.sc-starbtn:hover .sc-spark-1,.sc-starbtn:focus-visible .sc-spark-1{transform:translate(1.5px,-1.5px) scale(1.14)}',
    '.sc-starbtn:hover .sc-spark-2,.sc-starbtn:focus-visible .sc-spark-2{transform:translate(-1.7px,-.7px) scale(1.1)}',
    '.sc-starbtn:hover .sc-spark-3,.sc-starbtn:focus-visible .sc-spark-3{transform:translate(1.4px,1.5px) scale(1.1)}',
    '.sc-starbtn-label{position:relative;z-index:3;letter-spacing:.02em;white-space:nowrap}',
    '@keyframes sc-ghspin{from{--sc-beam:0deg}to{--sc-beam:360deg}}',
    '@keyframes sc-starflow{0%{background-position:100% 50%}50%{background-position:0% 50%}100%{background-position:100% 50%}}',
    '@keyframes sc-sheen{0%{transform:translateX(-150%) skewX(-20deg);opacity:0}18%{opacity:1}100%{transform:translateX(340%) skewX(-20deg);opacity:0}}',
    '@keyframes sc-sheen-idle{0%,62%{transform:translateX(-150%) skewX(-20deg);opacity:0}72%{opacity:.9}96%,100%{transform:translateX(340%) skewX(-20deg);opacity:0}}',
    '@keyframes sc-staridle{0%,100%{transform:translateY(0) rotate(0) scale(1)}50%{transform:translateY(-1.5px) rotate(-6deg) scale(1.06)}}',
    '@keyframes sc-starcore{0%,100%{opacity:.55;transform:scale(.92)}50%{opacity:1;transform:scale(1.06)}}',
    '@keyframes sc-starhalo{0%,100%{opacity:.5;transform:scale(.9)}50%{opacity:1;transform:scale(1.1)}}',
    '@keyframes sc-twinkle{0%,100%{opacity:.22;transform:scale(.7)}50%{opacity:.95;transform:scale(1.05)}}',
    '@keyframes sc-twinkle-b{0%,100%{opacity:.2;transform:scale(.72) rotate(0)}55%{opacity:.95;transform:scale(1.06) rotate(-18deg)}}',
    '@keyframes sc-twinkle-c{0%,100%{opacity:.15;transform:scale(.5) rotate(0)}40%{opacity:.95;transform:scale(1.22) rotate(28deg)}}',
    /* 深色：暗夜深海蓝底 + 暖金星芒，高对比璀璨；DSH 0.4 body[data-ds-dark-theme] 与显式浅色守卫同源。 */
    starDark('.sc-starbtn', 'color:#93c5fd'),
    starDark('.sc-starbtn-core', 'background-color:#0b1629;background-image:linear-gradient(112deg,#0b1629 0%,#12284e 26%,#27355c 50%,#12284e 74%,#0b1629 100%);box-shadow:inset 0 1px 0 rgba(147,197,253,.2),inset 0 -1px 0 rgba(0,0,0,.36)'),
    starDark('.sc-starbtn-core:after', 'background:radial-gradient(120% 150% at 50% 0%,rgba(147,197,253,.2) 0%,rgba(147,197,253,0) 60%);opacity:1'),
    starDark('.sc-starbtn-ring', 'background:conic-gradient(from var(--sc-beam,0deg),rgba(96,165,250,0) 0deg,rgba(96,165,250,.95) 48deg,rgba(255,214,150,1) 96deg,rgba(96,165,250,0) 150deg,rgba(96,165,250,0) 360deg),linear-gradient(112deg,rgba(59,130,246,.72) 0%,rgba(96,165,250,.56) 26%,rgba(239,190,106,.74) 50%,rgba(96,165,250,.56) 74%,rgba(59,130,246,.72) 100%);box-shadow:0 4px 18px -6px rgba(0,0,0,.62)'),
    starDark('.sc-starbtn-sheen', 'background:linear-gradient(104deg,rgba(255,236,200,0) 0%,rgba(255,236,200,.1) 26%,rgba(255,236,200,.3) 50%,rgba(255,236,200,.1) 74%,rgba(255,236,200,0) 100%)'),
    starDark('.sc-starbtn-star', 'color:#efbe6a'),
    starDark('.sc-starbtn-star:before', 'background:radial-gradient(circle,rgba(255,222,160,.62) 0%,rgba(239,190,106,.3) 38%,rgba(96,165,250,.2) 64%,rgba(96,165,250,0) 78%)'),
    '@media(prefers-color-scheme:dark){' + STAR_DARK_MEDIA + ' .sc-starbtn{color:#93c5fd}' + STAR_DARK_MEDIA + ' .sc-starbtn-core{background-color:#0b1629;background-image:linear-gradient(112deg,#0b1629 0%,#12284e 26%,#27355c 50%,#12284e 74%,#0b1629 100%);box-shadow:inset 0 1px 0 rgba(147,197,253,.2),inset 0 -1px 0 rgba(0,0,0,.36)}' + STAR_DARK_MEDIA + ' .sc-starbtn-core:after{background:radial-gradient(120% 150% at 50% 0%,rgba(147,197,253,.2) 0%,rgba(147,197,253,0) 60%);opacity:1}' + STAR_DARK_MEDIA + ' .sc-starbtn-ring{background:conic-gradient(from var(--sc-beam,0deg),rgba(96,165,250,0) 0deg,rgba(96,165,250,.95) 48deg,rgba(255,214,150,1) 96deg,rgba(96,165,250,0) 150deg,rgba(96,165,250,0) 360deg),linear-gradient(112deg,rgba(59,130,246,.72) 0%,rgba(96,165,250,.56) 26%,rgba(239,190,106,.74) 50%,rgba(96,165,250,.56) 74%,rgba(59,130,246,.72) 100%);box-shadow:0 4px 18px -6px rgba(0,0,0,.62)}' + STAR_DARK_MEDIA + ' .sc-starbtn-sheen{background:linear-gradient(104deg,rgba(255,236,200,0) 0%,rgba(255,236,200,.1) 26%,rgba(255,236,200,.3) 50%,rgba(255,236,200,.1) 74%,rgba(255,236,200,0) 100%)}' + STAR_DARK_MEDIA + ' .sc-starbtn-star{color:#efbe6a}' + STAR_DARK_MEDIA + ' .sc-starbtn-star:before{background:radial-gradient(circle,rgba(255,222,160,.62) 0%,rgba(239,190,106,.3) 38%,rgba(96,165,250,.2) 64%,rgba(96,165,250,0) 78%)}}',
    /* ===== 顶栏 GitHub 组合：求 Star 胶囊 + 反馈按钮；hover/聚焦时文案 0fr → 1fr 丝滑滑出，默认零占宽 ===== */
    '.sc-ghgroup{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;flex-wrap:nowrap}',
    '.sc-feedbackbtn{position:relative;display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:5px 11px;border:1px solid transparent;border-radius:999px;color:var(--sc-text2);background:transparent;font-size:12px;font-weight:600;line-height:1.35;text-decoration:none;white-space:nowrap;transition:color .18s ease,background .18s ease,border-color .18s ease}',
    '.sc-feedbackbtn:hover{color:var(--sc-accent);border-color:var(--sc-border);background:var(--sc-soft);text-decoration:none}',
    '.sc-feedbackbtn:focus-visible{outline:2px solid var(--sc-focus);outline-offset:2px}',
    '.sc-feedbackicon{width:15px;height:15px;flex:0 0 auto;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round;transition:transform .22s cubic-bezier(.34,1.56,.64,1)}',
    '.sc-feedbackbtn:hover .sc-feedbackicon{transform:translateY(-1px) scale(1.08)}',
    '.sc-ghslide{position:relative;z-index:3;display:grid;grid-template-columns:0fr;margin-left:-6px;opacity:0;transform:translateZ(0);transition:grid-template-columns .28s cubic-bezier(.22,1,.36,1),margin-left .28s cubic-bezier(.22,1,.36,1),opacity .18s ease}',
    '.sc-ghslide-inner{overflow:hidden;white-space:nowrap;color:var(--sc-text2);font-weight:500}',
    '.sc-starbtn .sc-ghslide-inner{color:#1e3a8a}',
    '.sc-starbtn:hover .sc-ghslide,.sc-starbtn:focus-visible .sc-ghslide,.sc-feedbackbtn:hover .sc-ghslide,.sc-feedbackbtn:focus-visible .sc-ghslide{grid-template-columns:1fr;margin-left:0;opacity:1}',
    starDark('.sc-feedbackbtn', 'color:#cbd5e1'),
    starDark('.sc-feedbackbtn:hover', 'color:#93c5fd;border-color:rgba(148,163,184,.42);background:rgba(148,163,184,.14)'),
    starDark('.sc-ghslide-inner', 'color:#cbd5e1'),
    starDark('.sc-starbtn .sc-ghslide-inner', 'color:#dbeafe'),
    '@media(prefers-color-scheme:dark){' + STAR_DARK_MEDIA + ' .sc-feedbackbtn{color:#cbd5e1}' + STAR_DARK_MEDIA + ' .sc-feedbackbtn:hover{color:#93c5fd;border-color:rgba(148,163,184,.42);background:rgba(148,163,184,.14)}' + STAR_DARK_MEDIA + ' .sc-ghslide-inner{color:#cbd5e1}' + STAR_DARK_MEDIA + ' .sc-starbtn .sc-ghslide-inner{color:#dbeafe}}',
    /* ===== 防 hover 滑出顶换行（零鬼畜抖动）：滑出文案只改自身宽度，绝不允许改变任何一行的可用宽度。
       ≤1600px：操作区整体独占第二行（整行宽度远大于展开后总宽，单行永不换行）；
       ≤900px：GitHub 组合再独占一行（展开后仍远小于整行宽度），彻底消除「按钮跳走 → 鼠标脱焦 → 跳回」。 ===== */
    '@media (max-width:1600px){.sc-actions{flex:1 0 100%;justify-content:flex-end;row-gap:8px}}',
    '@media (max-width:900px){.sc-actions{justify-content:flex-start}.sc-ghgroup{flex:1 0 100%;justify-content:flex-start}}',
    '@media (max-width:1080px){.sc-starbtn{padding:4px 12px 4px 8px}}',
    '@media (max-width:760px){.sc-ghdivider{display:none}.sc-starbtn{padding:4px 10px 4px 8px}}',
    '@media (max-width:688px){.sc-starbtn-label{font-size:11px}}',
    '@media(prefers-reduced-motion:reduce){.sc-starbtn,.sc-starbtn-ring,.sc-starbtn-core,.sc-starbtn-sheen,.sc-starbtn-star,.sc-starbadge,.sc-starbadge-core,.sc-spark{animation:none!important;transition:none!important}.sc-starbtn:hover,.sc-starbtn:active,.sc-starbtn:hover .sc-starbadge,.sc-starbtn:hover .sc-starbtn-star,.sc-starbtn:hover .sc-starbtn-sheen{transform:none!important}.sc-starbtn-ring{animation:none!important;opacity:.6!important}.sc-starbtn-sheen{opacity:0!important;transform:translateX(-150%) skewX(-20deg)!important}.sc-starbadge,.sc-starbadge-core{transform:none!important}.sc-starbadge-core{opacity:1!important;fill-opacity:.4!important}.sc-spark{opacity:.75!important;transform:none!important}.sc-starbtn-star:before{animation:none!important;opacity:.85!important;transform:none!important}}',
    '@media(prefers-reduced-motion:reduce){.sc-ghslide,.sc-feedbackbtn,.sc-feedbackicon{transition:none!important;animation:none!important}.sc-feedbackicon,.sc-feedbackbtn:hover .sc-feedbackicon{transform:none!important}}',
    '.sc-check{display:inline-flex;align-items:center;gap:6px;color:var(--sc-text2);font-size:12px;white-space:nowrap}.sc-check input{width:15px;height:15px;margin:0;accent-color:var(--sc-accent)}',
    '.sc-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;padding:6px 12px;border:1px solid var(--sc-border);border-radius:9px;color:var(--sc-text);background:var(--sc-card);font-weight:600;line-height:1.35}.sc-btn:hover:not(:disabled){border-color:var(--sc-f-text3);background:var(--sc-soft)}.sc-btn-primary{border-color:var(--sc-accent);color:var(--sc-f-onaccent);background:var(--sc-accent)}.sc-btn-primary:hover:not(:disabled){border-color:var(--sc-f-accent2);background:var(--sc-f-accent2)}.sc-btn-small{min-height:30px;padding:4px 10px;font-size:12px}.sc-btn-quiet{border-color:transparent;background:transparent;color:var(--sc-text2)}',
    '.sc-hero{border:1px solid var(--sc-border);border-radius:14px;background:var(--sc-card);overflow:hidden}.sc-herobody{padding:16px 18px}',
    '.sc-eyebrow{display:flex;align-items:center;gap:7px;margin-bottom:6px;color:var(--sc-accent);font-size:12px;font-weight:700;letter-spacing:.06em}',
    '.sc-conclusion{margin:0;font-size:16px;line-height:1.6;font-weight:650;overflow-wrap:anywhere}.sc-heronote{margin:6px 0 0;color:var(--sc-text2);font-size:12px;overflow-wrap:anywhere}',
    '.sc-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:14px}.sc-stat{min-width:0;padding:11px 13px;border:1px solid var(--sc-border);border-radius:11px;background:var(--sc-soft)}',
    '.sc-statlabel{color:var(--sc-text2);font-size:12px}.sc-statvalue{margin-top:3px;font-size:24px;line-height:1.25;font-weight:720;font-variant-numeric:tabular-nums}.sc-statnote{margin-top:3px;color:var(--sc-text2);font-size:12px;line-height:1.5;overflow-wrap:anywhere}',
    '.sc-stat-high .sc-statvalue{color:var(--sc-f-danger)}.sc-stat-medium .sc-statvalue{color:var(--sc-f-warn)}',
    '@media (max-width:900px){.sc-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '.sc-boundary{padding:10px 18px;border-top:1px solid var(--sc-hair);color:var(--sc-text2);font-size:12px;background:var(--sc-card)}',
    '.sc-banner{display:flex;align-items:flex-start;gap:9px;padding:11px 14px;border:1px solid var(--sc-border);border-radius:11px;background:var(--sc-card);color:var(--sc-text2)}.sc-banner-warn{border-color:var(--sc-f-warnline);background:var(--sc-f-warnbg);color:var(--sc-f-warn)}.sc-banner-error{border-color:var(--sc-f-danger);background:var(--sc-f-dangerbg);color:var(--sc-f-danger)}.sc-banner-success{border-color:var(--sc-f-success);background:var(--sc-f-successbg);color:var(--sc-f-success)}.sc-banner-body{flex:1;min-width:0}.sc-banner-title{color:var(--sc-text);font-weight:650;overflow-wrap:anywhere}.sc-banner-error .sc-banner-title{color:var(--sc-f-danger)}.sc-banner-hint{margin-top:4px;font-size:12px;overflow-wrap:anywhere}.sc-banner-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:9px}',
    '.sc-toolbar{display:flex;flex-direction:column;gap:9px;padding:12px 14px;border:1px solid var(--sc-border);border-radius:12px;background:var(--sc-card)}.sc-toolrow{display:flex;align-items:center;gap:9px;flex-wrap:wrap}',
    '.sc-tabs{display:flex;gap:4px;flex-wrap:wrap;padding:3px;border:1px solid var(--sc-border);border-radius:11px;background:var(--sc-soft)}.sc-tab{min-height:30px;padding:3px 12px;border:0;border-radius:8px;color:var(--sc-text2);background:transparent;font-size:12px}.sc-tab:hover{color:var(--sc-text);background:var(--sc-card)}.sc-tab[aria-selected="true"]{color:var(--sc-text);background:var(--sc-card);font-weight:650;box-shadow:0 1px 4px rgba(15,23,42,.1)}.sc-count{display:inline-block;margin-left:5px;color:var(--sc-text3);font-variant-numeric:tabular-nums}',
    '.sc-search{flex:1 1 220px;min-width:170px}.sc-search input{width:100%;height:34px;padding:6px 11px;border:1px solid var(--sc-border);border-radius:9px;color:var(--sc-text);background:var(--sc-card)}.sc-search input::placeholder{color:var(--sc-text3)}.sc-search input:focus{border-color:var(--sc-focus)}',
    '.sc-filters{display:flex;gap:6px;flex-wrap:wrap}.sc-filter{min-height:28px;padding:2px 11px;border:1px solid var(--sc-border);border-radius:999px;color:var(--sc-text2);background:var(--sc-card);font-size:12px}.sc-filter[aria-pressed="true"]{border-color:var(--sc-accent);color:var(--sc-accent);background:var(--sc-f-brandtint);font-weight:650}',
    '.sc-list{display:flex;flex-direction:column;gap:9px}.sc-item{border:1px solid var(--sc-border);border-radius:12px;background:var(--sc-card);overflow:hidden}.sc-itemmain{display:flex;align-items:flex-start;gap:12px;padding:13px 15px}.sc-itembody{flex:1;min-width:0}',
    '.sc-topline{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.sc-name{margin:0;padding:0;border:0;background:transparent;color:var(--sc-text);font-size:14px;font-weight:700;text-align:left;overflow-wrap:anywhere}.sc-name:hover{color:var(--sc-accent);text-decoration:underline}',
    '.sc-badge{display:inline-flex;align-items:center;min-height:20px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:620;white-space:nowrap}.sc-badge-source{border:1px solid var(--sc-border);color:var(--sc-text2);background:var(--sc-soft);font-weight:500}.sc-badge-high{color:var(--sc-f-danger);background:var(--sc-f-dangerbg)}.sc-badge-medium{color:var(--sc-f-warn);background:var(--sc-f-warnbg)}.sc-badge-clean{color:var(--sc-f-success);background:var(--sc-f-successbg)}.sc-badge-incomplete{color:var(--sc-f-info);background:var(--sc-f-infobg)}.sc-badge-skipped{color:var(--sc-text2);background:var(--sc-soft)}.sc-badge-dev{color:var(--sc-accent);background:var(--sc-f-brandtint)}',
    '.sc-purpose{margin:6px 0 0;color:var(--sc-text2);overflow-wrap:anywhere}.sc-meta{display:flex;gap:6px;flex-wrap:wrap;margin-top:7px}',
    '.sc-risk{display:flex;flex-direction:column;gap:5px;padding:11px 14px;border:1px solid var(--sc-border);border-radius:12px;color:var(--sc-text);background:var(--sc-card);text-align:left;width:100%}.sc-risk:hover{border-color:var(--sc-accent);background:var(--sc-f-brandtint)}.sc-riskhead{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.sc-risktitle{color:var(--sc-text);font-weight:650;overflow-wrap:anywhere}.sc-riskwhere{color:var(--sc-text3);font-size:12px;overflow-wrap:anywhere}.sc-risktext{margin:0;color:var(--sc-text2);font-size:12px;line-height:1.55;overflow-wrap:anywhere}',
    '.sc-empty{padding:26px 16px;border:1px dashed var(--sc-border);border-radius:12px;color:var(--sc-text2);text-align:center;background:var(--sc-card)}',
    '.sc-drawer{position:absolute;inset:0;z-index:20;display:flex;justify-content:flex-end;background:rgba(15,23,42,.38)}.sc-drawerpanel{display:flex;flex-direction:column;width:min(600px,100%);height:100%;background:var(--sc-card);border-left:1px solid var(--sc-border);overflow:hidden}.sc-drawerhead{flex:0 0 auto;display:flex;align-items:flex-start;gap:10px;padding:14px 16px;border-bottom:1px solid var(--sc-hair)}.sc-drawerbody{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:14px 16px 26px;display:flex;flex-direction:column;gap:12px}',
    '.sc-drawertitle{margin:0;font-size:15px;font-weight:700;overflow-wrap:anywhere}.sc-section{margin:0;color:var(--sc-text2);font-size:12px;font-weight:700;letter-spacing:.04em}',
    '.sc-finding{display:flex;flex-direction:column;gap:7px;padding:12px 13px;border:1px solid var(--sc-border);border-radius:11px;background:var(--sc-soft)}.sc-finding-high{border-color:var(--sc-f-danger)}.sc-code{margin:0;padding:8px 10px;border:1px solid var(--sc-hair);border-radius:8px;background:var(--sc-card);color:var(--sc-text);font:12px/1.6 var(--font-family-code,var(--ds-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace));white-space:pre-wrap;overflow-wrap:anywhere}.sc-advice{margin:0;color:var(--sc-text2);font-size:12px;line-height:1.55;overflow-wrap:anywhere}.sc-loc{color:var(--sc-text3);font:12px/1.5 var(--font-family-code,var(--ds-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace));overflow-wrap:anywhere}',
    '.sc-command{display:block;margin:6px 0 0;padding:8px 10px;border:1px solid var(--sc-f-brandline);border-radius:8px;background:var(--sc-card);color:var(--sc-text);font:12px/1.6 var(--font-family-code,var(--ds-font-family-code,ui-monospace,SFMono-Regular,Consolas,monospace));overflow-wrap:anywhere;user-select:all}',
    '.sc-chips{display:flex;gap:6px;flex-wrap:wrap}.sc-chip{display:inline-flex;align-items:center;padding:2px 8px;border:1px solid var(--sc-border);border-radius:999px;background:var(--sc-soft);color:var(--sc-text2);font-size:11px;overflow-wrap:anywhere}',
    '.sc-details{border:1px solid var(--sc-border);border-radius:11px;background:var(--sc-card);padding:10px 12px}.sc-details > summary{cursor:pointer;font-weight:650;color:var(--sc-text)}.sc-obs{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--sc-hair);border-radius:9px;background:var(--sc-soft)}.sc-obstitle{font-weight:650;font-size:12px;overflow-wrap:anywhere}.sc-obstext{margin:0;color:var(--sc-text2);font-size:12px;overflow-wrap:anywhere}',
    '.sc-toast{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);z-index:30;padding:8px 14px;border-radius:999px;background:var(--sc-text);color:var(--sc-bg);font-size:12px;font-weight:650;box-shadow:0 6px 18px rgba(15,23,42,.22)}',
    '.sc-skeleton{height:74px;border-radius:12px;background:var(--sc-soft);border:1px solid var(--sc-hair)}',
    '.sc-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
  ].join('\n')

  function text(value, fallback) {
    if (typeof value === 'string') return value
    if (typeof value === 'number' && isFinite(value)) return String(value)
    return fallback || ''
  }

  function list(value) { return Array.isArray(value) ? value : [] }

  function normalizeMode(value) { return value === 'dev-selfcheck' ? 'dev-selfcheck' : 'daily' }

  function normalizeIntensity(value) { return value === 'deep' ? 'deep' : 'standard' }

  function normalizePrefs(raw) {
    var prefs = { mode: 'daily', intensity: 'standard', includeOfficial: false }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return prefs
    prefs.mode = normalizeMode(raw.mode)
    prefs.intensity = normalizeIntensity(raw.intensity)
    prefs.includeOfficial = raw.includeOfficial === true || raw.includeOfficial === 1 || raw.includeOfficial === '1'
    return prefs
  }

  function parsePrefs(raw) {
    if (typeof raw !== 'string' || !raw) return normalizePrefs(null)
    try { return normalizePrefs(JSON.parse(raw)) } catch (_) { return normalizePrefs(null) }
  }

  function readPrefs(storage) {
    try { return parsePrefs(storage.getItem(PREFS_KEY)) } catch (_) { return normalizePrefs(null) }
  }

  function writePrefs(storage, prefs) {
    try {
      storage.setItem(PREFS_KEY, JSON.stringify(normalizePrefs(prefs)))
      return true
    } catch (_) { return false }
  }

  /* 忽略名单：任何损坏 / 旧结构 / 非法 JSON 一律安全降级为空态，绝不白屏。 */
  function parseDismissed(raw) {
    var out = {}
    if (typeof raw !== 'string' || !raw) return out
    var data = null
    try { data = JSON.parse(raw) } catch (_) { return out }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return out
    var items = data.items
    if (!items || typeof items !== 'object' || Array.isArray(items)) return out
    Object.keys(items).forEach(function (fingerprint) {
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(fingerprint)) return
      var item = items[fingerprint]
      if (!item || typeof item !== 'object' || Array.isArray(item)) return
      out[fingerprint] = {
        at: text(item.at).slice(0, 40),
        ruleId: text(item.ruleId).slice(0, 64),
        targetName: text(item.targetName).slice(0, 120),
        title: text(item.title).slice(0, 200),
      }
    })
    return out
  }

  function readDismissed(storage) {
    try { return parseDismissed(storage.getItem(DISMISSED_KEY)) } catch (_) { return {} }
  }

  function writeDismissed(storage, map) {
    try {
      storage.setItem(DISMISSED_KEY, JSON.stringify({ version: 1, items: map && typeof map === 'object' ? map : {} }))
      return true
    } catch (_) { return false }
  }

  function severityRank(severity) {
    if (severity === 'high') return 0
    if (severity === 'medium') return 1
    return 2
  }

  function severityLabel(severity) {
    if (severity === 'high') return '高危需核查'
    if (severity === 'medium') return '中危提醒'
    return '提示'
  }

  function statusRank(status) {
    if (status === 'high') return 0
    if (status === 'medium') return 1
    if (status === 'incomplete') return 2
    if (status === 'clean') return 3
    return 4
  }

  function statusLabel(status) {
    if (status === 'high') return '高危'
    if (status === 'medium') return '中危'
    if (status === 'incomplete') return '未扫全'
    if (status === 'clean') return '通过'
    if (status === 'skipped') return '已跳过'
    return '未知'
  }

  /* 模式过滤：日常安检只看 daily / both；发版自检看全部（含 dev-selfcheck）。 */
  function findingInMode(finding, mode) {
    if (!finding || typeof finding !== 'object') return false
    var scope = text(finding.scope, 'both')
    if (mode === 'dev-selfcheck') return true
    return scope === 'daily' || scope === 'both'
  }

  function targetInMode(target, kind, mode) {
    if (!target || typeof target !== 'object') return false
    if (mode !== 'dev-selfcheck') return true
    if (kind === 'plugin') return target.origin === 'local'
    return target.isLocalAuthor === true
  }

  function visibleFindings(target, mode) {
    return list(target && target.findings).filter(function (finding) { return findingInMode(finding, mode) })
  }

  function effectiveStatus(target, mode, dismissed) {
    if (!target) return 'clean'
    if (target.skipped === true) return 'skipped'
    var stats = target.scanStats || {}
    var findings = visibleFindings(target, mode).filter(function (finding) { return !(dismissed && dismissed[text(finding.fingerprint)]) })
    var hasHigh = findings.some(function (finding) { return finding.severity === 'high' })
    var hasMedium = findings.some(function (finding) { return finding.severity === 'medium' })
    if (hasHigh) return 'high'
    if (hasMedium) return 'medium'
    if (stats.incomplete === true || stats.truncated === true) return 'incomplete'
    return 'clean'
  }

  function matchesSource(target, kind, source) {
    if (!source || source === 'all') return true
    if (kind === 'plugin') return target.origin === source
    if (source === 'local-author') return target.isLocalAuthor === true
    if (source === 'plugin') return (target.source === 'plugin' || Boolean(target.ownerPlugin)) && target.isOfficial !== true && target.isLocalAuthor !== true
    if (source === 'official') return target.isOfficial === true
    return true
  }

  function matchesStatus(target, kind, mode, status, dismissed) {
    if (!status || status === 'all') return true
    return effectiveStatus(target, mode, dismissed) === status
  }

  function searchHaystack(target, kind) {
    var parts = [text(target.name), text(target.description), text(target.originLabel), text(target.originDetail), text(target.sourceLabel), text(target.ownerPlugin), kind]
    list(target.findings).forEach(function (finding) {
      parts.push(text(finding.title), text(finding.ruleId), text(finding.categoryLabel), text(finding.file))
    })
    return parts.join(' ').toLowerCase()
  }

  function filterTargets(targets, options) {
    var opts = options || {}
    var kind = opts.kind === 'skill' ? 'skill' : 'plugin'
    var mode = normalizeMode(opts.mode)
    var query = text(opts.query).trim().toLowerCase()
    var dismissed = opts.dismissed || {}
    return list(targets).filter(function (target) {
      if (!target || typeof target !== 'object') return false
      if (!targetInMode(target, kind, mode)) return false
      if (!matchesSource(target, kind, opts.source)) return false
      if (!matchesStatus(target, kind, mode, opts.status, dismissed)) return false
      if (query && searchHaystack(target, kind).indexOf(query) === -1) return false
      return true
    })
  }

  function sortTargets(targets, mode, dismissed) {
    return list(targets).slice().sort(function (a, b) {
      var delta = statusRank(effectiveStatus(a, mode, dismissed)) - statusRank(effectiveStatus(b, mode, dismissed))
      if (delta !== 0) return delta
      return text(a.name).localeCompare(text(b.name))
    })
  }

  function collectRiskItems(report, mode, dismissed) {
    var items = []
    var ignored = dismissed || {}
    var normalized = normalizeMode(mode)
    var groups = [
      { kind: 'plugin', list: list(report && report.plugins) },
      { kind: 'skill', list: list(report && report.skills) },
    ]
    groups.forEach(function (group) {
      group.list.forEach(function (target) {
        if (!target || target.skipped === true) return
        if (!targetInMode(target, group.kind, normalized)) return
        visibleFindings(target, normalized).forEach(function (finding) {
          var fingerprint = text(finding.fingerprint)
          if (fingerprint && ignored[fingerprint]) return
          items.push({ kind: group.kind, target: target, finding: finding })
        })
      })
    })
    return items.sort(function (a, b) {
      var delta = severityRank(a.finding.severity) - severityRank(b.finding.severity)
      if (delta !== 0) return delta
      var byTarget = text(a.target.name).localeCompare(text(b.target.name))
      if (byTarget !== 0) return byTarget
      return text(a.finding.file).localeCompare(text(b.finding.file))
    })
  }

  function summarize(report, mode, dismissed) {
    var normalized = normalizeMode(mode)
    var plugins = list(report && report.plugins)
    var skills = list(report && report.skills)
    var risks = collectRiskItems(report, normalized, dismissed)
    var incomplete = []
    var scannedPlugins = 0
    var scannedSkills = 0
    plugins.forEach(function (target) {
      if (!target || target.skipped === true) return
      if (!targetInMode(target, 'plugin', normalized)) return
      scannedPlugins += 1
      var stats = target.scanStats || {}
      if (stats.incomplete === true || stats.truncated === true) incomplete.push(target)
    })
    skills.forEach(function (target) {
      if (!target || target.skipped === true) return
      if (!targetInMode(target, 'skill', normalized)) return
      scannedSkills += 1
      var stats = target.scanStats || {}
      if (stats.incomplete === true || stats.truncated === true) incomplete.push(target)
    })
    return {
      mode: normalized,
      high: risks.filter(function (item) { return item.finding.severity === 'high' }).length,
      medium: risks.filter(function (item) { return item.finding.severity === 'medium' }).length,
      pluginsScanned: scannedPlugins,
      skillsScanned: scannedSkills,
      incomplete: incomplete,
      risks: risks,
      dismissedCount: Object.keys(dismissed || {}).length,
    }
  }

  function headlineFor(report, summary) {
    var current = summary && typeof summary === 'object' ? summary : summarize(report || {}, 'daily', {})
    var incomplete = list(current.incomplete).length
    if (current.high === 0 && current.medium === 0) {
      if (incomplete > 0) return '未发现高危或中危风险，但有 ' + incomplete + ' 个组件未扫全，建议切到「深度」强度复查'
      return current.mode === 'dev-selfcheck'
        ? '发版自检没发现问题：本地开发插件与自写技能可以放心打包'
        : '没发现高危或中危风险，已装插件与技能可以安心使用'
    }
    return '发现 ' + current.high + ' 项高危风险、' + current.medium + ' 项中危提醒，建议逐条核查'
  }

  function formatBytes(bytes) {
    var value = Number(bytes)
    if (!isFinite(value) || value <= 0) return '0 B'
    if (value < 1024) return value + ' B'
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB'
    return (value / 1024 / 1024).toFixed(2) + ' MB'
  }

  function formatLocation(file, line) {
    var path = text(file) || '（未知文件）'
    var lineNumber = Number(line)
    return isFinite(lineNumber) && lineNumber > 0 ? path + ':' + lineNumber : path
  }

  var PACKAGE_NAME_RE = /^(@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/
  var PROFILE_NAME_RE = /^[A-Za-z0-9._-]+$/

  function uninstallCommand(profileName, packageName) {
    var pkg = text(packageName).trim()
    if (!pkg || !PACKAGE_NAME_RE.test(pkg)) return ''
    var profile = text(profileName).trim()
    if (!PROFILE_NAME_RE.test(profile)) profile = 'default'
    return 'dsh plugin --profile ' + profile + ' remove ' + pkg
  }

  /* 导出前的客户端二次脱敏：即使后端漏网，也绝不让本机绝对路径 / 凭据进体检单。 */
  function sanitizeExportText(value) {
    var raw = text(value)
    if (!raw) return ''
    return raw
      .replace(/[A-Za-z]:\\[^\s'"<>|]+/g, '<local-path>')
      .replace(/\/Users\/[^/\s'"<>|]+/g, '/Users/<user>')
      .replace(/\/home\/[^/\s'"<>|]+/g, '/home/<user>')
      .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '-----BEGIN PRIVATE KEY-----****')
      .replace(/ghp_[A-Za-z0-9]{20,}/g, 'ghp_****')
      .replace(/github_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_****')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ****')
      .replace(/([?&](?:access_token|key)=)[^&\s'"<>]+/gi, '$1****')
      .replace(/\b(sk-ant|sk|ghp|gho|github_pat|xox[baprs])-[A-Za-z0-9_-]{6,}/g, '$1-****')
      .replace(/AKIA[0-9A-Z]{8,}/g, 'AKIA****')
      .replace(/(https?:\/\/[^\s'"]*?(?:hook|webhook|token|key)[^\s'"]*?)\/[A-Za-z0-9_-]{6,}/gi, '$1/****')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, function (mail) {
        var parts = mail.split('@')
        return parts[0].slice(0, 1) + '***@' + parts[1]
      })
      .replace(/\b1[3-9]\d{9}\b/g, '1**********')
  }

  function buildMarkdownReport(report, options) {
    var opts = options || {}
    var mode = normalizeMode(opts.mode)
    var dismissed = opts.dismissed || {}
    var summary = summarize(report, mode, dismissed)
    var lines = []
    lines.push('# 轻装 · 安检体检单（脱敏）')
    lines.push('')
    lines.push('- 生成时间：' + (text(report && report.generatedAt) || '未知'))
    lines.push('- 场景模式：' + (mode === 'dev-selfcheck' ? '发版自检' : '日常安检'))
    lines.push('- 扫描强度：' + (text(report && report.options && report.options.intensity) === 'deep' ? '深度' : '标准'))
    lines.push('- 结论：' + sanitizeExportText(headlineFor(report || {}, summary)))
    lines.push('- 统计：高危 ' + summary.high + ' 项 / 中危 ' + summary.medium + ' 项 / 已扫插件 ' + summary.pluginsScanned + ' 个 / 已扫技能 ' + summary.skillsScanned + ' 个')
    lines.push('')
    lines.push('## 风险清单')
    lines.push('')
    if (!summary.risks.length) {
      lines.push('本次没有需要处理的风险。')
      lines.push('')
    } else {
      summary.risks.forEach(function (item) {
        var finding = item.finding
        lines.push('### [' + severityLabel(finding.severity) + '] ' + sanitizeExportText(text(finding.title)) + ' — ' + sanitizeExportText(text(item.target.name)))
        lines.push('')
        lines.push('- 规则：' + sanitizeExportText(text(finding.ruleId)) + '（' + sanitizeExportText(text(finding.categoryLabel)) + '）')
        lines.push('- 位置：' + sanitizeExportText(formatLocation(finding.file, finding.line)))
        lines.push('- 说明：' + sanitizeExportText(text(finding.plainReason)))
        lines.push('- 建议：' + sanitizeExportText(text(finding.advice)))
        var excerpt = sanitizeExportText(text(finding.excerpt))
        if (excerpt) lines.push('- 脱敏片段：' + BT + excerpt.split(BT).join("'") + BT)
        lines.push('')
      })
    }
    if (summary.incomplete.length) {
      lines.push('## 扫描未完整')
      lines.push('')
      summary.incomplete.forEach(function (target) {
        var reasons = list(target.scanStats && target.scanStats.reasons).join('、')
        lines.push('- ' + sanitizeExportText(text(target.name)) + (reasons ? '（' + sanitizeExportText(reasons) + '）' : ''))
      })
      lines.push('')
    }
    var dismissedKeys = Object.keys(dismissed)
    if (dismissedKeys.length) {
      lines.push('## 已忽略（已知情）')
      lines.push('')
      dismissedKeys.forEach(function (fingerprint) {
        var entry = dismissed[fingerprint] || {}
        lines.push('- ' + sanitizeExportText(text(entry.targetName)) + ' · ' + sanitizeExportText(text(entry.title)) + '（指纹 ' + fingerprint + '）')
      })
      lines.push('')
    }
    lines.push('---')
    lines.push('')
    lines.push('边界说明：纯离线静态体检，不写配置、不读会话、不联网；无法替代运行期动态监测。')
    return lines.join('\n')
  }

  function classifyHttpFailure(status) {
    if (status === 401) return 'UNAUTHORIZED'
    if (status === 403) return 'FORBIDDEN'
    if (status === 503) return 'HOST_AUTH_UNAVAILABLE'
    if (status === 405) return 'METHOD_NOT_ALLOWED'
    if (status === 400) return 'INVALID_INTENSITY'
    if (status === 404) return 'NOT_FOUND'
    return ''
  }

  function errorTitle(error) {
    var err = error || {}
    var code = text(err.code) || classifyHttpFailure(Number(err.status))
    if (code === 'UNAUTHORIZED') return '宿主没有放行这次体检请求'
    if (code === 'FORBIDDEN') return '宿主拒绝了这次体检请求'
    if (code === 'HOST_AUTH_UNAVAILABLE') return '宿主鉴权服务暂时不可用'
    if (code === 'INVALID_INTENSITY') return '体检强度参数不合法'
    if (code === 'METHOD_NOT_ALLOWED') return '体检接口只接受只读查询'
    if (code === 'NOT_FOUND') return '没有找到轻装 · 安检接口'
    if (code === 'NETWORK') return '连不上本机体检接口'
    if (code === 'BAD_PAYLOAD') return '体检结果格式无法识别'
    return '这次体检没有完成'
  }

  function errorHint(error) {
    var err = error || {}
    var code = text(err.code) || classifyHttpFailure(Number(err.status))
    if (code === 'UNAUTHORIZED') return '轻装 · 安检只提供纯只读接口，需要 DSH 宿主确认当前页面身份（401）。请从 DSH 面板内打开轻装 · 安检，或重启 DSH 后点「重新体检」。'
    if (code === 'FORBIDDEN') return '当前会话没有访问只读体检接口的权限（403）。请确认你用的是本机 DSH 宿主，而不是外部网页或代理。'
    if (code === 'HOST_AUTH_UNAVAILABLE') return 'DSH 宿主的身份确认服务还没就绪（503）。请等几秒后点「重新体检」，轻装 · 安检不会绕过宿主鉴权。'
    if (code === 'INVALID_INTENSITY') return '强度只支持「标准」或「深度」，已自动回到标准强度，请重新体检。'
    if (code === 'METHOD_NOT_ALLOWED') return '轻装 · 安检只暴露 GET 只读路由，任何写操作都会被宿主拒绝（405）。'
    if (code === 'NOT_FOUND') return '当前 DSH 可能还没加载 dsh-safe-check 插件，或版本过旧。请确认插件已安装并重启宿主。'
    if (code === 'NETWORK') return '结果待确认：请求没有到达本机接口。请确认 DSH 宿主正在运行、没有被防火墙或代理拦截，然后重试。'
    if (code === 'BAD_PAYLOAD') return '接口返回了无法解析的内容，可能是宿主版本过旧。请升级 DSH 或重装轻装 · 安检后重试。'
    return '结果待确认：这是一次未知失败。请点「重新体检」重试；若反复出现，请把脱敏体检单发给维护者。'
  }

  var SKIP_REASON_LABELS = {
    official: '官方内置组件默认不扫，勾选「含官方组件」后才会体检。',
    'official-default': '官方内置组件默认不扫，勾选「含官方组件」后才会体检。',
    self: '轻装 · 安检自身默认跳过。',
  }

  /* 后端 skipReason 是英文枚举时一律翻成中文，绝不把裸 official / self 甩给用户。 */
  function skipReasonLabel(reason) {
    var raw = text(reason).trim()
    if (!raw) return '未知原因'
    if (Object.prototype.hasOwnProperty.call(SKIP_REASON_LABELS, raw)) return SKIP_REASON_LABELS[raw]
    if (/[\u4e00-\u9fa5]/.test(raw)) return raw
    return '该组件本次默认未扫描。'
  }

  function focusByKey(key) {
    if (!key || typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return null
    var nodes = document.querySelectorAll('[data-sc-focus]')
    for (var i = 0; i < nodes.length; i += 1) {
      if (nodes[i] && typeof nodes[i].getAttribute === 'function' && nodes[i].getAttribute('data-sc-focus') === key) return nodes[i]
    }
    return null
  }

  function legacyCopy(payload) {
    try {
      if (typeof document === 'undefined' || !document.body) return false
      var area = document.createElement('textarea')
      area.value = payload
      area.setAttribute('readonly', 'readonly')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      var ok = false
      try { ok = document.execCommand('copy') === true } catch (_) { ok = false }
      document.body.removeChild(area)
      return ok
    } catch (_) { return false }
  }

  function copyTextToClipboard(value) {
    var payload = text(value)
    if (!payload) return Promise.resolve(false)
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(payload).then(function () { return true }, function () { return legacyCopy(payload) })
      }
    } catch (_) {}
    return Promise.resolve(legacyCopy(payload))
  }

  function ensureStyle() {
    try {
      if (typeof document === 'undefined' || !document.head) return
      if (document.querySelector('style[' + STYLE_MARKER + ']')) return
      var style = document.createElement('style')
      style.setAttribute(STYLE_MARKER, '1')
      style.textContent = STYLE_TEXT
      document.head.appendChild(style)
    } catch (_) {}
  }

  function requestReport(intensity, includeOfficial, fresh) {
    var url = API_REPORT + '?intensity=' + encodeURIComponent(normalizeIntensity(intensity)) +
      '&includeOfficial=' + (includeOfficial ? '1' : '0') + '&fresh=' + (fresh ? '1' : '0')
    return fetch(url, { method: 'GET', headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then(function (response) {
        return response.text().then(function (body) {
          var data = null
          try { data = body ? JSON.parse(body) : null } catch (_) { data = null }
          if (!response.ok || !data || data.ok !== true) {
            var failure = new Error('safe-check report failed')
            failure.status = response.status
            failure.code = text(data && data.code) || classifyHttpFailure(response.status) || 'REPORT_FAILED'
            failure.message = text(data && data.error)
            failure.detail = text(data && data.detail)
            if (response.ok && !data) failure.code = 'BAD_PAYLOAD'
            throw failure
          }
          return data
        })
      })
      .catch(function (error) {
        if (error && error.code) throw error
        var network = new Error('safe-check network failure')
        network.code = 'NETWORK'
        network.detail = text(error && error.message)
        throw network
      })
  }

  function createPanelPlugin(React) {
    var h = React.createElement

    function Icon(props) {
      var size = (props && props.size) || 18
      return h('svg', {
        className: 'sc-icon', width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
        h('path', { d: 'M12 3l7 3v5.5c0 4.4-2.9 8.2-7 9.5-4.1-1.3-7-5.1-7-9.5V6l7-3z' }),
        h('path', { d: 'M9 12l2.2 2.2L15.2 10' }))
    }

    function Badge(props) {
      return h('span', { className: 'sc-badge ' + (props.className || '') }, props.children)
    }

    function SafeCheckPanel() {
      var initialPrefs = React.useMemo(function () {
        try { return readPrefs(typeof localStorage !== 'undefined' ? localStorage : null) } catch (_) { return normalizePrefs(null) }
      }, [])

      var modeState = React.useState(initialPrefs.mode)
      var mode = modeState[0]
      var setMode = modeState[1]
      var intensityState = React.useState(initialPrefs.intensity)
      var intensity = intensityState[0]
      var setIntensity = intensityState[1]
      var officialState = React.useState(initialPrefs.includeOfficial)
      var includeOfficial = officialState[0]
      var setIncludeOfficial = officialState[1]

      var reportState = React.useState(null)
      var report = reportState[0]
      var setReport = reportState[1]
      var loadingState = React.useState(true)
      var loading = loadingState[0]
      var setLoading = loadingState[1]
      var errorState = React.useState(null)
      var error = errorState[0]
      var setError = errorState[1]
      var nonceState = React.useState(0)
      var nonce = nonceState[0]
      var setNonce = nonceState[1]

      var tabState = React.useState('risks')
      var tab = tabState[0]
      var setTab = tabState[1]
      var queryState = React.useState('')
      var query = queryState[0]
      var setQuery = queryState[1]
      var debouncedState = React.useState('')
      var debouncedQuery = debouncedState[0]
      var setDebouncedQuery = debouncedState[1]
      var sourceState = React.useState('all')
      var source = sourceState[0]
      var setSource = sourceState[1]
      var statusState = React.useState('all')
      var status = statusState[0]
      var setStatus = statusState[1]

      var dismissedState = React.useState(function () {
        try { return readDismissed(typeof localStorage !== 'undefined' ? localStorage : null) } catch (_) { return {} }
      })
      var dismissed = dismissedState[0]
      var setDismissed = dismissedState[1]

      var drawerState = React.useState(null)
      var drawer = drawerState[0]
      var setDrawer = drawerState[1]
      var toastState = React.useState('')
      var toast = toastState[0]
      var setToast = toastState[1]
      var toastTimer = React.useRef(null)
      var aliveRef = React.useRef(true)
      var freshRef = React.useRef(false)
      var drawerCloseRef = React.useRef(null)
      var drawerWasOpenRef = React.useRef(false)
      var lastFocusRef = React.useRef(null)
      var lastFocusKeyRef = React.useRef('')

      function storage() {
        try { return typeof localStorage !== 'undefined' ? localStorage : null } catch (_) { return null }
      }

      function flashToast(message) {
        setToast(message)
        if (toastTimer.current && typeof clearTimeout === 'function') clearTimeout(toastTimer.current)
        if (typeof setTimeout === 'function') {
          toastTimer.current = setTimeout(function () { if (aliveRef.current) setToast('') }, 2200)
        }
      }

      React.useEffect(function () {
        aliveRef.current = true
        return function () {
          aliveRef.current = false
          if (toastTimer.current && typeof clearTimeout === 'function') clearTimeout(toastTimer.current)
        }
      }, [])

      React.useEffect(function () {
        try { writePrefs(storage(), { mode: mode, intensity: intensity, includeOfficial: includeOfficial }) } catch (_) {}
      }, [mode, intensity, includeOfficial])

      React.useEffect(function () {
        if (typeof setTimeout !== 'function') { setDebouncedQuery(query); return }
        var timer = setTimeout(function () { setDebouncedQuery(query) }, SEARCH_DEBOUNCE_MS)
        return function () { clearTimeout(timer) }
      }, [query])

      React.useEffect(function () {
        var cancelled = false
        var wantFresh = freshRef.current === true
        freshRef.current = false
        setLoading(true)
        setError(null)
        requestReport(intensity, includeOfficial, wantFresh)
          .then(function (data) {
            if (cancelled || !aliveRef.current) return
            setReport(data)
            setLoading(false)
          })
          .catch(function (err) {
            if (cancelled || !aliveRef.current) return
            setError({ code: err && err.code, status: err && err.status, detail: err && err.detail, message: err && err.message })
            setLoading(false)
          })
        return function () { cancelled = true }
      }, [intensity, includeOfficial, nonce])

      React.useEffect(function () {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
        function onKey(event) {
          if (event && (event.key === 'Escape' || event.key === 'Esc')) setDrawer(null)
        }
        window.addEventListener('keydown', onKey)
        return function () { window.removeEventListener('keydown', onKey) }
      }, [])

      React.useEffect(function () {
        try { writeDismissed(storage(), dismissed) } catch (_) {}
      }, [dismissed])

      React.useEffect(function () {
        if (drawer && drawerWasOpenRef.current !== true) {
          drawerWasOpenRef.current = true
          var active = null
          try { active = typeof document !== 'undefined' ? document.activeElement : null } catch (_) { active = null }
          lastFocusRef.current = active
          lastFocusKeyRef.current = active && typeof active.getAttribute === 'function' ? text(active.getAttribute('data-sc-focus')) : ''
          var closeNode = drawerCloseRef.current
          if (closeNode && typeof closeNode.focus === 'function') { try { closeNode.focus() } catch (_) {} }
          return
        }
        if (!drawer && drawerWasOpenRef.current === true) {
          drawerWasOpenRef.current = false
          var previous = lastFocusRef.current
          var key = lastFocusKeyRef.current
          lastFocusRef.current = null
          lastFocusKeyRef.current = ''
          var restore = previous && previous.isConnected !== false && typeof previous.focus === 'function' ? previous : focusByKey(key)
          if (restore && typeof restore.focus === 'function') { try { restore.focus() } catch (_) {} }
        }
      }, [drawer])

      function refresh() {
        freshRef.current = true
        setNonce(function (value) { return value + 1 })
      }

      function dismissFinding(target, finding) {
        var fingerprint = text(finding.fingerprint)
        if (!fingerprint) return
        var entry = {
          at: new Date().toISOString(),
          ruleId: text(finding.ruleId),
          targetName: text(target && target.name),
          title: text(finding.title),
        }
        setDismissed(function (prev) {
          var next = Object.assign({}, prev)
          next[fingerprint] = entry
          return next
        })
        flashToast('已忽略这条提醒，可在「已忽略」里随时恢复')
      }

      function restoreFingerprint(fingerprint) {
        setDismissed(function (prev) {
          var next = Object.assign({}, prev)
          delete next[fingerprint]
          return next
        })
        flashToast('已恢复提醒')
      }

      function restoreAll() {
        setDismissed(function () { return {} })
        flashToast('已恢复全部提醒')
      }

      function closeDrawer() { setDrawer(null) }

      function exportMarkdown() {
        var markdown = buildMarkdownReport(report || {}, { mode: mode, dismissed: dismissed })
        copyTextToClipboard(markdown).then(function (ok) {
          flashToast(ok ? '脱敏体检单已复制到剪贴板' : '复制失败，请检查浏览器剪贴板权限')
        })
      }

      var summary = React.useMemo(function () {
        return summarize(report || {}, mode, dismissed)
      }, [report, mode, dismissed])

      var pluginTargets = React.useMemo(function () {
        return sortTargets(filterTargets(report && report.plugins, {
          kind: 'plugin', mode: mode, source: source, status: status, query: debouncedQuery, dismissed: dismissed,
        }), mode, dismissed)
      }, [report, mode, source, status, debouncedQuery, dismissed])

      var skillTargets = React.useMemo(function () {
        return sortTargets(filterTargets(report && report.skills, {
          kind: 'skill', mode: mode, source: source, status: status, query: debouncedQuery, dismissed: dismissed,
        }), mode, dismissed)
      }, [report, mode, source, status, debouncedQuery, dismissed])

      var drawerTarget = null
      var drawerKind = 'plugin'
      if (drawer) {
        drawerKind = drawer.kind
        var pool = drawer.kind === 'skill' ? list(report && report.skills) : list(report && report.plugins)
        drawerTarget = pool.filter(function (item) { return item && item.id === drawer.id })[0] || null
      }

      var headline = headlineFor(report || {}, summary)
      var hostProfile = text(report && report.host && report.host.profileName, 'default')

      function starIcon() {
        return h('svg', { className: 'sc-starbadge', viewBox: '0 0 32 32', width: 20, height: 20, fill: 'none', focusable: 'false', 'aria-hidden': 'true' },
          h('g', { transform: 'translate(16 16.2) scale(1.14) translate(-12 -11.5)' },
            h('path', { className: 'sc-starbadge-outline', d: 'M12 3.4l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.4Z' }),
            h('path', { className: 'sc-starbadge-core', d: 'M12 7l1.43 2.92 3.19.44-2.31 2.25.55 3.19L12 14.32l-2.86 1.48.55-3.19-2.31-2.25 3.19-.44L12 7Z' })),
          h('path', { className: 'sc-spark sc-spark-1', d: 'M27.2 3.6 Q27.75 5.65 29.8 6.2 Q27.75 6.75 27.2 8.8 Q26.65 6.75 24.6 6.2 Q26.65 5.65 27.2 3.6 Z' }),
          h('path', { className: 'sc-spark sc-spark-2', d: 'M5 8.9 Q5.45 10.55 7.1 11 Q5.45 11.45 5 13.1 Q4.55 11.45 2.9 11 Q4.55 10.55 5 8.9 Z' }),
          h('path', { className: 'sc-spark sc-spark-3', d: 'M26.8 24.5 Q27.22 25.98 28.7 26.4 Q27.22 26.82 26.8 28.3 Q26.38 26.82 24.9 26.4 Q26.38 25.98 26.8 24.5 Z' }))
      }

      function feedbackIcon() {
        return h('svg', { className: 'sc-feedbackicon', viewBox: '0 0 16 16', width: 15, height: 15, focusable: 'false', 'aria-hidden': 'true' },
          h('path', { d: 'M2.5 3.4h11a1 1 0 0 1 1 1v6.1a1 1 0 0 1-1 1H7.9l-3.2 2.4v-2.4H2.5a1 1 0 0 1-1-1V4.4a1 1 0 0 1 1-1Z' }),
          h('path', { d: 'M5.1 6.5h5.8M5.1 8.8h3.5' }))
      }

      function renderTop() {
        return h('div', { className: 'sc-top' },
          h('div', { className: 'sc-topinner' },
            h('div', { className: 'sc-brand' },
              h('span', { className: 'sc-brandmark' }, h(Icon, { size: 18 })),
              h('div', null,
                h('h1', { className: 'sc-title' }, '轻装 · 安检'),
                h('p', { className: 'sc-sub' }, '本机已装插件与技能 · 纯只读体检'))),
            h('span', { className: 'sc-zerobadge', title: '不注册任何 Agent 工具，只读扫描' }, '0 工具 · 纯只读'),
            h('div', { className: 'sc-segment', role: 'group', 'aria-label': '场景模式' },
              MODES.map(function (item) {
                return h('button', {
                  key: item.id, type: 'button', className: 'sc-segbtn', title: item.hint,
                  'aria-pressed': mode === item.id ? 'true' : 'false',
                  onClick: function () { setMode(item.id); setSource('all'); setStatus('all') },
                }, item.label)
              })),
            h('span', { className: 'sc-spacer' }),
            h('div', { className: 'sc-actions' },
              h('div', { className: 'sc-segment', role: 'group', 'aria-label': '扫描强度' },
                [{ id: 'standard', label: '标准' }, { id: 'deep', label: '深度' }].map(function (item) {
                  return h('button', {
                    key: item.id, type: 'button', className: 'sc-segbtn',
                    'aria-pressed': intensity === item.id ? 'true' : 'false',
                    onClick: function () { setIntensity(item.id) },
                  }, item.label)
                })),
              h('label', { className: 'sc-check' },
                h('input', {
                  type: 'checkbox', checked: includeOfficial,
                  onChange: function (event) { setIncludeOfficial(event && event.target ? event.target.checked === true : !includeOfficial) },
                }), '含官方组件'),
              h('button', { type: 'button', className: 'sc-btn', onClick: refresh, disabled: loading }, loading ? '体检中…' : '重新体检'),
              h('button', { type: 'button', className: 'sc-btn sc-btn-primary', onClick: exportMarkdown, disabled: !report }, '导出脱敏体检单'),
              h('span', { className: 'sc-ghdivider', 'aria-hidden': 'true' }),
              h('div', { className: 'sc-ghgroup' },
                h('a', {
                  className: 'sc-starbtn',
                  href: REPO_URL, target: '_blank', rel: 'noopener noreferrer',
                  title: '喜欢轻装 · 安检？去 GitHub 点个 Star（纯外链，本插件不联网、不写盘）',
                  'aria-label': '在 GitHub 给轻装 · 安检点个 Star（在新窗口打开）',
                },
                  h('span', { className: 'sc-starbtn-ring', 'aria-hidden': 'true' }),
                  h('span', { className: 'sc-starbtn-core', 'aria-hidden': 'true' },
                    h('span', { className: 'sc-starbtn-sheen', 'aria-hidden': 'true' })),
                  h('span', { className: 'sc-starbtn-star', 'aria-hidden': 'true' }, starIcon()),
                  h('span', { className: 'sc-starbtn-label' }, '求个 Star'),
                  h('span', { className: 'sc-ghslide', 'aria-hidden': 'true' },
                    h('span', { className: 'sc-ghslide-inner' }, '· 喜欢轻装安检？欢迎点亮'))),
                h('a', {
                  className: 'sc-feedbackbtn', href: ISSUES_URL, target: '_blank', rel: 'noopener noreferrer',
                  'aria-label': '在 GitHub 提交问题反馈（在新标签页打开）',
                },
                  feedbackIcon(),
                  h('span', { className: 'sc-feedbacktext' }, '反馈'),
                  h('span', { className: 'sc-ghslide', 'aria-hidden': 'true' },
                    h('span', { className: 'sc-ghslide-inner' }, '· 提个 Issue')))))))
      }

      function renderCockpit() {
        return h('section', { className: 'sc-hero' },
          h('div', { className: 'sc-herobody' },
            h('div', { className: 'sc-eyebrow' }, mode === 'dev-selfcheck' ? '发版自检 · 本地开发' : '日常安检 · 已装组件'),
            h('p', { className: 'sc-conclusion' }, headline),
            h('p', { className: 'sc-heronote' },
              mode === 'dev-selfcheck'
                ? '只看来源为本地的开发插件与你本机自写的技能，隐私 / 路径 / 围栏提醒全部展开。'
                : '只看会影响你的真实风险；发版自检类提醒已折叠，切到「发版自检」即可查看。'),
            h('div', { className: 'sc-stats' },
              h('div', { className: 'sc-stat sc-stat-high' },
                h('div', { className: 'sc-statlabel' }, '高危需核查'),
                h('div', { className: 'sc-statvalue' }, String(summary.high)),
                h('div', { className: 'sc-statnote' }, summary.high ? '建议逐条看详情再决定' : '当前没有高危项')),
              h('div', { className: 'sc-stat sc-stat-medium' },
                h('div', { className: 'sc-statlabel' }, '中危提醒'),
                h('div', { className: 'sc-statvalue' }, String(summary.medium)),
                h('div', { className: 'sc-statnote' }, summary.medium ? '知情即可，可按需处理' : '当前没有中危项')),
              h('div', { className: 'sc-stat' },
                h('div', { className: 'sc-statlabel' }, '已扫插件'),
                h('div', { className: 'sc-statvalue' }, String(summary.pluginsScanned)),
                h('div', { className: 'sc-statnote' }, mode === 'dev-selfcheck' ? '仅本地开发插件' : (includeOfficial ? '已包含官方内置组件' : '不含已跳过的官方组件'))),
              h('div', { className: 'sc-stat' },
                h('div', { className: 'sc-statlabel' }, '已扫技能'),
                h('div', { className: 'sc-statvalue' }, String(summary.skillsScanned)),
                h('div', { className: 'sc-statnote' }, mode === 'dev-selfcheck' ? '仅本机自写技能' : '含插件附带技能'))),
            summary.incomplete.length
              ? h('div', { className: 'sc-banner sc-banner-warn', style: { marginTop: '12px' } },
                h('div', { className: 'sc-banner-body' },
                  h('div', { className: 'sc-banner-title' }, '有 ' + summary.incomplete.length + ' 个组件没扫全，结论可能偏乐观'),
                  h('div', { className: 'sc-banner-hint' }, '扫描触到了文件数 / 体积 / 时间上限。可切到「深度」强度再体检一次。')))
              : null),
          h('div', { className: 'sc-boundary' }, '诚实边界：纯离线静态体检，不写配置、不读会话、不联网；无法替代运行期动态监测。'))
      }

      function renderError() {
        if (!error) return null
        return h('div', { className: 'sc-banner sc-banner-error', role: 'alert' },
          h('div', { className: 'sc-banner-body' },
            h('div', { className: 'sc-banner-title' }, errorTitle(error)),
            text(error.message) ? h('div', { className: 'sc-banner-hint' }, '后端说明：' + sanitizeExportText(text(error.message))) : null,
            h('div', { className: 'sc-banner-hint' }, errorHint(error)),
            text(error.detail) ? h('div', { className: 'sc-banner-hint' }, '技术详情（已脱敏）：' + sanitizeExportText(text(error.detail))) : null,
            h('div', { className: 'sc-banner-actions' },
              h('button', { type: 'button', className: 'sc-btn sc-btn-small', onClick: refresh }, '重新体检'))))
      }

      function renderWarnings() {
        var warnings = list(report && report.warnings)
        if (!warnings.length) return null
        return h('div', { className: 'sc-banner', role: 'status' },
          h('div', { className: 'sc-banner-body' },
            h('div', { className: 'sc-banner-title' }, '后端提示（' + warnings.length + '）'),
            warnings.slice(0, 5).map(function (item, index) {
              var message = typeof item === 'string' ? item : text(item && (item.message || item.text || item.reason))
              return h('div', { key: index, className: 'sc-banner-hint' }, sanitizeExportText(text(message, '（无内容）')))
            })))
      }

      function renderToolbar() {
        var sources = tab === 'skills' ? SKILL_SOURCES : PLUGIN_SOURCES
        var showFilters = tab === 'plugins' || tab === 'skills'
        return h('div', { className: 'sc-toolbar' },
          h('div', { className: 'sc-toolrow' },
            h('div', { className: 'sc-tabs', role: 'tablist' },
              TABS.map(function (item) {
                var count = ''
                if (item.id === 'risks') count = String(summary.risks.length)
                else if (item.id === 'plugins') count = String(pluginTargets.length)
                else if (item.id === 'skills') count = String(skillTargets.length)
                else count = String(summary.dismissedCount)
                return h('button', {
                  key: item.id, type: 'button', role: 'tab', className: 'sc-tab',
                  'aria-selected': tab === item.id ? 'true' : 'false',
                  onClick: function () { setTab(item.id); setSource('all'); setStatus('all') },
                }, item.label, h('span', { className: 'sc-count' }, count))
              })),
            showFilters
              ? h('div', { className: 'sc-search' },
                h('input', {
                  type: 'search', value: query, placeholder: '搜名称、规则或文件…', 'aria-label': '搜索',
                  'data-sc-focus': 'search',
                  onChange: function (event) { setQuery(event && event.target ? event.target.value : '') },
                }))
              : null),
          showFilters
            ? h('div', { className: 'sc-toolrow' },
              h('div', { className: 'sc-filters' },
                sources.map(function (item) {
                  return h('button', {
                    key: item.id, type: 'button', className: 'sc-filter',
                    'aria-pressed': source === item.id ? 'true' : 'false',
                    onClick: function () { setSource(item.id) },
                  }, item.label)
                })),
              h('div', { className: 'sc-filters' },
                STATUS_FILTERS.map(function (item) {
                  return h('button', {
                    key: item.id, type: 'button', className: 'sc-filter',
                    'aria-pressed': status === item.id ? 'true' : 'false',
                    onClick: function () { setStatus(item.id) },
                  }, item.label)
                })))
            : null)
      }

      function targetBadges(target, kind) {
        var badges = []
        badges.push(h(Badge, { key: 'src', className: 'sc-badge-source' }, kind === 'plugin' ? text(target.originLabel, '未知来源') : text(target.sourceLabel, '未知来源')))
        if (kind === 'plugin' && target.origin === 'local') badges.push(h(Badge, { key: 'dev', className: 'sc-badge-dev' }, '本地开发'))
        if (kind === 'skill' && target.isLocalAuthor === true) badges.push(h(Badge, { key: 'dev', className: 'sc-badge-dev' }, '本机自写'))
        if (kind === 'plugin' && target.origin === 'git') badges.push(h(Badge, { key: 'pin', className: target.gitPinned === true ? 'sc-badge-clean' : 'sc-badge-medium' }, target.gitPinned === true ? '已锁版本' : '未锁版本'))
        var state = effectiveStatus(target, mode, dismissed)
        badges.push(h(Badge, { key: 'st', className: 'sc-badge-' + state }, statusLabel(state)))
        return badges
      }

      function renderTargetCard(target, kind) {
        var stats = target.scanStats || {}
        var findings = visibleFindings(target, mode).filter(function (finding) { return !dismissed[text(finding.fingerprint)] })
        var meta = []
        if (kind === 'plugin') {
          if (text(target.version)) meta.push('v' + text(target.version))
          if (text(target.originDetail)) meta.push(text(target.originDetail))
        } else {
          if (text(target.ownerPlugin)) meta.push('来自插件 ' + text(target.ownerPlugin))
          meta.push('附带脚本 ' + (Number(target.scriptCount) || 0) + ' 个')
        }
        meta.push('已扫 ' + (Number(stats.filesScanned) || 0) + ' 文件 / ' + formatBytes(stats.bytesRead))
        if (stats.truncated === true || stats.incomplete === true) meta.push('扫描未完整')
        return h('article', { className: 'sc-item', key: target.id },
          h('div', { className: 'sc-itemmain' },
            h('div', { className: 'sc-itembody' },
              h('div', { className: 'sc-topline' },
                h('button', {
                  type: 'button', className: 'sc-name', 'data-sc-focus': 'card-' + kind + '-' + text(target.id),
                  onClick: function () { setDrawer({ kind: kind, id: target.id }) },
                }, text(target.name, '（未命名）')),
                targetBadges(target, kind)),
              text(target.description) ? h('p', { className: 'sc-purpose' }, text(target.description)) : null,
              h('div', { className: 'sc-meta' }, meta.map(function (item, index) {
                return h('span', { key: index, className: 'sc-chip' }, item)
              })),
              findings.length
                ? h('div', { className: 'sc-meta' }, findings.slice(0, 3).map(function (finding) {
                  return h('span', { key: text(finding.fingerprint) || text(finding.ruleId), className: 'sc-chip' },
                    severityLabel(finding.severity) + ' · ' + text(finding.title, text(finding.ruleId)))
                }))
                : null,
              target.skipped === true
                ? h('p', { className: 'sc-purpose' }, '未扫描：' + skipReasonLabel(target.skipReason))
                : null)))
      }

      function renderRisks() {
        if (!summary.risks.length) {
          return h('div', { className: 'sc-empty' }, summary.dismissedCount
            ? '当前模式下没有待处理的风险；已忽略的提醒可以在「已忽略」里恢复。'
            : '当前模式下没有发现风险。')
        }
        return h('div', { className: 'sc-list' }, summary.risks.map(function (item) {
          var finding = item.finding
          return h('button', {
            key: text(finding.fingerprint) || text(item.target.id) + text(finding.ruleId),
            type: 'button', className: 'sc-risk', 'data-sc-focus': 'risk-' + text(finding.fingerprint),
            onClick: function () { setDrawer({ kind: item.kind, id: item.target.id }) },
          },
            h('div', { className: 'sc-riskhead' },
              h(Badge, { className: 'sc-badge-' + text(finding.severity, 'medium') }, severityLabel(finding.severity)),
              h('span', { className: 'sc-risktitle' }, text(finding.title, text(finding.ruleId))),
              h('span', { className: 'sc-riskwhere' }, text(item.target.name) + ' · ' + formatLocation(finding.file, finding.line))),
            h('p', { className: 'sc-risktext' }, text(finding.plainReason, '这条提醒没有附带说明。')))
        }))
      }

      function renderDismissed() {
        var keys = Object.keys(dismissed)
        if (!keys.length) return h('div', { className: 'sc-empty' }, '还没有忽略任何提醒。')
        return h('div', { className: 'sc-list' },
          keys.map(function (fingerprint) {
            var entry = dismissed[fingerprint] || {}
            return h('div', { key: fingerprint, className: 'sc-item' },
              h('div', { className: 'sc-itemmain' },
                h('div', { className: 'sc-itembody' },
                  h('div', { className: 'sc-topline' },
                    h('span', { className: 'sc-risktitle' }, text(entry.title, '（已忽略提醒）')),
                    h(Badge, { className: 'sc-badge-skipped' }, text(entry.ruleId, '未知规则'))),
                  h('p', { className: 'sc-purpose' }, text(entry.targetName, '未知组件') + ' · 忽略于 ' + text(entry.at, '未知时间')),
                  h('div', { className: 'sc-meta' },
                    h('button', { type: 'button', className: 'sc-btn sc-btn-small', onClick: function () { restoreFingerprint(fingerprint) } }, '恢复提醒')))))
          }),
          h('div', null,
            h('button', { type: 'button', className: 'sc-btn sc-btn-small', onClick: restoreAll }, '全部恢复')))
      }

      function renderFinding(target, finding) {
        var fingerprint = text(finding.fingerprint)
        var isDismissed = Boolean(fingerprint && dismissed[fingerprint])
        return h('div', { key: fingerprint || text(finding.ruleId) + text(finding.file), className: 'sc-finding' + (finding.severity === 'high' ? ' sc-finding-high' : '') },
          h('div', { className: 'sc-riskhead' },
            h(Badge, { className: 'sc-badge-' + text(finding.severity, 'medium') }, severityLabel(finding.severity)),
            h('span', { className: 'sc-risktitle' }, text(finding.title, text(finding.ruleId))),
            h('span', { className: 'sc-chip' }, text(finding.categoryLabel, text(finding.category)))),
          h('div', { className: 'sc-loc' }, formatLocation(finding.file, finding.line)),
          h('p', { className: 'sc-advice' }, text(finding.plainReason, '这条提醒没有附带说明。')),
          text(finding.excerpt) ? h('pre', { className: 'sc-code' }, h('code', null, text(finding.excerpt))) : null,
          list(finding.evidence).length
            ? h('div', { className: 'sc-chips' }, list(finding.evidence).map(function (item, index) {
              return h('span', { key: index, className: 'sc-chip' }, text(item))
            }))
            : null,
          text(finding.advice) ? h('p', { className: 'sc-advice' }, '处理建议：' + text(finding.advice)) : null,
          h('div', { className: 'sc-meta' },
            isDismissed
              ? h('button', { type: 'button', className: 'sc-btn sc-btn-small', onClick: function () { restoreFingerprint(fingerprint) } }, '恢复提醒')
              : h('button', { type: 'button', className: 'sc-btn sc-btn-small', onClick: function () { dismissFinding(target, finding) } }, '已知情 · 忽略')))
      }

      function renderDrawer() {
        if (!drawerTarget) return null
        var kind = drawerKind
        var stats = drawerTarget.scanStats || {}
        var findings = visibleFindings(drawerTarget, mode)
        var command = kind === 'plugin' ? uninstallCommand(hostProfile, drawerTarget.name) : ''
        var observations = list(drawerTarget.observations)
        var declaredRaw = drawerTarget.declaredCapabilities
        var declared = list(declaredRaw)
        var declaredNote = kind !== 'plugin'
          ? '技能不声明能力。'
          : (declaredRaw === null || declaredRaw === undefined)
            ? '未声明 dsh.capabilities。'
            : (declared.length ? '' : '已声明空权限清单（dsh.capabilities 为空数组）。')
        var observed = list(drawerTarget.observedCapabilities)
        var domains = list(drawerTarget.outboundDomains)
        return h('div', {
          className: 'sc-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': text(drawerTarget.name) + ' 详情',
          onClick: function (event) { if (event && event.target === event.currentTarget) setDrawer(null) },
        },
          h('div', { className: 'sc-drawerpanel' },
            h('div', { className: 'sc-drawerhead' },
              h('div', { style: { flex: '1 1 auto', minWidth: 0 } },
                h('h2', { className: 'sc-drawertitle' }, text(drawerTarget.name, '（未命名）')),
                h('div', { className: 'sc-meta' }, targetBadges(drawerTarget, kind)),
                h('div', { className: 'sc-meta' },
                  h('span', { className: 'sc-chip' }, '已扫 ' + (Number(stats.filesScanned) || 0) + ' 文件'),
                  h('span', { className: 'sc-chip' }, formatBytes(stats.bytesRead)),
                  h('span', { className: 'sc-chip' }, stats.truncated === true || stats.incomplete === true ? '扫描被截断' : '扫描完整'))),
              h('button', { type: 'button', className: 'sc-btn sc-btn-small', ref: drawerCloseRef, 'data-sc-focus': 'drawer-close', onClick: closeDrawer }, '关闭 (Esc)')),
            h('div', { className: 'sc-drawerbody' },
              text(drawerTarget.description) ? h('p', { className: 'sc-advice' }, text(drawerTarget.description)) : null,
              drawerTarget.skipped === true
                ? h('div', { className: 'sc-banner' },
                  h('div', { className: 'sc-banner-body' },
                    h('div', { className: 'sc-banner-title' }, '这个组件本次没有扫描'),
                    h('div', { className: 'sc-banner-hint' }, skipReasonLabel(drawerTarget.skipReason))))
                : null,
              list(stats.reasons).length
                ? h('div', { className: 'sc-banner sc-banner-warn' },
                  h('div', { className: 'sc-banner-body' },
                    h('div', { className: 'sc-banner-title' }, '扫描未完整'),
                    h('div', { className: 'sc-banner-hint' }, list(stats.reasons).join('、'))))
                : null,
              command && findings.length
                ? h('div', { className: 'sc-finding' },
                  h('p', { className: 'sc-section' }, '纯只读处置指引'),
                  h('p', { className: 'sc-advice' }, '轻装 · 安检不会替你执行任何命令。若你确认这个插件有问题，可以自己复制下面的命令去卸载：'),
                  h('code', { className: 'sc-command' }, command),
                  h('div', { className: 'sc-meta' },
                    h('button', {
                      type: 'button', className: 'sc-btn sc-btn-small',
                      onClick: function () {
                        copyTextToClipboard(command).then(function (ok) {
                          flashToast(ok ? '卸载命令已复制（轻装 · 安检不会自动执行）' : '复制失败，请手动选中命令')
                        })
                      },
                    }, '复制卸载命令')))
                : null,
              h('p', { className: 'sc-section' }, '风险清单（' + findings.length + '）'),
              findings.length
                ? findings.map(function (finding) { return renderFinding(drawerTarget, finding) })
                : h('div', { className: 'sc-empty' }, '当前模式下这个组件没有需要处理的风险。'),
              h('details', { className: 'sc-details' },
                h('summary', null, '客观能力透视（非告警）'),
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' } },
                  h('div', null,
                    h('p', { className: 'sc-section' }, '声明能力'),
                    declared.length
                      ? h('div', { className: 'sc-chips' }, declared.map(function (item, index) { return h('span', { key: index, className: 'sc-chip' }, text(item)) }))
                      : h('p', { className: 'sc-advice' }, declaredNote)),
                  h('div', null,
                    h('p', { className: 'sc-section' }, '观察到的能力'),
                    observed.length
                      ? h('div', { className: 'sc-chips' }, observed.map(function (item, index) { return h('span', { key: index, className: 'sc-chip' }, text(item)) }))
                      : h('p', { className: 'sc-advice' }, '没有观察到文件写入、外连或命令执行行为。')),
                  h('div', null,
                    h('p', { className: 'sc-section' }, '外连域名'),
                    domains.length
                      ? h('div', { className: 'sc-chips' }, domains.map(function (item, index) { return h('span', { key: index, className: 'sc-chip' }, text(item)) }))
                      : h('p', { className: 'sc-advice' }, '没有发现外部域名。')),
                  h('div', null,
                    h('p', { className: 'sc-section' }, '客观观察（' + observations.length + '）'),
                    observations.length
                      ? h('div', { className: 'sc-list' }, observations.map(function (item, index) {
                        return h('div', { key: index, className: 'sc-obs' },
                          h('span', { className: 'sc-obstitle' }, text(item.label, text(item.kind, '观察'))),
                          h('p', { className: 'sc-obstext' }, text(item.summary, '')),
                          text(item.file) ? h('span', { className: 'sc-loc' }, formatLocation(item.file, item.line)) : null)
                      }))
                      : h('p', { className: 'sc-advice' }, '没有额外观察项。')))))))
      }

      function renderBody() {
        if (loading && !report) {
          return h('div', { className: 'sc-list' },
            h('div', { className: 'sc-skeleton' }), h('div', { className: 'sc-skeleton' }), h('div', { className: 'sc-skeleton' }))
        }
        if (tab === 'risks') return renderRisks()
        if (tab === 'plugins') {
          return pluginTargets.length
            ? h('div', { className: 'sc-list' }, pluginTargets.map(function (target) { return renderTargetCard(target, 'plugin') }))
            : h('div', { className: 'sc-empty' }, '没有符合条件的插件。')
        }
        if (tab === 'skills') {
          return skillTargets.length
            ? h('div', { className: 'sc-list' }, skillTargets.map(function (target) { return renderTargetCard(target, 'skill') }))
            : h('div', { className: 'sc-empty' }, '没有符合条件的技能。')
        }
        return renderDismissed()
      }

      return h('div', { className: 'sc-root' },
        renderTop(),
        h('div', { className: 'sc-body' },
          h('div', { className: 'sc-bodyinner' },
            renderError(),
            error && !report ? null : renderCockpit(),
            error && !report ? null : renderWarnings(),
            error && !report ? null : renderToolbar(),
            error && !report ? null : renderBody())),
        renderDrawer(),
        toast ? h('div', { className: 'sc-toast', role: 'status' }, toast) : null)
    }

    return {
      name: 'dsh-safe-check',
      inject: ['slots'],
      apply: function (ctx) {
        ensureStyle()
        if (!ctx || !ctx.slots || typeof ctx.slots.inject !== 'function' || typeof ctx.slots.register !== 'function') {
          try { console.warn('[safe-check] slots service missing') } catch (_) {}
          return
        }
        var disposers = []
        function push(fn) {
          try {
            var disposer = fn()
            if (typeof disposer === 'function') disposers.push(disposer)
          } catch (error) {
            try { console.warn('[safe-check] slot registration failed', error) } catch (_) {}
          }
        }
        push(function () {
          return ctx.slots.inject(SLOT_PANEL_LIST, function () {
            return ctx.slots.register({ name: SLOT_PANEL_LIST, id: PANEL_ID, order: 24, label: function () { return '轻装 · 安检' } }, Icon)
          })
        })
        push(function () {
          return ctx.slots.inject(SLOT_MAIN, function () {
            return ctx.slots.register({ name: SLOT_MAIN, key: PANEL_ID }, SafeCheckPanel)
          })
        })
        if (typeof ctx.effect === 'function') {
          ctx.effect(function () {
            return function () {
              disposers.forEach(function (dispose) { try { dispose() } catch (_) {} })
              disposers = []
            }
          })
        }
      },
    }
  }

  /* 只读纯函数测试钩子：仅当沙箱显式置 window.__SAFE_CHECK_TESTING__ === true 时挂载；
     默认真实浏览器与 DSH 宿主中 window.__safeCheckTestExports 恒为 undefined（零全局污染）。 */
  if (typeof window !== 'undefined' && window.__SAFE_CHECK_TESTING__ === true) {
    try {
      window.__safeCheckTestExports = Object.freeze({
        PANEL_ID: PANEL_ID,
        REPO_URL: REPO_URL,
        ISSUES_URL: ISSUES_URL,
        SLOT_PANEL_LIST: SLOT_PANEL_LIST,
        SLOT_MAIN: SLOT_MAIN,
        DISMISSED_KEY: DISMISSED_KEY,
        PREFS_KEY: PREFS_KEY,
        API_REPORT: API_REPORT,
        API_HEALTH: API_HEALTH,
        THEME_VARS: Object.freeze({ light: Object.freeze(Object.assign({}, THEME_VARS.light)), dark: Object.freeze(Object.assign({}, THEME_VARS.dark)) }),
        STYLE_TEXT: STYLE_TEXT,
        MODES: Object.freeze(MODES.map(function (item) { return Object.freeze(Object.assign({}, item)) })),
        TABS: Object.freeze(TABS.map(function (item) { return Object.freeze(Object.assign({}, item)) })),
        normalizeMode: normalizeMode,
        normalizeIntensity: normalizeIntensity,
        normalizePrefs: normalizePrefs,
        parsePrefs: parsePrefs,
        readPrefs: readPrefs,
        writePrefs: writePrefs,
        parseDismissed: parseDismissed,
        readDismissed: readDismissed,
        writeDismissed: writeDismissed,
        findingInMode: findingInMode,
        targetInMode: targetInMode,
        visibleFindings: visibleFindings,
        effectiveStatus: effectiveStatus,
        filterTargets: filterTargets,
        sortTargets: sortTargets,
        collectRiskItems: collectRiskItems,
        summarize: summarize,
        headlineFor: headlineFor,
        skipReasonLabel: skipReasonLabel,
        focusByKey: focusByKey,
        formatBytes: formatBytes,
        formatLocation: formatLocation,
        uninstallCommand: uninstallCommand,
        sanitizeExportText: sanitizeExportText,
        buildMarkdownReport: buildMarkdownReport,
        classifyHttpFailure: classifyHttpFailure,
        errorTitle: errorTitle,
        errorHint: errorHint,
        severityLabel: severityLabel,
        statusLabel: statusLabel,
        createPanelPlugin: createPanelPlugin,
      })
    } catch (_) {}
  }

  if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
    window.__ModuleLoader__.load({ id: 'dsh-safe-check', factory: function (require) { return createPanelPlugin(require('react')) } })
  }
})()
