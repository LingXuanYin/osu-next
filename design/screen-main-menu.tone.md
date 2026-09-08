# 主菜单定下的令牌基调（供 06 选歌页 / 07 游玩 HUD 沿用）

来源：`design/screen-main-menu.html`（05 号票）。这是纯文本笔记，供后续票的 agent 直接读，不是渲染页面；
渲染版的完整推导/引用见 `screen-main-menu.html` 自身的 CSS 注释与页面末尾章节，这里只收敛成可执行的规则。

## 1. 色相驱动统一走 `--ov-hue` / `--accent-h`，不要另起色相

- 屏幕根节点挂 `data-theme="<screen-slug>"`，让 `_tokens.css` 底部已声明的 `[data-theme='...']` 规则接管
  `--ov-hue`（主菜单=268，选歌=176，结算=38，设置=222，逐字对应 `src/design/overlayColourProvider.ts` 的
  `SCREEN_HUES`）。屏幕内任何"这个屏幕专属"的强调色，一律写成 `hsl(var(--ov-hue) <S> <L> / <A>)`，不要新开
  一个独立的色相字面量——03 号票已经把 25 个具名色槽（`--ov-colour0..4`/`--ov-light1..4`/`--ov-dark1..6`/
  `--ov-background1..6` 等）铺好了，缺档位先看这张表里有没有能用的，没有再考虑新增，不要绕开它直接写
  `hsl(268 ...)` 字面量（本页 `.mm-logo`/`.mm-flash`/`.mm-star` 用的是 `--accent-h` 而不是 `--ov-hue`，
  是因为它们是"品牌身份色"语境——03 号票裁定过品牌色=主菜单色相，逐屏专属的内容色块才应该用 `--ov-hue`）。

## 2. 中性容器：渐变 + `--border-strong` + 冷灰柔光

04 号票在按钮/面板/对话框/提示条上验证过、本页在 `.menu-stage`/`.mm-ticker`/`.mm-tip` 上原样复用的配方：

```css
background: linear-gradient(165deg, var(--surface-N), var(--surface-M));
border: 1px solid var(--border-strong);
box-shadow: var(--shadow-inset-highlight), var(--shadow-{sm,md,lg}), 0 10px 30px hsl(245 20% 75% / 0.14);
```

**不要**回退到单一 `--shadow-*` 黑影 + `--border-subtle`——在 `--surface-1`/`--ov-background6` 这种近黑舞台
底色上，黑色阴影不透明度怎么调都读不出来，`--border-subtle` 也淡到看不出容器边界。这不是"这次没调好"，是这三档
`--shadow-*` token 本身的设计前提（对齐官方 `EdgeEffectType.Shadow`）只在浅色/多彩背景上成立。三轮截图已经在
04 号票和本票各验证过一次，06/07 不需要重新踩这个坑再发现一次。

## 3. 彩色/发光元素：同色相柔光 + `mix-blend-mode: plus-lighter`

任何要表达"发光/能量/强调"的彩色元素（本页的 logo 泛光、侧翼闪光、频谱环、星幕喷泉），用
`mix-blend-mode: plus-lighter` 近似官方 `BlendingParameters.Additive`，而不是普通的不透明色块叠加——
在深色画布上，加法混合是"真的会亮"的观感来源，普通 alpha 混合做不出这个效果。阴影/柔光部分延续第 2 条的
"同色相柔光"（例：`0 8px 24px hsl(var(--accent-h) 70% 50% / .22)`），不要用黑色阴影。

## 4. 关键帧内跨段变缓动，必须写字面 `cubic-bezier()`

`@keyframes` 规则内，如果同一个动画的不同阶段要用不同缓动（例如"攻击段无缓动，衰减段用 `--ease-in-quad`"），
**在该阶段起点那一帧显式写 `animation-timing-function: cubic-bezier(...)` 字面值**，并注释标明它等价于哪个
token。Chromium 不解析 `@keyframes` 单帧里 `animation-timing-function` 的 `var()`，会静默退回整条动画的默认
缓动——这条坑 04 号票在 toast 组件上踩过一次（`component-toast.html` 的 `.motion-toast-loop` 注释），本票在
logo 心跳脉动 / 侧翼闪光衰减两处又各踩了一次预防性检查。**只有整条动画从头到尾只用一种缓动时，才能在
`animation` 简写属性里直接写 `var(--ease-...)`**（这种写法没有 bug，`component-button.html` 的
`.motion-hover-loop` 已经验证过）。

## 5. 新令牌命名：`--duration-<语义>` / `--ease-<方向>-<曲线>`

本票新增的 13 个 token（`--ease-out-expo`/`--ease-out-quad`/`--ease-in-quad`/`--ease-in-sine`、
`--duration-idle-collapse`/`--duration-menu-expand`/`--duration-band-grow`/`--duration-logo-track`/
`--duration-logo-shrink`/`--duration-logo-impact`/`--duration-logo-flash`/`--duration-flash-attack`/
`--duration-idle-heartbeat`）延续 03/04 号票已有的命名规则，都加在 `design/_tokens.css` **与**
`src/app.css` 的同一位置（`--duration-toast-exit` 之后、`--shear-factor` 之前），两份文件必须逐字同步——
改一处忘了改另一处，`design/` 下的预览卡会用旧值，`src/` 里的真实实现会用新值，两边观感对不上却查不出原因。

## 6. 静息心跳：没有真实音频源时退回固定 60 BPM

`--duration-idle-heartbeat`（1000ms）= 官方 `TimingControlPoint.DEFAULT` 的 60 BPM，是
`.scratch/rebuild/drafts/12-shell-navigation.md` §2.8 记录的既有跨屏不变量（"没有相关谱面播放时退回这个固定
心跳"），不是本票新发明的。06（选歌页，有谱面选中时应该用真实 BPM）、07（游玩 HUD，理论上全程有真实音轨）都
要接这同一个 token 做"没有数据时的兜底"，不要各自发明一个新的静息周期。

## 7. 具体到本屏的取舍，06/07 不必照抄但要知道存在

- 频谱环只画官方 5 轮重叠里的 1 轮（`bars_per_visualiser=200` 逐字，`visualiser_rounds=5` 未实现），
  `bar_length=600` 相对官方 logo 原生直径的换算比例（≈1.3043）是从相邻常量 `IntroSequence.logo_size=460`
  反推的，不是核实到的精确值——如果 06/07 也要挂频谱环（票据 F-SHELL-005 说两屏共用同一个组件），直接复用
  这份换算，不要重新猜一次。
- 星幕喷泉粒子数从官方 240/秒×0.8s≈192 颗降到 18 颗（静态稿降密度，保留"连续喷发"观感），真实实现阶段
  应该按性能预算决定要不要提到更接近官方密度。
- 主菜单按钮只剩 2 个（开始游玩/设置），编辑器/多人/在线浏览/退出均因 `spec.md` Out of Scope 或
  "网页语境无对应物"未实现——这是本屏的功能面裁剪，不是动效/令牌基调的一部分，06/07 各自的按钮数量按各自
  屏幕的真实功能面走，不需要也是 2 个。
