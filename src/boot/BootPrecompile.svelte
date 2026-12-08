<script lang="ts">
  // 260：启动期预编 GPU 程序用的不可见副本（照官方 `osu.Game/Screens/Loader.cs:117-144` 的 `ShaderPrecompiler`，调度见 `bootPrecompile.ts`）。
  //
  // 浏览器 GPU 进程按「图元 × 着色方式 × 裁剪 × 混合 × 变换」的组合编 Skia 程序，组合第一次出现时现编（每个 15–115 ms，编译期间合成停住）。
  // 这里把玩家几处「第一次」会画到的组合各画一份：样式照抄对应组件（每块注明出处），尺寸用同样的屏幕单位，放在与真屏幕同样的舞台变换下。
  // 整棵副本透明度 0.001（恰为 0 的层浏览器不光栅，见 243 `Gameplay.svelte` 的 `HUD_PREWARM_ALPHA`），`inert`、对读屏隐藏、没有 `data-testid`。
  //
  // 清单（端到端 `tests/260-boot-precompile.spec.ts` 守着：对应的组件样式改了而这里没跟上，那一处的首编数会超过上限）：
  //   F-N4 主菜单第一次画：背景、logo（球、球面三角纹、频谱环、闪光、ripple、Impact、字样）、提示条、跑马灯、喷泉星、全屏闪光、菜单光标。
  //   A-N1 第一次点 logo 展开：搁板、两个按钮（斜切填充、加法层、图标、文字）、工具栏（底、渐变、按钮层、音量条、时钟、角标）、舞台缩放。
  // 不在清单里（leader 2026-11-19 裁定）：设置抽屉第一次打开（实测是抽屉里文字与路径的图集，不是程序，压暗副本画了也不减）；
  // F-N3 第一次从暂停「退出」（实测来源是选歌页重新露面，不是暂停菜单，另开 270）。
  // 只在这个浏览器第一次打开本构建时挂（`bootPrecompile.ts`），首访的等待由 265 的加载圈承接。
  // 舞台：工具栏收起时屏幕舞台按 `stageFit` 放大（1280×720 时约 1.055，`design/screenUnits.ts`），内容在非整数缩放下光栅，走的是带抗锯齿的那一套程序；
  // 工具栏全显时缩放为 1。两种都画一份（`stages`）。
  import Triangles from '../shell/Triangles.svelte'
  import Icon from '../shell/Icon.svelte'
  import { stageFit } from '../design/screenUnits.ts'
  import { MAIN_MENU_LOGO_DIAMETER } from '../screens/menu/menuLogoLayout.ts'
  import { RIPPLE_INSET_PERCENT, rimGeometry } from '../screens/menu/logoRim.ts'
  import { liveMenuUnit } from '../screens/menu/menuUnit.ts'
  import { LOGO_CANVAS_EXTENT, traceVisualiserRound, visualiserBarWidth } from '../screens/menu/logoVisualiser.ts'
  import { MENU_CURSOR_BOX, MENU_CURSOR_JOIN_RADIUS, menuCursorPath } from '../shell/menuCursorShape.ts'

  // 菜单光标的几何与描边宽度，照 `MenuCursor.svelte` 的 script（:23-29）抄算式：那几个常量是组件实例内的 `const`，导不出来。
  const ARROW_PATH = menuCursorPath()
  const ARROW_JOIN_WIDTH = MENU_CURSOR_JOIN_RADIUS * 2
  const ARROW_EDGE_WIDTH = ARROW_JOIN_WIDTH + 5
  const ARROW_RIM_WIDTH = ARROW_JOIN_WIDTH + 7

  // 分组挂（官方 `ShaderPrecompiler`：「每个绘制帧只编一个，编译之间尽量画几帧」，`Loader.cs:114-116`）：浏览器里编译粒度管不到单个程序，
  // 按组来——每组第一次光栅完（`bootPrecompileInPage.ts` 等这组 CSS 动画 ready）再挂下一组，编译之间合成器能出帧，加载圈（265）不会整段停住。
  // 组号：每种舞台 4 组（背景、主菜单内容、频谱环与 ripple、logo 本体），之后工具栏、全屏闪光、菜单光标。
  const fit = stageFit(window.innerWidth, window.innerHeight, 0)
  /** 两种舞台：工具栏收起（非整数放大）、工具栏全显（恒等）。 */
  const stages = [`translate(0px, ${fit.translateY}px) scale(${fit.scale})`, 'none']
  const GROUP_COUNT = stages.length * 4 + 3
  let shown = $state(1)
  /** 再挂一组；全部挂上之后返回 false。 */
  export function advance(): boolean {
    if (shown >= GROUP_COUNT) return false
    shown += 1
    return true
  }
  /** 主菜单球径（px），同 `SharedLogo` 停稳时的直径。 */
  const diameter = MAIN_MENU_LOGO_DIAMETER * liveMenuUnit()
  const ballShadow = `var(--shadow-inset-highlight), 0 0 ${0.2 * diameter}px hsl(0 0% 0% / 0.35), 0 0 ${0.45 * diameter}px hsl(0 0% 0% / 0.35)`
  /** 频谱环（285 起是画布，`LogoVisualiser.svelte`）：同一画法画一帧，3 轮、条长取中等振幅，`lighter` 相加。
   *  画布半宽与主菜单共用 `LOGO_CANVAS_EXTENT`（305），两处的画布尺寸因此一致。 */
  const VISUALISER_EXTENT = LOGO_CANVAS_EXTENT
  function paintVisualiser(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const cssSize = 2 * VISUALISER_EXTENT * diameter
    const px = Math.max(1, Math.round(cssSize * (window.devicePixelRatio || 1)))
    canvas.width = px
    canvas.height = px
    const amps = Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? 0.15 * (0.3 + 0.7 * Math.abs(Math.sin(i * 0.37))) : 0))
    const path = new Path2D()
    traceVisualiserRound(path, amps, diameter)
    const k = px / cssSize
    ctx.globalCompositeOperation = 'lighter'
    ctx.strokeStyle = 'rgb(255 255 255 / 0.2)'
    ctx.lineWidth = visualiserBarWidth(diameter)
    ctx.lineCap = 'butt'
    for (const deg of [0, 72, 144]) {
      const rad = (deg * Math.PI) / 180
      ctx.setTransform(Math.cos(rad) * k, Math.sin(rad) * k, -Math.sin(rad) * k, Math.cos(rad) * k, px / 2, px / 2)
      ctx.stroke(path)
    }
  }
</script>

<div class="pc-root" aria-hidden="true" inert>
  {#each stages as transform, si (si)}
    <div class="pc-stage" style:transform>
      <!-- F-N4：主菜单（`MainMenu.svelte`，主题 `main-menu`）。 -->
      <div class="pc-menu" data-theme="main-menu">
        <!-- `.mm-background` / `.mm-background-content` / `.mm-background-screen`（MainMenu.svelte 样式「50h」「135」两段）。 -->
        {#if shown > si * 4}
          <div class="mm-background">
            <div class="mm-background-content">
              <div class="mm-background-screen" style:scale={1.08}></div>
            </div>
          </div>
        {/if}
        {#if shown > si * 4 + 1}
          <div class="mm-content">
            <!-- `.mm-area` / `.mm-parallax` / `.mm-band` / `.mm-row`（展开态），按钮见 `MainMenuButton.svelte`。 -->
            <div class="mm-area">
              <div class="mm-parallax">
                <div class="mm-band"></div>
                <div class="mm-row">
                  {#each ['settings', 'play'] as role (role)}
                    <span class="mm-button" data-role={role}>
                      <span class="mm-button-fill" class:is-pressed={role === 'play'}></span>
                      <span class="mm-button-label">
                        <span class="mm-button-icon">
                          {#if role === 'play'}
                            <svg class="mm-play-mark" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="8" r="6.75" fill="none" stroke="currentColor" stroke-width="2.5" /><circle cx="8" cy="8" r="3.5" /></svg>
                          {:else}
                            <Icon name="cog" />
                          {/if}
                        </span>
                        <span class="mm-button-text">{role === 'play' ? 'play' : 'settings'}</span>
                      </span>
                    </span>
                  {/each}
                </div>
              </div>
            </div>
            <div class="mm-flash mm-flash-left"></div>
            <div class="mm-flash mm-flash-right"></div>
            <!-- `.mm-ticker`（MainMenu.svelte 样式「05d」段）。 -->
            <div class="mm-ticker">
              <div class="mm-ticker-title">Title</div>
              <div class="mm-ticker-artist">Artist</div>
            </div>
            <!-- 喷泉星（`StarFountain.svelte` 的 `.star-fountain-particle`，星形裁剪见 `fountainTexture.ts`）。 -->
            <span class="star"></span>
            <!-- 提示条（`MenuTipDisplay.svelte`，结构与样式逐条相同：灯泡、标题行、另起一段的正文；`bootPrecompileTipCard.test.mts` 守着）。 -->
            <div class="mm-tip"><div class="mm-tip-card" style:corner-shape="superellipse(1.3219)"><div class="mm-tip-title"><Icon name="lightbulb" /> <b>Tip: </b></div><div class="mm-tip-body">tip text</div></div></div>
          </div>
        {/if}
        <!-- logo（`MenuLogo.svelte` + `LogoVisualiser.svelte`）。 -->
        <div class="logo-wrap" style:width="{diameter}px" style:height="{diameter}px">
          {#if shown > si * 4 + 2}
            <span class="logo-ripple"><span class="logo-ripple-disc" style:inset="{RIPPLE_INSET_PERCENT}%"></span></span>
            <canvas class="logo-visualiser" style:width="{200 * VISUALISER_EXTENT}%" style:height="{200 * VISUALISER_EXTENT}%" use:paintVisualiser></canvas>
          {/if}
          {#if shown > si * 4 + 3}
            <span class="logo-button">
              <span class="logo-visual">
                <span class="logo-ball" style:box-shadow={ballShadow}>
                  <span class="logo-triangles" style:transform="scale({diameter / 460})">
                    <Triangles variant="v2" width={460} height={460} unit="1px" seed={117} thickness={0.009} scaleAdjust={3} spawnRatio={1.4} top="#ff66ab" bottom="#b6346f" />
                  </span>
                  <span class="logo-flash"></span>
                </span>
                <!-- 字号系数同 `MenuLogo.svelte`（来由见那里的样式注释），两处一致由 `bootPrecompileLogoFace.test.mts` 守着。 -->
                <span class="logo-rim" style:inset="{rimGeometry(diameter).insetPercent}%" style:border-width="{rimGeometry(diameter).borderWidthPx}px"></span>
                <span class="logo-face" style:font-size="{diameter * 0.112}px">osu!next</span>
                <span class="logo-impact" style:border-width="{(10 * diameter) / (460 * 0.94)}px"></span>
              </span>
            </span>
          {/if}
        </div>
      </div>
    </div>
  {/each}

  <!-- A-N1：工具栏（`Toolbar.svelte`、`ToolbarClock.svelte`），PopIn 滑入中。 -->
  {#if shown > 8}
    <div class="toolbar">
      <div class="toolbar-gradient"></div>
      <div class="toolbar-inner">
        {#each [0, 1, 2] as b (b)}
          <span class="toolbar-btn">
            <span class="btn-bg">
              <span class="layer-state" class:on={b === 0}></span>
              <span class="layer-hover" class:on={b === 1}></span>
              <span class="layer-flash" class:on={b === 2}></span>
            </span>
            <span class="btn-label">settings</span>
            {#if b === 2}<span class="volume-display"><span class="volume-fill"></span></span>{/if}
          </span>
        {/each}
        <span class="clock">
          <span class="analog">
            <span class="hand hand-hour"></span>
            <span class="hand hand-minute"></span>
            <span class="hand hand-second"></span>
            <span class="centre"></span>
          </span>
          <span class="digital"><span class="real-time">12:34:56</span><span class="runtime">running 0:01</span></span>
        </span>
        <span class="badge">3</span>
      </div>
    </div>
  {/if}

  <!-- 全屏闪光（`App.svelte` 的 `.game-wide-flash`，片头交接给主菜单的那一刻）。 -->
  {#if shown > 9}
    <div class="game-wide-flash"></div>
  {/if}

  <!-- 菜单光标（`MenuCursor.svelte`，结构与样式照抄；加法层不透明度固定 0.5，只为让它的组合被预编）。 -->
  {#if shown > 10}
    <div class="menu-cursor">
      <div class="menu-cursor-body">
        <svg class="arrow-body" viewBox="0 0 {MENU_CURSOR_BOX} {MENU_CURSOR_BOX}" aria-hidden="true">
          <path class="arrow-edge" d={ARROW_PATH} stroke-width={ARROW_EDGE_WIDTH} />
          <path class="arrow-fill" d={ARROW_PATH} stroke-width={ARROW_JOIN_WIDTH} />
        </svg>
        <div class="additive">
          <svg viewBox="0 0 {MENU_CURSOR_BOX} {MENU_CURSOR_BOX}" aria-hidden="true">
            <path class="arrow-rim" d={ARROW_PATH} stroke-width={ARROW_RIM_WIDTH} />
            <path class="arrow-fill" d={ARROW_PATH} stroke-width={ARROW_JOIN_WIDTH} />
          </svg>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  /* 整棵副本：铺满视口、在最底层、透明度 0.001（8 位输出里舍入为 0，看不见；恰为 0 时浏览器不光栅）。`will-change: opacity` 让透明度在合成时乘，里面的光栅与真屏幕相同。 */
  .pc-root {
    position: fixed;
    inset: 0;
    z-index: -1;
    overflow: hidden;
    opacity: 0.001;
    will-change: opacity;
    pointer-events: none;
    contain: strict;
  }
  /* 屏幕舞台（`App.svelte` 的 `.screen-fit`）：原点左上，变换写在行内。 */
  .pc-stage {
    position: absolute;
    inset: 0;
    transform-origin: 0 0;
  }
  .pc-menu {
    position: absolute;
    inset: 0;
    isolation: isolate;
    overflow: clip;
  }

  /* ---- MainMenu.svelte ---- */
  .mm-background {
    position: absolute;
    inset: var(--toolbar-height) 0 0 0;
  }
  .mm-background-content {
    position: absolute;
    inset: 0;
    will-change: transform;
  }
  .mm-background-screen {
    position: absolute;
    inset: 0;
    background:
      radial-gradient(120% 90% at 50% 38%, hsl(var(--ov-hue) 22% 16%), transparent 60%),
      linear-gradient(175deg, var(--ov-background4), var(--ov-background6) 70%);
  }
  .mm-content {
    position: absolute;
    inset: var(--toolbar-height) 0 0 0;
  }
  .mm-area {
    position: absolute;
    inset: 0;
    isolation: isolate;
    animation: pc-fade 300ms linear infinite alternate;
  }
  .mm-parallax {
    position: absolute;
    inset: 0;
    will-change: transform;
  }
  .mm-band {
    position: absolute;
    left: -50%;
    right: -50%;
    top: 50%;
    height: calc(var(--u) * 100);
    transform: translateY(-50%) scaleY(0.6);
    transform-origin: center;
    background: var(--surface-5);
    border-top: 1px solid var(--border-strong);
    border-bottom: 1px solid var(--border-strong);
    opacity: 0.85;
    animation: pc-band 400ms linear infinite alternate;
  }
  .mm-row {
    position: absolute;
    inset: 0;
    z-index: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: calc(var(--u) * 200);
  }
  .mm-flash {
    position: absolute;
    top: 0;
    bottom: 0;
    width: calc(var(--u) * 400);
    mix-blend-mode: plus-lighter;
    opacity: 0.6;
    pointer-events: none;
  }
  .mm-flash-left {
    left: calc(var(--u) * -200);
    background: linear-gradient(90deg, hsl(var(--accent-h) 85% 68% / 0.55), transparent);
  }
  .mm-flash-right {
    right: calc(var(--u) * -200);
    background: linear-gradient(270deg, hsl(var(--accent-h) 85% 68% / 0.55), transparent);
  }
  .mm-ticker {
    position: absolute;
    top: calc(var(--u) * 5);
    right: calc(var(--u) * 15);
    width: max-content;
    white-space: nowrap;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: calc(var(--u) * 3);
    line-height: 1;
    isolation: isolate;
    animation: pc-fade 400ms linear infinite alternate;
  }
  .mm-ticker::before {
    content: '';
    position: absolute;
    inset: calc(var(--u) * -10) calc(var(--u) * -10) 0 0;
    z-index: -1;
    border-radius: 9999px;
    background: rgb(10.2 10.2 10.2 / 0.3);
    box-shadow: 0 0 calc(var(--u) * 40) calc(var(--u) * 26) rgb(10.2 10.2 10.2 / 0.3);
  }
  .mm-ticker-title {
    font-size: calc(var(--u) * 24);
    font-weight: var(--font-weight-light);
    color: var(--text-primary);
  }
  .mm-ticker-artist {
    font-size: calc(var(--u) * 16);
    color: var(--text-secondary);
  }
  .mm-ticker-title,
  .mm-ticker-artist {
    text-shadow: 0 0.06em 0 rgb(0 0 0 / 0.2);
    text-shadow: 0 0.06em 0 rgb(from currentColor 0 0 0 / calc(0.2 * pow(max(r, g, b) / 255, 2)));
  }
  .star {
    position: absolute;
    left: 20%;
    bottom: 10%;
    width: 14px;
    height: 14px;
    background: hsl(var(--accent-h) 85% 70%);
    clip-path: polygon(50% 0%, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%);
    mix-blend-mode: plus-lighter;
    will-change: transform, opacity;
    animation: pc-spin 600ms linear infinite;
  }
  /* 与 `MenuTipDisplay.svelte` 的同名规则逐条相同（`bootPrecompileTipCard.test.mts` 守着）；只多一条 `animation`，那是副本为合成层存在。 */
  .mm-tip {
    position: absolute;
    bottom: calc(var(--u) * 24);
    left: 50%;
    transform: translateX(-50%) scale(var(--mm-bottom-scale, 1));
    opacity: var(--mm-bottom-alpha, 1);
    width: calc(var(--u) * 620);
    max-width: calc(100% - var(--u) * 64);
  }
  .mm-tip-card {
    transform-origin: 50% 0;
    text-align: center;
    text-wrap: balance;
    padding: calc(var(--u) * 10);
    border-radius: calc(var(--u) * 10);
    border: 1px solid var(--border-strong);
    background: color-mix(in srgb, var(--surface-2) 75%, transparent);
    color: var(--text-secondary);
    font-size: calc(var(--u) * 16);
    line-height: calc(var(--u) * 21.2);
    animation: pc-tip 500ms linear infinite alternate;
  }
  .mm-tip-title {
    color: var(--accent-subtle);
  }
  .mm-tip-title b {
    font-weight: var(--font-weight-semibold);
    color: inherit;
  }
  .mm-tip-body {
    margin-top: calc(var(--u) * 10.6);
  }

  /* ---- MainMenuButton.svelte（展开态） ---- */
  .mm-button {
    position: relative;
    isolation: isolate;
    display: block;
    height: calc(var(--u) * 100);
    width: calc(var(--u) * 160);
    z-index: 1;
    animation: pc-fade 250ms linear infinite alternate;
  }
  .mm-button-fill {
    position: absolute;
    inset: 0;
    z-index: -1;
    transform: skewX(calc(var(--shear-angle) * -1));
    transform-origin: center;
    border-radius: var(--radius-xs);
    overflow: hidden;
    background: var(--surface-2);
    box-shadow: 0 0 calc(var(--u) * 8) hsl(0 0% 0% / 0.2);
  }
  .mm-button-fill::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: calc(var(--u) * 5);
    background: var(--text-tertiary);
  }
  .mm-button[data-role='play'] .mm-button-fill::before {
    left: auto;
    right: 0;
    background: var(--accent);
  }
  .mm-button-fill::after {
    content: '';
    position: absolute;
    inset: 0;
    background: hsl(0 0% 100%);
    mix-blend-mode: plus-lighter;
    opacity: 0;
  }
  .mm-button-fill.is-pressed::after {
    animation: pc-press 300ms linear infinite alternate;
  }
  .mm-button-label {
    position: relative;
    height: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    white-space: nowrap;
    opacity: 0.8;
  }
  .mm-button-icon {
    grid-area: 1 / 1;
    align-self: center;
    justify-self: center;
    display: flex;
    width: 1em;
    height: 1em;
    font-size: calc(var(--u) * 32);
    line-height: 1;
    margin-top: calc(var(--u) * -4);
    color: var(--text-primary);
    transform-origin: calc(var(--u) * 16) calc(var(--u) * 18);
    filter: drop-shadow(0 calc(var(--u) * 2) 0 hsl(0 0% 0% / 0.2));
    rotate: 7deg;
  }
  .mm-play-mark {
    display: block;
    width: 1em;
    height: 1em;
    overflow: visible;
  }
  .mm-button-text {
    grid-area: 1 / 1;
    align-self: end;
    justify-self: center;
    margin: 0 0 calc(var(--u) * 7) calc(var(--u) * -3);
    font-size: calc(var(--u) * 16);
    font-weight: var(--font-weight-medium);
    color: var(--text-primary);
  }

  /* ---- MenuLogo.svelte / LogoVisualiser.svelte ---- */
  .logo-wrap {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
  }
  .logo-ripple {
    position: absolute;
    inset: 0;
  }
  .logo-ripple-disc {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: linear-gradient(180deg, #ff66ab, #cc5289);
    mix-blend-mode: plus-lighter;
    opacity: 0.3;
    will-change: transform;
    animation: pc-scale 500ms linear infinite alternate;
  }
  .logo-visualiser {
    position: absolute;
    left: 50%;
    top: 50%;
    display: block;
    transform: translate(-50%, -50%);
    will-change: transform;
    mix-blend-mode: plus-lighter;
    opacity: 0.5;
  }
  .logo-button {
    position: absolute;
    inset: 0;
    border-radius: 50%;
  }
  .logo-visual {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    will-change: transform;
    animation: pc-scale 450ms linear infinite alternate;
  }
  .logo-ball {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    overflow: hidden;
    isolation: isolate;
    background: linear-gradient(180deg, #ff66ab, #cc5289);
  }
  .logo-triangles {
    position: absolute;
    left: 0;
    top: 0;
    width: 460px;
    height: 460px;
    transform-origin: 0 0;
  }
  .logo-flash {
    position: absolute;
    inset: 0;
    background: white;
    mix-blend-mode: plus-lighter;
    animation: pc-flash 350ms linear infinite alternate;
  }
  .logo-rim {
    position: absolute;
    border-radius: 50%;
    border-style: solid;
    border-color: var(--text-primary);
  }
  .logo-face {
    position: relative;
    z-index: 1;
    font-family: var(--font-family-base);
    font-weight: var(--font-weight-extrabold);
    line-height: 1;
    color: hsl(0 0% 100% / 0.92);
    letter-spacing: -0.035em;
    text-shadow: 0 0.04em 0.12em hsl(340 60% 22% / 0.5);
  }
  .logo-impact {
    position: absolute;
    inset: calc(-50% * (1 / 0.94 - 1));
    border-radius: 50%;
    border-style: solid;
    border-color: white;
    animation: pc-impact 250ms linear infinite alternate;
  }

  /* ---- Toolbar.svelte / ToolbarClock.svelte ---- */
  .toolbar {
    position: absolute;
    inset: 0 0 auto 0;
    height: var(--toolbar-height);
    background: var(--surface-2);
    box-shadow:
      var(--shadow-inset-highlight),
      0 2px 8px hsl(0 0% 0% / 0.35);
    border-bottom: 1px solid var(--border-default);
    animation: pc-slide 500ms linear infinite alternate;
  }
  .toolbar-gradient {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    height: calc(var(--s1) * 80);
    background: linear-gradient(to bottom, hsl(0 0% 0% / 0.7), hsl(0 0% 0% / 0));
    animation: pc-fade 400ms linear infinite alternate;
  }
  .toolbar-inner {
    position: relative;
    height: 100%;
    display: flex;
    align-items: stretch;
  }
  .toolbar-btn {
    position: relative;
    display: flex;
    align-items: center;
    height: 100%;
    color: var(--text-primary);
    font-family: var(--font-family-base);
    font-size: calc(var(--s1) * 14);
    padding: 0 calc(var(--s1) * 15);
  }
  .btn-bg {
    position: absolute;
    inset: calc(var(--s1) * 3);
    border-radius: calc(var(--s1) * 6);
    overflow: hidden;
  }
  .layer-hover,
  .layer-flash,
  .layer-state {
    position: absolute;
    inset: 0;
    opacity: 0;
  }
  .layer-hover {
    background: var(--surface-4);
  }
  .layer-flash::before {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--text-primary);
    opacity: 0.39;
    mix-blend-mode: plus-lighter;
  }
  .layer-state::before {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--accent);
    opacity: 0.45;
  }
  .on {
    animation: pc-fade 300ms linear infinite alternate;
  }
  .btn-label {
    position: relative;
    white-space: nowrap;
  }
  .volume-display {
    position: relative;
    flex: none;
    width: calc(var(--s1) * 3);
    height: calc(var(--s1) * 20);
    margin: 0 calc(var(--s1) * 2.5) 0 calc(var(--s1) * 7.5);
    border-radius: 999px;
    overflow: hidden;
    background: hsl(0 0% 100% / 0.25);
  }
  .volume-fill {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 60%;
    background: var(--text-primary);
  }
  .clock {
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 5);
    padding: 0 calc(var(--s1) * 10);
    color: var(--text-primary);
  }
  .analog {
    position: relative;
    flex: none;
    width: calc(var(--s1) * 22);
    height: calc(var(--s1) * 22);
    border: calc(var(--s1) * 2) solid var(--text-primary);
    border-radius: 50%;
    box-sizing: border-box;
  }
  .hand {
    position: absolute;
    left: 50%;
    top: 50%;
    border-radius: 999px;
    background: var(--text-primary);
  }
  .hand-hour,
  .hand-minute {
    height: calc(var(--s1) * 2.4);
    margin: calc(var(--s1) * -1.2) 0 0 calc(var(--s1) * -1.2);
    transform-origin: calc(var(--s1) * 1.2) 50%;
    box-shadow: 0 0 0 calc(var(--s1) * 0.35) var(--surface-2);
  }
  .hand-hour {
    width: calc(var(--s1) * 22 * 0.34);
    rotate: 37deg;
  }
  .hand-minute {
    width: calc(var(--s1) * 22 * 0.48);
    rotate: 121deg;
  }
  .hand-second {
    width: calc(var(--s1) * 22 * 0.66);
    height: calc(var(--s1) * 1.68);
    margin: calc(var(--s1) * -0.84) 0 0 calc(var(--s1) * -3.36);
    transform-origin: calc(var(--s1) * 3.36) 50%;
    background: var(--accent-subtle);
    animation: pc-spin 900ms linear infinite;
  }
  .centre {
    position: absolute;
    left: 50%;
    top: 50%;
    width: calc(var(--s1) * 2.4);
    height: calc(var(--s1) * 2.4);
    margin: calc(var(--s1) * -1.2) 0 0 calc(var(--s1) * -1.2);
    border-radius: 50%;
    background: var(--accent-subtle);
    box-shadow: 0 0 0 calc(var(--s1) * 0.36) var(--text-primary);
  }
  .digital {
    display: flex;
    flex-direction: column;
    line-height: 1;
  }
  .real-time {
    font-size: calc(var(--s1) * 16);
    font-variant-numeric: tabular-nums;
    letter-spacing: calc(var(--s1) * -0.5);
  }
  .runtime {
    font-size: calc(var(--s1) * 10);
    font-weight: 600;
    color: var(--accent-subtle);
  }
  .badge {
    align-self: center;
    min-width: calc(var(--s1) * 16);
    height: calc(var(--s1) * 16);
    padding: 0 calc(var(--s1) * 4);
    border-radius: var(--radius-pill);
    background: var(--danger);
    color: var(--gray-50);
    font-size: calc(var(--s1) * 10);
    line-height: calc(var(--s1) * 16);
    text-align: center;
    box-shadow: 0 0 0 calc(var(--s1) * 2) var(--surface-2);
  }

  /* ---- App.svelte `.game-wide-flash` ---- */
  .game-wide-flash {
    position: absolute;
    inset: 0;
    background: #fff;
    mix-blend-mode: plus-lighter;
    animation: pc-fade 1000ms linear infinite alternate;
  }

  /* ---- MenuCursor.svelte ---- */
  .menu-cursor {
    position: absolute;
    left: 40%;
    top: 40%;
    will-change: transform, opacity;
    animation: pc-spin 700ms linear infinite;
  }

  .menu-cursor-body {
    position: relative;
    --mc-k: 1;
    width: 28px;
    height: 28px;
  }

  .menu-cursor-body svg {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    display: block;
  }

  .arrow-body {
    filter: drop-shadow(0 calc(1px * var(--mc-k)) calc(1.5px * var(--mc-k)) hsl(0 0% 0% / 0.28));
  }

  .arrow-edge {
    fill: var(--menu-cursor-edge);
    stroke: var(--menu-cursor-edge);
    stroke-linejoin: round;
  }

  .arrow-fill {
    fill: var(--menu-cursor-fill);
    stroke: var(--menu-cursor-fill);
    stroke-linejoin: round;
  }

  .additive {
    position: absolute;
    inset: 0;
    opacity: 0.5;
  }

  .arrow-rim {
    fill: var(--menu-cursor-additive);
    stroke: var(--menu-cursor-additive);
    stroke-linejoin: round;
  }

  /* 让需要在合成时变化的层真的成层、真的在变（透明度 / 变换动画），合成器那一侧的程序也编到。 */
  @keyframes pc-fade {
    from {
      opacity: 0.2;
    }
    to {
      opacity: 0.9;
    }
  }
  @keyframes pc-band {
    from {
      transform: translateY(-50%) scaleY(0.2);
    }
    to {
      transform: translateY(-50%) scaleY(1);
    }
  }
  @keyframes pc-slide {
    from {
      translate: 0 -60%;
    }
    to {
      translate: 0 0;
    }
  }
  @keyframes pc-scale {
    from {
      transform: scale(0.95);
    }
    to {
      transform: scale(1.05);
    }
  }
  @keyframes pc-spin {
    from {
      rotate: 0deg;
    }
    to {
      rotate: 360deg;
    }
  }
  @keyframes pc-tip {
    from {
      opacity: 0.3;
      transform: scale(0.9);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }
  @keyframes pc-press {
    from {
      opacity: 0;
    }
    to {
      opacity: 0.1;
    }
  }
  @keyframes pc-flash {
    from {
      opacity: 0.05;
    }
    to {
      opacity: 0.4;
    }
  }
  @keyframes pc-impact {
    from {
      opacity: 1;
      transform: scale(1);
    }
    to {
      opacity: 0.2;
      transform: scale(1.12);
    }
  }
</style>
