<script lang="ts">
  // 05b 号票，票面第 2 条：启动 Intro（故事 389）。只做官方默认的 Triangles 那一种，
  // 形状与时序照 `osu.Game/Screens/Menu/IntroTriangles.cs`（`$OW_REF_ROOT/osu` @
  // pinned-b11b274d），图形自绘——时间轴数值核心已抽成纯函数 `./introTimeline.ts`（已离线单测），
  // 本文件只是命令式外壳：rAF 循环把"经过的毫秒数"喂给 `introFrameAt`，据此渲染。
  //
  // **不含任何音频**：官方原版有语音（`Intro/welcome`/`Intro/seeya`）与主题曲，两者的采样名属于
  // `ppy.osu.Game.Resources`（版权判据：贴图/音效名永不可抄），本移植只做纯视觉时间轴。
  //
  // **不可跳过**：`IntroScreen.cs`/`IntroTriangles.cs` 通篇没有任何点击/按键跳过处理
  // （`ensureEventuallyArrivingAtMenu()` 的 8000ms 只是"音频卡死"故障兜底，不是用户可触发的跳过），
  // 因此本组件同样不提供跳过交互——按 leader 在 brief 里的裁定，不为测试加产品里没有的跳过开关，
  // 测试因此增加的耗时记入报告的 `decisionsForLeader`。
  //
  // **"每次会话首次加载页面播放一次"是 draft §2.2 标注的推论**（官方原文是"客户端每次启动"，
  // 纯前端语境下没有"启动进程"概念）——`App.svelte` 只在模块级 `introPlayed` 标记为 false 时渲染
  // 本组件（模块级变量随整页刷新自然重置，天然实现"刷新会再放、同会话内不重复"）。
  import { onMount, onDestroy } from 'svelte'
  import { introFrameAt, INTRO_RULESETS_1_MS, type IntroFrame } from './introTimeline.ts'
  import { welcomeFitScale } from './introWelcomeFit.ts'
  import { screenUnits } from '../../design/screenUnits.ts'
  import { createGlitchTriangles, glitchTriangleShape, stepGlitchTriangles, type GlitchTriangle, type Point } from './introGlitch.ts'
  import RulesetIcon from '../RulesetIcon.svelte'
  import { claimSharedLogo } from '../sharedLogo/logoLayerHost.ts'
  import { MAIN_MENU_LOGO_DIAMETER } from './menuLogoLayout.ts'
  import { liveMenuUnit } from './menuUnit.ts'

  interface Props {
    onComplete: () => void
  }
  let { onComplete }: Props = $props()

  let frame = $state<IntroFrame>(introFrameAt(0))
  /** 测试读数：当前帧喂给 `introFrameAt` 的毫秒数（e2e 逐帧采样时用它把渲染值对回时间轴模型）。 */
  let elapsedMs = $state(0)
  let rafHandle: number | null = null
  let startMs: number | null = null
  let completed = false
  let stageEl: HTMLDivElement | null = null
  let glitchCanvas: HTMLCanvasElement | null = null
  const glitch = createGlitchTriangles()

  /**
   * 欢迎语的「宽度放得下」系数（`introWelcomeFit.ts`）：文字最宽时（字距涨到欢迎语淡出前的最后一帧）的笔画宽，用一个隐藏的探针按 1 px 一个单位量出来，
   * 再按此刻的屏幕单位 s1 与视口宽算系数。竖屏手机上单位按长边算，不取这一次 min 文字会比视口宽。桌面与横屏里系数恒为 1。
   */
  const WELCOME_FULL_TEXT = introFrameAt(INTRO_RULESETS_1_MS - 1).welcomeText
  const WELCOME_MAX_SPACING = introFrameAt(INTRO_RULESETS_1_MS - 1).welcomeSpacing
  let welcomeProbe: HTMLSpanElement | null = null
  let welcomeFit = $state(1)
  function measureWelcomeFit(): void {
    if (!welcomeProbe) return
    const inkWidthUnits = welcomeProbe.getBoundingClientRect().width - WELCOME_MAX_SPACING
    const w = window.innerWidth
    welcomeFit = welcomeFitScale(screenUnits(w, window.innerHeight).s1, w, inkWidthUnits)
  }

  /**
   * 119（A-13）：官方 GlitchingTriangles（`IntroTriangles.cs` `Update()`）——容器 0.4 x 0.16 屏幕、居中，
   * 每 22 ms 在里面随机位置生成一个三角（边长 (rand+0.2)x80，一半只描边），120 ms 线性淡出，加色混合；
   * 整层在 text_glitch 瞬时出现、rulesets_1 瞬时消失（`trianglesVisible` 直接切，没有层级淡入淡出）。
   * 125：边长与挖空宽度是官方屏幕单位，乘 u（`glitchTriangleShape`）；只描边的那种照官方 `OutlineTriangle` 用外三角挖掉同心内三角（evenodd 填充）。
   */
  let glitchHue: string | null = null
  let glitchCtx: CanvasRenderingContext2D | null = null
  /** 上一帧画过东西：只有这时才需要清屏（不画也不清的帧不让画布变脏，省掉一次上传）。 */
  let glitchDirty = false
  function tracePoints(ctx: CanvasRenderingContext2D, pts: readonly [Point, Point, Point]): void {
    ctx.moveTo(pts[0][0], pts[0][1])
    ctx.lineTo(pts[1][0], pts[1][1])
    ctx.lineTo(pts[2][0], pts[2][1])
    ctx.closePath()
  }
  /**
   * 画布只盖住官方容器（0.4 x 0.16 屏幕、居中）再向右下各留 96 个单位（三角最大边长 1.2 x 80），见样式里的 `.intro-triangles`。
   * 126：用 CPU 画布（`willReadFrequently`）。GPU 画布第一次画这种路径时，GPU 进程要现编一个着色器程序（远端冷启动 trace：
   * Skia `StrokeTessellateOp` → `GrGLProgramBuilder::finalize` → `driver_link_program` 约 200 ms），text_glitch 那一刻卡一大帧；
   * 几十个小三角在 CPU 上画只要零点几毫秒，合成时按纹理贴上去，用的是开场早已编好的程序。
   */
  function drawGlitch(atMs: number, visible: boolean): void {
    const canvas = glitchCanvas
    if (!canvas || !stageEl) return
    if (!visible && !glitchDirty) return
    const cssW = canvas.clientWidth
    const cssH = canvas.clientHeight
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr)
      canvas.height = Math.round(cssH * dpr)
    }
    glitchCtx ??= canvas.getContext('2d', { willReadFrequently: true })
    const ctx = glitchCtx
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssW, cssH)
    glitchDirty = false
    if (!visible) return
    const tris: readonly GlitchTriangle[] = stepGlitchTriangles(glitch, atMs, Math.random)
    const box = { x: 0, y: 0, w: stageEl.clientWidth * 0.4, h: stageEl.clientHeight * 0.16 }
    // 品牌色相在片头这三秒里不会变：读一次，不在每帧强制样式计算。
    glitchHue ??= getComputedStyle(stageEl).getPropertyValue('--accent-h').trim() || '220'
    const unit = liveMenuUnit()
    ctx.globalCompositeOperation = 'lighter'
    ctx.fillStyle = `hsl(${glitchHue} 60% 88%)`
    for (const t of tris) {
      const shape = glitchTriangleShape(t, box, unit)
      ctx.globalAlpha = t.alpha
      ctx.beginPath()
      tracePoints(ctx, shape.outer)
      if (shape.inner) tracePoints(ctx, shape.inner)
      ctx.fill('evenodd')
      glitchDirty = true
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }

  /**
   * 05e：片头结束时在屏心认领共享 logo（官方 `IntroTriangles.cs:246-258`：`logo_2` 处 `logo.FadeIn()`，然后 `LoadMenu()`）。
   * 认领的是「片头」这个持有者，紧接着 `onComplete()` 让主菜单挂载并认领，交接起点就是这里的静止帧（屏心、scale 1、alpha 1）。
   * 几何在认领时取一次快照：片头屏随即卸载，不能让后面的交接再去量一个已脱离文档的节点。
   */
  function claimIntroLogo(): void {
    if (!stageEl) return
    const r = stageEl.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    claimSharedLogo({
      owner: 'intro',
      input: 'click',
      disabled: true,
      geometry: () => ({ cx, cy, restScale: 1, visualDiameterAtRest: MAIN_MENU_LOGO_DIAMETER * liveMenuUnit() }), // 117（A-01）：与主菜单同一个基准；131：此刻的屏上单位（工具栏收起，= s1），与 Initial 态主菜单相同，交接不跳
    })
  }

  /**
   * 282：片头挂上的时刻（`onMount` 里的 `performance.now()`）。时间轴的零点取「第一次回调的 rAF 时间戳」与它中较晚的那个。
   * rAF 时间戳是这一帧开始的时刻，不是回调真正跑的时刻：挂载前 247 的同步链接占住主线程 0.9–1.4 s（远端冷启动），挂载接在同一个任务里，
   * 这期间已经开始的那一帧等任务结束才跑回调，时间戳比片头挂上还早那么久。拿它当零点，第二帧的读数就是 900–1500 ms，欢迎文字大半被跳过。
   * 官方片头时钟在片头加载完、加进来时才 `Start()`（`IntroTriangles.cs:62-89`），零点不早于片头存在。
   */
  let mountedAtMs = Number.NEGATIVE_INFINITY

  function tick(nowMs: number): void {
    if (startMs === null) startMs = Math.max(nowMs, mountedAtMs)
    const at = Math.max(0, nowMs - startMs)
    elapsedMs = at
    const next = introFrameAt(at)
    frame = next
    drawGlitch(at, next.trianglesVisible)
    if (next.complete) {
      if (!completed) {
        completed = true
        claimIntroLogo()
        onComplete()
      }
      return // 已完成，停止排下一帧（父组件即将卸载本组件）
    }
    rafHandle = requestAnimationFrame(tick)
  }

  onMount(() => {
    mountedAtMs = performance.now()
    measureWelcomeFit()
    // 字体晚到会改变字宽：到位后再量一次。
    void document.fonts?.ready.then(measureWelcomeFit)
    window.addEventListener('resize', measureWelcomeFit)
    rafHandle = requestAnimationFrame(tick)
    // 修复轮 2（leader 裁定 2026-09-23 item 5）：给"工具栏首页不重放 Intro"这条断言一个真正能
    // 被拔线抓到的信号——此前的 e2e 只断言"点完之后某个时刻 intro-screen count 为 0"，如果
    // `handleToolbarHome` 被错误地改成路由回 `'intro'`，Intro 会真的挂载并播 3 秒再自动完成，
    // Playwright 默认 5s 轮询窗口仍然能在它消失之后观察到 count=0，断言照样通过——等于测不出真
    // 重放。这个计数器直接记录"Intro 组件被挂载过几次"，不依赖任何时序窗口：只要被挂载第二次，
    // 计数就会变成 2，routing spec 断言它全程恒为 1。无条件暴露，同本仓一贯的 `window.__ow*`
    // 测试钩子惯例（不加 env 判断）。 */
    const w = window as unknown as { __owIntroMountCount?: number }
    if (__OW_TEST_HOOKS__) {
      w.__owIntroMountCount = (w.__owIntroMountCount ?? 0) + 1
    }
  })
  onDestroy(() => {
    window.removeEventListener('resize', measureWelcomeFit)
    if (rafHandle !== null) cancelAnimationFrame(rafHandle)
  })
</script>

<div class="intro-stage" data-testid="intro-screen" data-complete={frame.complete} data-elapsed={elapsedMs} bind:this={stageEl}>
  <!-- 官方 GlitchingTriangles：随机三角形闪现故障层（`introGlitch.ts` 出时间与位置，canvas 加色混合自绘）。 -->
  <canvas class="intro-triangles" data-testid="intro-triangles" data-visible={frame.trianglesVisible} bind:this={glitchCanvas} aria-hidden="true"></canvas>

  {#if frame.welcomeTextVisible && frame.welcomeText}
    <!-- 官方 :139-145：Light 42，Spacing 起始 5，text_4 起 5000 ms 线性到 50；Padding.Bottom 10（都是屏幕单位，125 起乘 u）。
         CSS 的 letter-spacing 会在末字之后也留一份，右侧负边距抵掉，字距增大时文字仍以屏心为中。 -->
    <p
      class="intro-welcome-text"
      data-testid="intro-welcome-text"
      style:--welcome-fit={welcomeFit}
      style:letter-spacing="calc(var(--welcome-u) * {frame.welcomeSpacing})"
      style:margin-right="calc(var(--welcome-u) * {-frame.welcomeSpacing})"
    >{frame.welcomeText}</p>
  {/if}
  <!-- 欢迎语最宽时的探针：1 px 一个单位、不可见、不占位，只为量字宽（见 measureWelcomeFit）。 -->
  <span class="intro-welcome-probe" aria-hidden="true" bind:this={welcomeProbe} style:letter-spacing="{WELCOME_MAX_SPACING}px">{WELCOME_FULL_TEXT}</span>

  {#if frame.rulesetsVisible}
    <!-- 官方 RulesetFlow（:271-300）：外层容器线性缩放，内层图标行的 Scale 与 Spacing 在 1450/1650/1850 瞬切（200/30/10，1/2/4）。
         图标与难度面板共用同一套自绘形状（RulesetIcon.svelte），不使用官方 OsuIcon 字体字形。每个图标占 30x30 单位的槽（125 起乘 u）。 -->
    <div class="intro-rulesets-outer" data-testid="intro-rulesets-outer" style:transform="scale({frame.rulesetsOuterScale})">
      <div
        class="intro-rulesets"
        data-testid="intro-rulesets"
        style:gap="calc(var(--u) * {frame.rulesetsSpacing})"
        style:transform="scale({frame.rulesetsScale})"
      >
        <span class="intro-ruleset-icon" data-mode="osu" aria-hidden="true"><span class="glyph"><RulesetIcon mode="osu" /></span></span>
        <span class="intro-ruleset-icon" data-mode="taiko" aria-hidden="true"><span class="glyph"><RulesetIcon mode="taiko" /></span></span>
        <span class="intro-ruleset-icon" data-mode="catch" aria-hidden="true"><span class="glyph"><RulesetIcon mode="catch" /></span></span>
        <span class="intro-ruleset-icon" data-mode="mania" aria-hidden="true"><span class="glyph"><RulesetIcon mode="mania" /></span></span>
      </div>
    </div>
  {/if}

  {#if !frame.lazerLogoVisible && !frame.complete}
    <!-- 126：预热 lazer logo 的绘制程序。环的进度用 stroke-dasharray 画，Skia 在 GPU 上用 ButtCappedDashedCircleOp 画它，
         浏览器 GPU 进程里第一次画时要现编着色器程序（远端冷启动 trace：GrGLProgramBuilder::finalize → driver_link_program 约 95 ms），
         此前这一下落在 logo 出现后约 40–120 ms，卡掉一大帧。这里从片头第一帧起画一个同样结构、同样描边与虚线的环（黑色画在黑底上，看不见），
         让那次编译落在开场的欢迎字段（远端实测落在 300–450 ms：画面只有静止的「wel」，400 ms 换字可能晚一帧，没有连续动画可卡）；
         logo 真正出现时程序已经在缓存里。 -->
    <svg class="intro-lazer-logo-warmup" data-testid="intro-lazer-logo-warmup" viewBox="0 0 960 960" aria-hidden="true">
      <g transform="rotate(-90 480 480)">
        <circle class="logo-highlight" cx="480" cy="480" r="239" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="0.5" />
        <circle class="logo-background" cx="480" cy="480" r="239" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="0.5" />
      </g>
    </svg>
  {/if}

  {#if frame.lazerLogoVisible}
    <!-- 官方 LazerLogo（960 见方，IntroTriangles.cs:282-320）：Progress 0 到 1 逐笔画出，Scale 先 1.2x1.2 停住、再 InQuint 收到 0.4（总缩放见 introTimeline.ts）。
         剪影是自绘的环（官方 logo 贴图属于资源包，不抄）：环外径 500/960，收尾 0.4 倍时约 200 个屏幕单位，与主菜单球径（200u，117）对上。
         125：层次照官方 InternalChildren 的顺序——先加的 highlight（Color4.White）在下，后加的 background（OsuColour.Gray(0.6f)）在上，
         两层同一个 Progress（stroke-dashoffset）。highlight 比 background 宽，从灰环两侧各露出一圈白边。颜色是官方 .cs 里的值，且无彩色。 -->
    <svg
      class="intro-lazer-logo"
      data-testid="intro-lazer-logo"
      data-progress={frame.lazerLogoProgress.toFixed(4)}
      viewBox="0 0 960 960"
      style:transform="translate(-50%, -50%) scale({frame.lazerLogoScale})"
      aria-hidden="true"
    >
      <g transform="rotate(-90 480 480)">
        <circle class="logo-highlight" data-layer="highlight" cx="480" cy="480" r="239" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset={1 - frame.lazerLogoProgress} />
        <circle class="logo-background" data-layer="background" cx="480" cy="480" r="239" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset={1 - frame.lazerLogoProgress} />
      </g>
    </svg>
  {/if}
</div>

<style>
  .intro-stage {
    /* 131：片头期间工具栏收起（`StartupScreen`），官方屏幕层的单位此刻等于外层单位 s1（`OsuGame.cs:1722` 的 toolbarOffset 为 0）。
     * 片头不进屏幕舞台的映射（`App.svelte` 的 `.screen-fit`），所以本屏里的 `--u` 直接取 `--s1`；脚本里同一个数是 `liveMenuUnit()`。 */
    --u: var(--s1);
    position: fixed;
    inset: 0;
    z-index: 100;
    display: grid;
    place-items: center;
    /* 46a：黑底是**固定值，不进令牌**。开场过渡屏在主题屏之前，没有 `[data-theme]` 可换相；
     * 官方开场把背景屏染成黑色（`IntroScreen.cs:95-97` `Colour = Color4.Black`、`:242` `FadeColour(Color4.Black, 100)`）
     * ——它属于「无主题可换」的固定值，与 `Gameplay.svelte` 的播放区黑底同一类。
     * 同段其余颜色已经挂在 `--accent-h` 上（随品牌色走）。 */
    background: #000;
    overflow: hidden;
  }

  /* 官方整层瞬时出现 / 消失（IntroTriangles.cs:213、:220），没有淡入淡出；可见与否由 canvas 里画不画决定。
   * 126：画布只盖官方容器（Size 0.4 x 0.16、居中，:131-137）加右下 96 个单位（三角左上角落在容器里，最大边长 1.2 x 80），
   * CPU 画布每帧上传的面积因此只有全屏的十分之一左右。 */
  .intro-triangles {
    position: absolute;
    left: 30%;
    top: 42%;
    width: calc(40% + var(--u) * 96);
    height: calc(16% + var(--u) * 96);
    pointer-events: none;
  }

  /* 欢迎语的单位：屏幕单位乘「宽度放得下」系数（introWelcomeFit.ts；系数 1 时就是 --u，桌面与横屏不变）。 */
  .intro-welcome-text {
    --welcome-u: calc(var(--u) * var(--welcome-fit, 1));
    position: relative;
    z-index: 1;
    font-family: var(--font-family-base);
    font-weight: var(--font-weight-light, 300);
    /* 官方 OsuFont Light 42（IntroTriangles.cs:143）；字距由内联样式逐帧给（5 到 50 个单位）。
     * 125：片头在官方 ScalingContainer 里，长度都是屏幕单位，乘 `--u`（与主菜单同一个 u，117；交接给主菜单的 logo 也按它算）。 */
    font-size: calc(var(--welcome-u) * 42);
    padding-bottom: calc(var(--welcome-u) * 10);
    white-space: nowrap;
    /* 46a：同上，黑底上的白字属于「无主题可换」的固定值（官方开场欢迎语是默认白色的 `OsuSpriteText`，
     * `IntroTriangles.cs:138`），不进令牌；0.92 是在纯白上压一点、留出与故障层的层次。 */
    color: hsl(0 0% 100% / 0.92);
    margin: 0;
  }

  .intro-welcome-probe {
    position: absolute;
    left: 0;
    top: 0;
    visibility: hidden;
    pointer-events: none;
    white-space: nowrap;
    font-family: var(--font-family-base);
    font-weight: var(--font-weight-light, 300);
    font-size: 42px;
  }

  .intro-rulesets-outer {
    position: relative;
    z-index: 1;
  }
  .intro-rulesets {
    display: flex;
    align-items: center;
    justify-content: center;
    color: hsl(var(--accent-h) 75% 68%);
  }

  /* 官方 ConstrainedIconContainer 30x30（IntroTriangles.cs:339）；形状盒按可见高度换算：
     RulesetIcon 的 osu 环外径 13.8/16、taiko 圆环 13/16，要在槽里画满 30 个单位，盒取 30/(13.8/16)=34.8；
     catch 水滴高 12/16、mania 柱高 11/16，按与环等高放大（46f 视觉循环定的比例 0.92 / 1 对 0.8）。125 起都乘 `--u`。 */
  .intro-ruleset-icon {
    position: relative;
    display: block;
    flex: none;
    width: calc(var(--u) * 30);
    height: calc(var(--u) * 30);
  }
  .intro-ruleset-icon .glyph {
    position: absolute;
    left: 50%;
    top: 50%;
    display: block;
    width: calc(var(--u) * 34.8);
    height: calc(var(--u) * 34.8);
    transform: translate(-50%, -50%);
  }
  .intro-ruleset-icon[data-mode='catch'] .glyph {
    width: calc(var(--u) * 40);
    height: calc(var(--u) * 40);
  }
  .intro-ruleset-icon[data-mode='mania'] .glyph {
    width: calc(var(--u) * 43.5);
    height: calc(var(--u) * 43.5);
  }

  /* 117（A-01）：960 是官方屏幕单位（`IntroTriangles` 在 ScalingContainer 里），乘 `--u`，收尾时环与接手的主菜单球（200u）同大，
   * 不在交接那一帧跳一下（1920×1080 时此前环收到 200 px、球是 266.6 px）。 */
  .intro-lazer-logo {
    position: absolute;
    left: 50%;
    top: 50%;
    z-index: 1;
    width: calc(var(--u) * 960);
    height: calc(var(--u) * 960);
  }
  .intro-lazer-logo circle,
  .intro-lazer-logo-warmup circle {
    fill: none;
  }
  /* 126：预热环（见模板注释）。左上角、240 px 见方（描边约 4–6 px，与正式的环走同一种绘制，不落到发丝线的分支），黑色画在片头的黑底上。 */
  .intro-lazer-logo-warmup {
    position: absolute;
    left: 0;
    top: 0;
    width: 240px;
    height: 240px;
    pointer-events: none;
  }
  .intro-lazer-logo-warmup circle {
    stroke: #000;
  }
  /* 125：官方 LazerLogo 两层的颜色（IntroTriangles.cs:310、:316），写在 .cs 里的值可抄；黑底上的固定值，同上不进令牌。
   * 宽度是 960 见方里的单位：highlight 228–250、background 231–247，两侧各露 3 个单位的白边；外径 250 与主菜单球径对上（见模板注释）。 */
  .logo-highlight {
    stroke: #fff;
    stroke-width: 22px;
  }
  .logo-background {
    stroke: rgb(153 153 153);
    stroke-width: 16px;
  }
</style>
