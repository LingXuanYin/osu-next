// 令牌用量扫描（46a；46 号票审计「有令牌，但消费端可以绕过它」）。
//
// `designTokensSync.test.mts` 只比较 `design/_tokens.css` 与 `src/app.css` **两份文件之间**的令牌，不看组件有没有用对名字。
// 结果是 2026-10-19 之前有 7 个被组件消费、却从没定义过的令牌（`--surface-0`、`--surface-hover`、`--danger-surface`、`--danger-text`、
// `--font-size-heading` / `-sm` / `-xs`，后三个后来删了）：当时它们靠 `var(--x, 回退字面量)` 的回退值活着，改令牌不会生效，而 `npm run check` 当时全绿。
//
// 这条测试把「靠人记得」换成「用错名字就红」：
//   · `src/**/*.svelte` 与 `src/**/*.ts` 里每一个 `var(--x)` / `var(--x, …)` 的 `x`，必须在 `src/app.css` 里声明过，
//     或者在下面 `LOCAL_VARIABLES` 白名单里（组件/模块自己运行期写出来的局部变量）；
//   · 白名单**自己也被测**：被引用着的每一条，都要在它声明的那个文件里真的找得到声明；不能同时又在 `app.css` 里有定义（那就该删掉这一条）、
//     不能重复；当前树里没人引用的条目只给诊断（在制分支会带来/带走变量，不能因此把别人的合并变红）——所以白名单不会悄悄烂成一份没人对得上的清单。
//
// 扫描认的引用写法共四种（别的写法认不出来，新增写法时同步改这里）：
//   1. `var(--x)` / `var(--x, …)`；
//   2. `getPropertyValue('--x')`——canvas 这类读不了 `var()` 的地方现取令牌色（画布一类的调用点）；
//   3. `var(--prefix-${…})` 这种带模板插值的动态名：只核对「`--prefix-` 开头的令牌至少声明过一个」；
//   4. 引用令牌**名字**的字符串字面量，但只扫 `INDIRECT_FILES` 里点名的文件（那些文件返回 `'--rank-f'` 这样的名字，
//      由 `Results.svelte` 拼成 `var(${name})`）；其余文件里的带引号字符串不扫，避免把注释、CLI 参数当成令牌。
// 注释（`/* */`、`<!-- -->`、整行 `//`）先剥掉再扫——注释里写的 `var(--x)` 只是说明文字。行尾的 `//` 注释不剥（可能误伤 `https://`）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url))
const SRC_ROOT = join(REPO_ROOT, 'src')

/** 扫描范围：`src/` 下的 `.svelte` 与 `.ts`（不含 `.d.ts`；`.test.mts` 不是产品代码，不扫）。 */
const SCANNED_EXTENSIONS = /\.(svelte|ts)$/

/** 返回名字的字符串字面量（引用写法 4）只扫这两个文件。 */
const INDIRECT_FILES: readonly string[] = ['src/screens/resultsRank.ts', 'src/screens/resultsBreakdown.ts']

/**
 * 局部变量白名单：不在 `app.css` 里声明、由消费它的组件/模块自己在运行期写出来的自定义属性。
 * `declaredIn` 是真正写出它们的文件（测试会去那个文件里核对声明），`how` 说明是怎么写出来的。
 * 消费这些变量的文件可以不止一个（比如 `--ss-u` 由 `songSelectLayout.ts` 写在选歌页根节点上，成绩卡、加载屏都读它）。
 */
interface LocalVariableGroup {
  readonly declaredIn: string
  readonly how: string
  readonly names: readonly string[]
}

const LOCAL_VARIABLES: readonly LocalVariableGroup[] = [
  {
    declaredIn: 'src/screens/breakOverlay/BreakOverlay.svelte',
    how:
      '休息段覆盖层（100）：`--break-u`（官方单位）、`--break-glow` / `--break-yellow` / `--break-yellow-light`（官方色值）、`--break-size` / `--break-blur`（箭头图标大小与模糊半径）、`--break-bar-box` / `--break-bar-width`（剩余时间条的外框与圆条宽）写在组件自己的 CSS 规则里；' +
      '`--break-fade`、`--break-adjust`、`--break-fraction`、`--break-offset`、`--break-slide` 是 Svelte 的 `style:--x={…}` 指令，由谱面时间的模型读数逐帧写出',
    names: [
      '--break-adjust',
      '--break-bar-box',
      '--break-bar-width',
      '--break-blur',
      '--break-fade',
      '--break-fraction',
      '--break-glow',
      '--break-offset',
      '--break-size',
      '--break-slide',
      '--break-u',
      '--break-yellow',
      '--break-yellow-light',
    ],
  },
  {
    declaredIn: 'src/screens/menu/Intro.svelte',
    how: '开屏欢迎语（`introWelcomeFit.ts`）：`--welcome-fit` 是 Svelte 的 `style:--welcome-fit={…}` 指令，由挂载与 resize 时量出的「宽度放得下」系数写出；`--welcome-u` 写在 `.intro-welcome-text` 的 CSS 规则里（= `--u` 乘系数）',
    names: ['--welcome-fit', '--welcome-u'],
  },
  {
    declaredIn: 'src/shell/VolumeOverlay.svelte',
    how: '音量条自己的 CSS 规则：`.vm` / `.vm-master` 写 `--vm-colour`（每根条的主色）与默认 `--vm-size`，`.vm-mute` 写 `--vm-mute-bg`；每根条的直径由模板里的 `style="--vm-size: …px"` 覆盖',
    names: ['--vm-colour', '--vm-mute-bg', '--vm-size'],
  },
  {
    declaredIn: 'src/shell/beatSync.ts',
    how:
      '`attachBeatSync` 用 `setProperty` 写：`--beat-pulse` 每帧写在挂载节点（或调用方给的逐帧节点）上，46b 起登记为不继承的 `<number>`（`registerBeatFrameProperties`）；' +
      '`--beat-length` 写在挂载节点上，46b 起先用 `getPropertyValue` 读回现有行内值、拍长变了才写',
    names: ['--beat-length', '--beat-pulse'],
  },
  {
    declaredIn: 'src/screens/menu/MainMenu.svelte',
    how: '`--flash-alpha`、`--mm-row-offset`（D308 的按钮行偏移）、`--mm-bottom-scale` / `--mm-bottom-alpha`（D319 退场时底部元素组的缩放与淡出）都是 Svelte 的 `style:--x={…}` 指令；`--mm-expand-delay` 写在 `.menu-stage` 的 CSS 规则里，`MainMenuButton.svelte` 经继承来读',
    names: ['--flash-alpha', '--mm-bottom-alpha', '--mm-bottom-scale', '--mm-expand-delay', '--mm-row-offset'],
  },
  {
    declaredIn: 'src/screens/menu/MainMenuButton.svelte',
    how: '#87：`--mm-button-width`（按钮展开宽度，官方单位：Roam 占官方 Multi 的位置、没有 padding 为 140，其余 160）是 Svelte 的 `style:--x={…}` 指令，写在按钮根节点上',
    names: ['--mm-button-width'],
  },
  {
    declaredIn: 'src/screens/roam/RoamStage.svelte',
    how: '#87 PR-C：`--rs-bar`（漫游台页脚三个石墨按钮底边 3px 色条的颜色）写在组件自己的 CSS 规则里（`.rs-fbtn.is-mods` 等三条）',
    names: ['--rs-bar'],
  },
  {
    declaredIn: 'src/shell/Triangles.svelte',
    how: '三角纹原语的行内样式（285 起是一个画布）：`style:--tri-u={…}`（一个单位的 CSS 长度）与 `style:--tri-pad={…}`（`ClampAxes = Y` 时画布左右宽出的单位数）指令写在层根节点上',
    names: ['--tri-pad', '--tri-u'],
  },
  {
    declaredIn: 'src/scores/DrawableRank.svelte',
    how: '评级小牌字母的描边（43v）：`style:--rank-edge={…}`（描边色，取自 app.css 的 `--rank-edge-<评级>` 令牌）与 `style:--rank-edge-w={…}`（描边宽，`cqh`）指令写在字母节点上',
    names: ['--rank-edge', '--rank-edge-w'],
  },
  {
    declaredIn: 'src/screens/menu/Intro.svelte',
    how: '`style:--intro-ruleset-scale={…}` 指令',
    names: ['--intro-ruleset-scale'],
  },
  {
    declaredIn: 'src/design/screenUnits.ts',
    how: '两个全局缩放单位（46c）：`installScreenUnitWriter` 把 `screenUnitCssVars()` 返回的 `--s1`、`--u` 用 `setProperty` 写在 `:root`（`main.ts` 挂载前装上，随 resize 重写）。' +
      '`LeaderboardPanel.svelte` 在成绩卡上另声明了一个同名的局部 `--u: var(--ss-u, 1px)`，在卡内遮住全局值（两者同一视口下数值相同）',
    names: ['--s1', '--u'],
  },
  {
    declaredIn: 'src/settings/OffsetWizard.svelte',
    how: '`style:--pulse={…}` 指令写在敲击区按钮上（0..1，每帧按时钟读数算的节拍脉冲），`.wizard-pad-ring` / `.wizard-pad-core` 读它',
    names: ['--pulse'],
  },
  {
    declaredIn: 'src/scores/LeaderboardPanel.svelte',
    how: '成绩卡自己的 CSS 规则（`--lb-*` 等派生值）与 `setProperty` 写的 `--lb-ghost-delay`',
    names: ['--lb-card-bg', '--lb-ghost-delay', '--lb-i', '--lb-pad-bottom-eff', '--lb-perfect', '--lb-rank', '--lb-shear', '--lb-slab-bg'],
  },
  {
    declaredIn: 'src/scores/leaderboardCardLayout.ts',
    how: '`leaderboardCssVars()` 返回的 `--lb-*: 值` 样式串，面板把它写在 `.lb-wedge` 的 `style` 上（官方几何常量，无单位的单位数）',
    names: [
      '--lb-card-gap', '--lb-card-h', '--lb-compact-scale', '--lb-fade-bottom-alpha', '--lb-fade-bottom-len', '--lb-fade-top-len',
      '--lb-grade-w', '--lb-hit-slop', '--lb-hover-ms', '--lb-in-delay0', '--lb-in-dx', '--lb-in-ms', '--lb-in-step', '--lb-out-dx',
      '--lb-out-ms', '--lb-pad-bottom', '--lb-pad-left', '--lb-pad-top', '--lb-ph-fade-ms', '--lb-ph-scale-ms', '--lb-ph-scale0',
      '--lb-pop-ms', '--lb-radius', '--lb-rank-w', '--lb-right-w',
    ],
  },
  {
    declaredIn: 'src/shell/ContextMenu.svelte',
    how: '右键菜单自己的 CSS 规则（`--cm-bg`、`--cm-hover` 写在 `.cm` 上）与 `style:--cm-u={…}` 指令（官方 1 单位对应的像素，由宿主经 `unit` 传入：菜单挂在 `body` 下，读不到选歌页的 `--ss-u`）',
    names: ['--cm-bg', '--cm-hover', '--cm-u'],
  },
  {
    declaredIn: 'src/shell/Dropdown.svelte',
    how: '共用下拉的 `style:--dd-u={…}` 指令（官方 1 单位对应的 CSS 长度：触发器根节点上由宿主经 `unit` 传入，菜单挂在 `body` 下，打开时把它折成 px 写到菜单上）',
    names: ['--dd-u'],
  },
  {
    declaredIn: 'src/screens/loader/PlayerLoader.svelte',
    how: '加载屏的逐帧动画值由 `setProperty` 写在根节点上；`--loader-footer-reserve` 是 `style:--loader-footer-reserve={…}` 指令；' +
      '`--loader-u`（本屏一个官方单位）与 `--loader-toolbar`（为工具栏让出的高）的缺省写在根节点的 CSS 规则里，脚本按工具栏此刻的高用 `style:` 指令覆盖（46c、151）',
    names: [
      '--loader-backdrop-alpha', '--loader-backdrop-brightness', '--loader-blocked-alpha', '--loader-card-alpha', '--loader-card-offset',
      '--loader-content-alpha', '--loader-content-scale', '--loader-footer-edge', '--loader-footer-reserve', '--loader-footer-slide',
      '--loader-metadata-alpha', '--loader-quick-black-alpha', '--loader-side-alpha', '--loader-side-bottom', '--loader-side-offset', '--loader-stars-alpha',
      '--loader-toolbar', '--loader-u',
    ],
  },
  {
    declaredIn: 'src/screens/loader/LoaderSettingsGroup.svelte',
    how: '`style:--lsg-gray={…}` 指令（组头的灰度：展开 1、折叠 0.7，`SettingsToolboxGroup.cs:194`）',
    names: ['--lsg-gray'],
  },
  {
    declaredIn: 'src/screens/loader/LoaderSettingsGroups.svelte',
    how: '`style:--lsi-v={…}` 指令（滑条当前值 0–1，数值提示据此定位到 nub 上方）',
    names: ['--lsi-v'],
  },
  {
    declaredIn: 'src/shell/LoadingSpinner.svelte',
    how: '逐帧值由 `setProperty` 写在旋转器根节点上；`--ls-size` 是 `style:--ls-size={size}` 指令',
    names: ['--ls-alpha', '--ls-scale', '--ls-size', '--ls-spin-deg', '--ls-step-deg'],
  },
  {
    declaredIn: 'src/screens/skipOverlay/SkipOverlay.svelte',
    how: '`--skip-u`、`--skip-orange`、`--skip-orange-hover` 写在组件自己的 CSS 规则里（两个橙色是官方 `OsuColour.Orange3` 与它的 `Lighten(0.2)`，值写在 osu.Game 的 C# 里，可抄，与 `Intro.svelte` 的固定黑白同类，不进主题令牌）；`--skip-hover-mix`、`--skip-flash-mix` 是 Svelte 的 `style:--skip-…={…}` 指令',
    names: ['--skip-flash-mix', '--skip-hover-mix', '--skip-orange', '--skip-orange-hover', '--skip-u'],
  },
  {
    declaredIn: 'src/screens/leaderboard/GameplayLeaderboard.svelte',
    how: '游玩内排行榜自己的 CSS 规则：`--gl-u`（一个官方单位的屏幕像素，参考画布 1024 × 768 取短边）写在根节点 `.gl-root` 上；`--gl-base`（行的底色）按 `data-role` 写在 `.gl-row` 上',
    names: ['--gl-base', '--gl-u'],
  },
  {
    declaredIn: 'src/screens/hud/ArgonHud.svelte',
    how: '游玩 HUD 自己的 CSS 规则：`--hud-u`（一个官方单位的屏幕像素，参考画布 1024 × 768 取短边，同排行榜的 `--gl-u`）写在根节点 `.hud-root` 上，各子件经继承来读',
    names: ['--hud-u'],
  },
  {
    declaredIn: 'src/screens/hud/ArgonHud.svelte',
    how: '#192：手机竖屏 HUD 读数的下限，写在根节点 `.hud-root` 上（`data-phone-layout` 为 portrait 时换值），各子件经继承来读：`--hud-text-u`（读数字形与标签的单位）、`--hud-label-min` / `--hud-time-min`（标签、歌曲进度时间的最小字号）、`--hud-combo-lift`（连击整块上抬）',
    names: ['--hud-text-u', '--hud-label-min', '--hud-time-min', '--hud-combo-lift'],
  },
  {
    declaredIn: 'src/screens/hud/ArgonAccuracyCounter.svelte',
    how: '准确率小数部分的自己的 CSS 规则（`.fraction` 里把格子单位缩半，官方 `Scale = 0.5`）；`ArgonCounterText` 经继承来读',
    names: ['--hud-scale'],
  },
  {
    declaredIn: 'src/screens/hud/ArgonCounterText.svelte',
    how: 'Svelte 的 `style:--hud-cell-w={…}` 指令（每格字形的宽度，单位）',
    names: ['--hud-cell-w'],
  },
  {
    declaredIn: 'src/screens/hud/HitErrorMeter.svelte',
    how: 'Svelte 的 `style:--hud-meter-colour={…}` / `style:--hud-elastic={…}` 指令（每条色条 / 判定线 / 中心标记的判定色；中心标记弹性缩放的缓动曲线）；`--hud-label-rotate` 写在根节点内联样式里（39i：旧版布局里误差条整体旋转 −90°，标签反向转回，保持可读）',
    names: ['--hud-elastic', '--hud-label-rotate', '--hud-meter-colour'],
  },
  {
    declaredIn: 'src/screens/hud/ColourHitErrorMeter.svelte',
    how: '根节点内联样式（#10 A7：彩色方块误差条的动画时长，取 `COLOUR_METER.animationMs`）',
    names: ['--colour-meter-ms'],
  },
  {
    declaredIn: 'src/screens/hud/FlowKeyCounter.svelte',
    how: '根节点内联样式（#158：Flow 按键计数器的键名留白、顶部渐隐高、条圆角、键名显隐时长，取 `FLOW_KEY_COUNTER`）',
    names: ['--flow-area-bottom', '--flow-fade', '--flow-radius', '--flow-toggle'],
  },
  {
    declaredIn: 'src/settings/KeyCounter.svelte',
    how: '根节点内联样式：Argon 形态的尺寸取 `ARGON_KEY_COUNTER`（`--argon-key-*`），旧版形态的几何取 `LEGACY_KEY_COUNTER`（`--legacy-*`，#10 A15）',
    names: ['--argon-key-gap', '--argon-key-h', '--argon-key-line', '--argon-key-offset', '--argon-key-w', '--legacy-flow-x', '--legacy-flow-y', '--legacy-key-size', '--legacy-pressed-scale', '--legacy-spacing', '--legacy-transition'],
  },
  {
    declaredIn: 'src/screens/hud/FailingLayer.svelte',
    how: 'Svelte 的 `style:--hud-failing-size={…}` 指令（左右渐变各占的宽度）',
    names: ['--hud-failing-size'],
  },
  {
    declaredIn: 'src/screens/menu/MenuLogo.svelte',
    how: '117：ripple 外层的 `style:--logo-ripple-layer-alpha` 与 `setMotion()` 写的 `--logo-ripple-motion`（外层不设 transform / opacity，圆盘自己乘，保住 plus-lighter 对页面相加）',
    names: ['--logo-ripple-layer-alpha', '--logo-ripple-motion'],
  },
  {
    declaredIn: 'src/screens/sharedLogo/SharedLogo.svelte',
    how: '共享 logo 层每帧 `setProperty` 写在读它的那一层自己身上（`MenuLogo.svelte` 的 `varHost()`：闪光层、Impact 环、ripple 外层；117 起不再写在按钮上，按钮里的球面三角纹会跟着逐帧重算样式）',
    names: ['--logo-flash-alpha', '--logo-impact-alpha', '--logo-impact-scale', '--logo-ripple-alpha', '--logo-ripple-scale'],
  },
  {
    declaredIn: 'src/screens/Results.svelte',
    how:
      '#17 PR-B：结算页自己写出来的局部变量：`--k`（V8 设计稿像素 = 1.125 u，`.results-scroll` 的规则，数据带与判决层的子组件都读）、`--plate-h`（评级牌高，`.hero-plate` 的规则，`RankReveal.svelte` 读）、' +
      '`--score-scale`（总分按位数缩小）、`--rank-colour`（本局评级牌色，`<main>` 上）、`--pill-bg`（星级 / 模式小牌底色）、`--j-count` / `--m-count`（判定列与小条的列数），后四个都是 `style:--x` 指令',
    names: ['--j-count', '--k', '--m-count', '--pill-bg', '--plate-h', '--rank-colour', '--score-scale'],
  },
  {
    declaredIn: 'src/screens/results/JudgementCell.svelte',
    how: '#17 PR-B：判定列的 `style:--cell-accent` 指令（判定色）',
    names: ['--cell-accent'],
  },
  {
    declaredIn: 'src/screens/results/RankPlate.svelte',
    how: '#17 PR-B：评级牌根节点的 `style:--plate-colour` 指令（牌色，值是 `var(--rank-plate-*)` 或调用方给的令牌）',
    names: ['--plate-colour'],
  },
  {
    declaredIn: 'src/screens/results/ScoreCarousel.svelte',
    how: '#17 PR-B：本地成绩卡每张的 `style:--card-colour`（评级牌色）与 `style:--ind`（左缘缩进的设计稿像素数）指令',
    names: ['--card-colour', '--ind'],
  },
  {
    declaredIn: 'src/screens/results/DeviationGauge.svelte',
    how: '#17 PR-B：偏差刻度条根节点的 `style:--gauge-colour` 指令（±1σ 块的颜色）',
    names: ['--gauge-colour'],
  },
  {
    declaredIn: 'src/screens/results/ComboStrip.svelte',
    how: '#17 PR-B：全曲连击条根节点的 `style:--combo-colour` 指令（最长连击段的颜色）',
    names: ['--combo-colour'],
  },
  {
    declaredIn: 'src/screens/results/PersonalBestBar.svelte',
    how: '#17 PR-B：个人最佳增量条根节点的 `style:--pb-colour` 指令（增量段的颜色）',
    names: ['--pb-colour'],
  },
  {
    declaredIn: 'src/screens/hud/ArgonHealthDisplay.svelte',
    how: '血条光晕色的两条混色比例：`.glow` 的规则写默认值，内联 `style:--glow-white` / `style:--glow-red` 指令每帧由 `healthDisplayModel.ts` 的读数驱动（122）',
    names: ['--glow-red', '--glow-white'],
  },
  {
    declaredIn: 'src/screens/results/legacy/LegacyResults.svelte',
    how:
      '#198 旧皮肤结算页：`--lr-u`（一个官方逻辑单位的像素数，按舞台宽与视口高算）、`--lr-footer-inset`（底栏占的高）、`--lr-fade` / `--lr-idle` / `--lr-spin`（按钮淡入时长、按钮平时的不透明度、背景光一圈的时长，官方常量）是 `style:--x` 指令；' +
      '`--lr-tint` / `--lr-mask`（判定图的乘色与它自己的图做遮罩）、`--lr-button-w` / `--lr-button-h`（竖屏按钮列里按图放大后的宽高）写在内联 `style` 串里',
    names: ['--lr-button-h', '--lr-button-w', '--lr-footer-inset', '--lr-fade', '--lr-idle', '--lr-mask', '--lr-spin', '--lr-tint', '--lr-u'],
  },
  {
    declaredIn: 'src/screens/StarCounter.svelte',
    how: '星级计数器自己的内联 `style`',
    names: ['--sc-gap', '--sc-size'],
  },
  {
    declaredIn: 'src/screens/songSelectLayout.ts',
    how: '`songSelectCssVars()` 返回的 `--ss-*: 值` 样式串，选歌页写在根节点 `<main>` 上；加载屏与成绩卡也读其中的 `--ss-u` / `--ss-edge` / `--ss-footer-h`',
    names: [
      '--ss-carousel-gap', '--ss-col-left-max', '--ss-col-right-max', '--ss-col-right-min', '--ss-edge', '--ss-filter-gap', '--ss-footer-h',
      '--ss-logo-bottom', '--ss-logo-d', '--ss-logo-right', '--ss-slot-h', '--ss-slot-radius', '--ss-slot-step', '--ss-slot-w',
      '--ss-slot-x0', '--ss-u',
    ],
  },
  {
    declaredIn: 'src/screens/ModPresetPopover.svelte',
    how: '预设弹层挂在 `document.body` 下，读不到选歌页的变量：根节点 `style:--mp-elastic={ELASTIC}`（340 票面 4：`linearEasingCss(outElastic, 64)`，斜切按钮松开的 OutElastic 回弹），是组件运行期写出来的局部变量。',
    names: ['--mp-elastic'],
  },
  {
    declaredIn: 'src/screens/SongSelect.svelte',
    how: '选歌页自己的 CSS 规则与内联 `style`：筛选栏（`--ss-filter-*`）、Mods 浮层（`--ss-mod-*`）、难度面板（`--ss-diff-*`，内联 `style`）、按难度分组的组标题配色（`--ss-group-colour` / `--ss-group-surface` / `--ss-group-glow` / `--ss-group-icon` / `--ss-group-title`，内联 `style`，取值见 `groupStarPalette`）、组标题左端色带的宽（`--ss-strip-w`，`@property` 注册的长度，由组标题的 CSS 写出，只对它做过渡）、面板整块平移与右内边距（`--ss-panel-x` / `--ss-panel-reserve`，内联 `style`）、面板强调色（`--ss-edge-colour` / `--pl-accent`，`.ss-row` 的规则，`PanelLayers.svelte` 读）、页脚按钮槽（`style:--ss-slot`、`style:--ss-mods-extra` 指令）、「仅看这一集」提示条退出时的闪光（43v，`--ss-scope-flash`，`scopeBannerTransition` 写在过渡的每一帧里）、Options 弹层的两条弹性缓动（51 R3 T1-3：`style:--ss-elastic-half={…}` / `style:--ss-elastic={…}` 指令，值是 `linearEasingCss` 生成的 `linear()`）、集合面板折角宽度的 OutElasticQuarter（49k：`style:--ss-elastic-quarter={…}` 指令，同样是 `linearEasingCss` 生成的 `linear()`）',
    names: [
      '--ss-elastic', '--ss-elastic-half', '--ss-elastic-quarter',
      '--ss-diff-colour', '--ss-diff-gradient', '--ss-diff-text', '--ss-group-colour', '--ss-group-surface', '--ss-group-glow', '--ss-group-icon', '--ss-group-title', '--ss-strip-w', '--ss-row-base', '--ss-panel-x', '--ss-panel-reserve', '--ss-edge-colour', '--pl-accent', '--ss-filter-chevron-h', '--ss-filter-chevron-w',
      '--ss-filter-control-height', '--ss-filter-font-size', '--ss-filter-pad', '--ss-filter-placeholder-size', '--ss-filter-radius',
      '--ss-filter-search-height', '--ss-filter-search-text-size', '--ss-filter-skew', '--ss-filter-status-height',
      '--ss-filter-status-left', '--ss-filter-status-lift', '--ss-footer-accent', '--ss-mod-accent', '--ss-mod-bg', '--ss-mod-bg0',
      '--ss-mod-card-border', '--ss-mod-card-h', '--ss-mod-control-font', '--ss-mod-control-h', '--ss-mod-control-pad', '--ss-mod-desc-size',
      '--ss-mod-fg', '--ss-mod-fg0', '--ss-mod-gap', '--ss-mod-lift', '--ss-mod-radius', '--ss-mod-search-h', '--ss-mod-search-placeholder',
      '--ss-mod-search-text', '--ss-mod-skew', '--ss-mod-switch-active', '--ss-mod-switch-down', '--ss-mod-switch-idle', '--ss-mod-switch-w',
      '--ss-mod-text', '--ss-mod-text-pad-x', '--ss-mod-text-pad-y', '--ss-mod-title-size', '--ss-mod-u', '--ss-mods-extra', '--ss-slot',
      '--ss-stat-ratio', '--ss-undim-from', '--ss-scope-flash',
      // 斜切改版：面板左缘斜切的内缩量 `--ss-sh`（`.ss-group-header` / `.ss-set` / `.ss-row` 的规则按面板高 × `--shear-factor` 写出）、左缘色条宽 `--ss-bar-w` 与色 `--ss-bar-colour`（集合面板的内联 `style`）、
      // 组标题色带的斜边位置 `--ss-strip-edge` 与渐变角 `--shear-angle-grad`（`.ss-group-header` 的规则）、Mods 滚动区下沿的渐隐量 `--ss-mod-fade`（`@property` 注册的长度，滚动驱动动画写它）。
      '--ss-sh', '--ss-bar-w', '--ss-bar-colour', '--ss-strip-edge', '--shear-angle-grad', '--ss-mod-fade',
      // 43q：按住揭示由 `<main>` 上的 `style:--ss-reveal-*` 指令驱动；`--ss-reveal-logo-shift` 是 `@property` 注册过的长度变量（只对它做过渡）。
      '--ss-reveal-logo-shift', '--ss-reveal-opacity', '--ss-reveal-opacity-ms', '--ss-reveal-scale-ms', '--ss-reveal-transform',
      // 43u：页脚随 Mods 浮层换色相（`.ss-footer` 写默认值、`.is-overlay-hue` 写浮层色相下的值：页脚背景、按钮底、按钮悬停底、最深的背景 `--ss-footer-deepest`）；发光层读按钮自己的 `--ss-footer-accent`（每个按钮一个色，不随浮层色相变，49l / 59）；
      // 卡片的进出场延迟与方向由模板上的 `style:--ss-col-delay` / `style:--ss-col-dir` 指令按所属 mod 类型写在每张卡上。
      '--ss-footer-bg', '--ss-footer-btn', '--ss-footer-btn-hover', '--ss-footer-deepest', '--ss-col-delay', '--ss-col-dir',
    ],
  },
  {
    declaredIn: 'src/screens/hud/ModDisplay.svelte',
    how: '36：HUD 右上角 mod 显示的图标：`--mod-icon`（图标盒边长 = 官方单位 × 48，模板的内联 `style:--mod-icon` 指令）、`--mod-colour`（按 `data-type` 在组件自己的规则里写，取值是选歌页 mod 卡同一套类型强调色）',
    names: ['--mod-colour', '--mod-icon'],
  },
  {
    declaredIn: 'src/settings/SettingsScreen.svelte',
    how: '32d 2b：改键子面板的动效常数（数值与官方出处在 `keybindSubPanel.ts`，单测逐条核对），组件把它们拼成 `--sp-*: 值` 的内联 `style` 串写在 `.settings-screen` 根节点上',
    names: [
      '--sp-collapsed-width', '--sp-content-slide-ms', '--sp-dim-ms', '--sp-panel-fade-ms', '--sp-panel-slide-ms', '--sp-panel-width',
      '--sp-sections-in-ms', '--sp-sections-out-ms', '--sp-sidebar-ms', '--sp-undim-ms',
    ],
  },
  {
    declaredIn: 'src/scores/ConfirmDialog.svelte',
    how: '`.dbtn` 的规则里写出按钮左缘色条的颜色（缺省灰，`.dbtn-ok` 改 `--accent`、`.dbtn-danger` 改 `--danger`），只在同一个文件的 `.dbtn-bg::after` 里消费',
    names: ['--dbtn-bar'],
  },
  {
    declaredIn: 'src/settings/SettingsScreen.svelte',
    how: '设置滑块的指示块高：`.slider-row` 的规则里写出（指示块 18 高，输入框自己 26 高作热区，所以与 `--settings-nub-height` 分开），只在抽屉的滑块规则里消费',
    names: ['--settings-thumb-height'],
  },
  {
    declaredIn: 'src/screens/background/BackgroundImageLayer.svelte',
    how: '`style:--bg-*` 指令写在组件自己的 `.bg-stage` 上，样式在同一个组件里消费（模糊、亮度、糊边放大、过渡时长）',
    names: ['--bg-blur', '--bg-brightness', '--bg-edge-scale', '--bg-transition'],
  },
  {
    declaredIn: 'src/screens/ModCustomisationPanel.svelte',
    how: '22i：定制区自己的 CSS 规则（`--ss-cz-u` 取 Mods 浮层的 `--ss-mod-u`，尺寸常数照 ModCustomisationPanel.cs，`--ss-cz-type` 按 mod 类型取色，`--ss-cz-stop` 是滑条左段终点）与 `style:--ss-cz-fill={…}` 指令（滑条当前值在区间里的比例）',
    names: ['--ss-cz-border', '--ss-cz-fill', '--ss-cz-header-h', '--ss-cz-radius', '--ss-cz-stop', '--ss-cz-type', '--ss-cz-u'],
  },
  {
    declaredIn: 'src/screens/ModPresetColumn.svelte',
    how: '22j：预设卡自己的 CSS 规则（`--mp-bg0` / `--mp-fg0` 是未提亮的基色，`--mp-lift` 是悬停混白量，`--mp-switch-w` 是开关区宽）与 `style:--mp-u` 指令（弹层、提示挂在 body 下读不到 Mods 浮层的 `--ss-mod-u`，官方 1 单位对应的像素由选歌页传进来；弹层 / 行组件同名消费）',
    names: ['--mp-accent', '--mp-bg', '--mp-bg0', '--mp-fg', '--mp-fg0', '--mp-lift', '--mp-switch-w', '--mp-text', '--mp-u'],
  },
  {
    declaredIn: 'src/screens/ModButtonTooltip.svelte',
    how: '308：mod 卡的悬停提示挂在 body 下（读不到 Mods 浮层的 `--ss-u`），由 `style:--mt-s1` 指令从选歌页传进来的外层单位 s1（CSS px，`screenUnits().s1`）；提示的尺寸与偏移全部以它为单位（官方 20 / 5 / 10 / 16 都在外层 ScalingContainer 里）',
    names: ['--mt-s1'],
  },
  {
    declaredIn: 'src/screens/ModPresetPopover.svelte',
    how: '22j：弹层按钮自己的 CSS 规则（`--mp-colour` 是按钮的底色）',
    names: ['--mp-colour'],
  },
  {
    declaredIn: 'src/shell/MenuCursor.svelte',
    how: 'i24：菜单光标的阴影与模糊尺寸要跟着「菜单光标大小」设置（0.5–2）缩放；`--mc-k` = 当前盒子边长 / 基准边长，缺省值写在 `.menu-cursor-body` 的 CSS 规则里，帧循环里用 `setProperty` 随尺寸写出',
    names: ['--mc-k'],
  },
  {
    declaredIn: 'src/shell/BeatmapListingOverlay.svelte',
    how: '73c：谱面列表开着时，它用 `setProperty` 把提示条加头部的高度写在 `:root` 上（关掉时 `removeProperty`）；`NotificationTray.svelte` 读它把 toast 托盘让到头部下面，没写时用缺省 0px',
    names: ['--toast-tray-listing-offset'],
  },
  {
    declaredIn: 'src/screens/menu/MainMenu.svelte',
    how: '#159：手机视口里 `.menu-stage` 上的 `style:--x={…}` 指令：`--mm-text-u` 是底部元素组的文字单位，`--mm-bottom-reserve` 是按钮区让给底部元素组的高，`--mm-min-text` 是触屏下按钮名的最小字号（`MainMenuButton.svelte` 读；桌面都不写）',
    names: ['--mm-bottom-reserve', '--mm-min-text', '--mm-text-u'],
  },
  {
    declaredIn: 'src/screens/roam/RoamStage.svelte',
    how: '#159：手机竖屏 / 横屏下 `.roam-stage[data-phone-layout]` 的 CSS 规则里声明的版式量（边距、页脚按钮行的高与底、logo 直径、横屏上游引用的底），与触屏下 `.roam-stage[data-touch]` 里工具栏点击热区伸出工具栏的那截高，只在同一文件里读',
    names: ['--rs-landscape-credit-bottom', '--rs-phone-buttons-bottom', '--rs-phone-buttons-h', '--rs-phone-edge', '--rs-phone-logo-d', '--rs-touch-toolbar-extra'],
  },
  {
    declaredIn: 'src/settings/SettingsScreen.svelte',
    how: '#159：手机竖屏下 `.settings-screen[data-phone-layout]` 的 CSS 规则里声明的分区导航宽，只在同一文件里读',
    names: ['--settings-phone-nav-width'],
  },
  {
    declaredIn: 'src/screens/SongSelect.svelte',
    how: '#159：手机竖屏下 `main[data-phone-layout]` 的 CSS 规则里声明的详情段高（占选歌页的比例），与触屏下 `main[data-touch]` 里工具栏点击热区伸出工具栏的那截高，只在同一文件里读',
    names: ['--ss-phone-details', '--ss-touch-toolbar-extra'],
  },
  {
    declaredIn: 'src/shell/phoneLayout.ts',
    how: '#159：竖屏模式提示横幅显示时用 `setProperty` 写在根上的自身高度（变量名是 `MODE_FIT_BANNER_HEIGHT_VAR`，横幅负责写，缺省 0px）；选歌页与漫游台的竖屏顶部区读它排在横幅之下',
    names: ['--mode-fit-banner-h'],
  },
  {
    declaredIn: 'src/shell/Toolbar.svelte',
    how: '#159：触屏竖屏下 `.toolbar[data-touch]` 的 CSS 规则里声明的按钮数与按钮等宽（min(44px, 视口宽 / 按钮数)），只在同一文件里读',
    names: ['--toolbar-touch-count', '--toolbar-touch-w'],
  },
]

// ---------------------------------------------------------------------------------------------
// 读文件
// ---------------------------------------------------------------------------------------------

interface Source {
  /** 以仓库根为基准的 posix 相对路径，如 `src/screens/Results.svelte`。 */
  readonly path: string
  /** 剥掉注释之后的文本。 */
  readonly code: string
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

/**
 * 剥注释。块注释的开头只有在**前面是行首、空白或 `; { } ( ) ,`** 时才算：
 * `<input accept="image/*">` 里的斜杠星号前面是字母，不是注释——不这样限制的话，它会一路吃到下一个块注释的结束符，把文件后半截的样式规则整段吞掉
 * （曾有一个 `.svelte` 就是这样让扫描漏掉了它的 `var(--font-size-heading)`，「扫描本身在工作」那条测试把它逮了出来）。
 */
function stripComments(text: string): string {
  return text
    .replace(/(^|[\s;{}(),])\/\*[\s\S]*?\*\//g, '$1')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

function loadSources(): Source[] {
  return walk(SRC_ROOT)
    .filter((file) => SCANNED_EXTENSIONS.test(file) && !file.endsWith('.d.ts'))
    .map((file) => ({
      path: relative(REPO_ROOT, file).split(sep).join('/'),
      code: stripComments(readFileSync(file, 'utf8')),
    }))
}

/** `src/app.css` 里声明的全部自定义属性名（先剥掉块注释：注释里的 `--x: y;` 只是说明文字）。 */
function loadDeclaredTokens(): Set<string> {
  const css = stripComments(readFileSync(join(SRC_ROOT, 'app.css'), 'utf8'))
  return new Set([...css.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map((m) => m[1]!))
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 这份文本里有没有对 `name` 的**声明**：CSS 声明 / 内联 `style="--x: …"`、`'--x'` 字符串键（`setProperty`、布局表）、Svelte `style:--x` 指令。 */
function declares(code: string, name: string): boolean {
  const n = escapeRegExp(name)
  const notNameChar = '(?![a-zA-Z0-9_-])'
  return (
    new RegExp('(^|[^a-zA-Z0-9_-])' + n + notNameChar + '\\s*:').test(code) ||
    new RegExp('[\'"`]' + n + '[\'"`]').test(code) ||
    new RegExp('style:' + n + notNameChar).test(code)
  )
}

// ---------------------------------------------------------------------------------------------
// 引用
// ---------------------------------------------------------------------------------------------

/** 写法 1：`var(--x` ——名字以字母数字结尾，且后面不是 `${`（那是写法 3）。 */
const VAR_REFERENCE = /var\(\s*(--[a-zA-Z0-9_-]*[a-zA-Z0-9_])(?![a-zA-Z0-9_-]*\$)/g
/** 写法 2：`getPropertyValue('--x')`。 */
const PROPERTY_VALUE_REFERENCE = /getPropertyValue\(\s*['"`](--[a-zA-Z0-9_-]+)['"`]\s*\)/g
/** 写法 3：`var(--prefix-${…})`，捕获 `--prefix-`。 */
const DYNAMIC_VAR_REFERENCE = /var\(\s*(--[a-zA-Z0-9_-]*-)\$\{/g
/** 写法 4：整串就是令牌名的字符串字面量（只在 `INDIRECT_FILES` 里扫）。 */
const NAME_LITERAL_REFERENCE = /['"`](--[a-zA-Z][a-zA-Z0-9_-]*[a-zA-Z0-9_])['"`]/g

interface References {
  /** 名字 → 引用它的文件集合。 */
  readonly names: Map<string, Set<string>>
  /** 动态前缀 → 引用它的文件集合。 */
  readonly prefixes: Map<string, Set<string>>
}

function collectReferences(sources: readonly Source[]): References {
  const names = new Map<string, Set<string>>()
  const prefixes = new Map<string, Set<string>>()
  const add = (map: Map<string, Set<string>>, key: string, path: string): void => {
    if (!map.has(key)) map.set(key, new Set())
    map.get(key)!.add(path)
  }
  for (const { path, code } of sources) {
    for (const m of code.matchAll(VAR_REFERENCE)) add(names, m[1]!, path)
    for (const m of code.matchAll(PROPERTY_VALUE_REFERENCE)) add(names, m[1]!, path)
    for (const m of code.matchAll(DYNAMIC_VAR_REFERENCE)) add(prefixes, m[1]!, path)
    if (INDIRECT_FILES.includes(path)) for (const m of code.matchAll(NAME_LITERAL_REFERENCE)) add(names, m[1]!, path)
  }
  return { names, prefixes }
}

const SOURCES = loadSources()
const DECLARED = loadDeclaredTokens()
const REFERENCES = collectReferences(SOURCES)
const WHITELISTED = new Set(LOCAL_VARIABLES.flatMap((g) => g.names))

// ---------------------------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------------------------

test('扫描本身在工作：读到了足够多的文件、声明与引用（防止正则或路径坏掉后测试空转变绿）', () => {
  assert.ok(SOURCES.length >= 100, `只扫到 ${SOURCES.length} 个 .svelte/.ts 文件，路径可能不对`)
  assert.ok(DECLARED.size >= 150, `app.css 只解析出 ${DECLARED.size} 个令牌，正则可能不对`)
  assert.ok(REFERENCES.names.size >= 150, `只找到 ${REFERENCES.names.size} 个被引用的变量名，正则可能不对`)
  assert.ok(REFERENCES.prefixes.size >= 1, '没找到任何 var(--prefix-${…}) 动态引用，写法 3 的正则可能不对（`songSelectStarColour.ts` 里有）')
  // `--surface-hover` 不在这里了：43n 把选歌页面板的悬停换成悬停层（`PanelLayers.svelte`，加色的蓝色层），不再用它换底色；令牌本身也已从 app.css 与 _tokens.css 删去（没有消费者，`songSelectRowContrast.test.mts` 也不再读它：悬停层的颜色改从 `PanelLayers.svelte` 读）。
  for (const known of ['--surface-0', '--danger-surface', '--font-size-heading1']) {
    assert.ok(REFERENCES.names.has(known), `预期 ${known} 被某个文件引用过（扫描的存活检查），扫描漏掉了它`)
  }
})

test('每个被引用的 var(--x) 都在 src/app.css 里声明过，或在局部变量白名单里', () => {
  const undeclared = [...REFERENCES.names.entries()]
    .filter(([name]) => !DECLARED.has(name) && !WHITELISTED.has(name))
    .map(([name, files]) => `${name}\n    引用于：${[...files].sort().join('、')}`)
    .sort()
  assert.deepEqual(
    undeclared,
    [],
    `以下 ${undeclared.length} 个变量被引用却从没声明过：\n  ${undeclared.join('\n  ')}\n` +
      '三种处理，选对的那一种：\n' +
      '  · 它是全站令牌 → 同时补进 src/app.css 与 design/_tokens.css（designTokensSync 锁两份逐字一致）；\n' +
      '  · 它是组件/模块自己运行期写出来的局部变量 → 加进本文件的 LOCAL_VARIABLES，写明声明在哪个文件、怎么写出来的；\n' +
      '  · 只是名字写错了 → 改消费点。\n' +
      '不要靠 var(--x, 回退字面量) 让它「看起来能用」：回退值才是真正生效的值，改令牌不会生效（这正是 46a 之前 7 个死令牌的来历）。',
  )
})

// 只核对**当前树里真的被引用着**的名字：别的分支在制的改动可能带来或带走某个局部变量（它还没入库时没有任何引用，核对不了也无需核对）。
// 这不会放过错误：只要某处引用了它，下面这条就要求它在声明的文件里找得到声明。
test('局部变量白名单里被引用着的每一条，都能在它声明的文件里找到声明', () => {
  const byPath = new Map(SOURCES.map((s) => [s.path, s.code]))
  const lies: string[] = []
  for (const group of LOCAL_VARIABLES) {
    const code = byPath.get(group.declaredIn)
    if (code === undefined) {
      lies.push(`${group.declaredIn}：文件不存在（或不在扫描范围内）`)
      continue
    }
    for (const name of group.names) {
      if (!REFERENCES.names.has(name)) continue
      if (!declares(code, name)) lies.push(`${name}：${group.declaredIn} 里找不到它的声明（CSS 声明 / '--x' 字符串键 / style:--x）`)
    }
  }
  assert.deepEqual(lies, [], `白名单与源码对不上：\n  ${lies.join('\n  ')}`)
})

// 重复、以及「app.css 里已经有正式定义」是与分支无关的硬错误，直接红；「当前树里没人引用」只给诊断、不红——理由同上（在制分支会带来/带走变量）。
test('白名单里没有重复的条目，也没有在 app.css 里已有正式定义的条目', (t) => {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const name of LOCAL_VARIABLES.flatMap((g) => g.names)) {
    if (seen.has(name)) problems.push(`${name}：在白名单里出现了不止一次`)
    seen.add(name)
    if (DECLARED.has(name)) problems.push(`${name}：app.css 里已经有定义，从白名单里删掉这一条`)
    if (!REFERENCES.names.has(name)) t.diagnostic(`白名单里的 ${name} 当前树里没有任何文件引用它——陈旧条目，或对应的改动还没入库`)
  }
  assert.deepEqual(problems, [], `白名单需要整理：\n  ${problems.join('\n  ')}`)
})

test('动态拼出来的变量名（var(--prefix-${…})）：app.css 里至少声明过一个以该前缀开头的令牌', () => {
  const orphans = [...REFERENCES.prefixes.entries()]
    .filter(([prefix]) => ![...DECLARED].some((name) => name.startsWith(prefix)))
    .map(([prefix, files]) => `${prefix}\n    引用于：${[...files].sort().join('、')}`)
  assert.deepEqual(orphans, [], `以下动态前缀在 app.css 里没有任何令牌与之对应：\n  ${orphans.join('\n  ')}`)
})
