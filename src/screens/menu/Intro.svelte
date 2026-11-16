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
  import { introFrameAt, INTRO_TOTAL_MS, type IntroFrame } from './introTimeline.ts'
  import RulesetIcon from '../RulesetIcon.svelte'
  import { claimSharedLogo } from '../sharedLogo/logoLayerHost.ts'
  import { MAIN_MENU_LOGO_DIAMETER } from './menuLogoLayout.ts'
  import { menuUnit } from './menuUnit.ts'

  interface Props {
    onComplete: () => void
  }
  let { onComplete }: Props = $props()

  let frame = $state<IntroFrame>(introFrameAt(0))
  let rafHandle: number | null = null
  let startMs: number | null = null
  let completed = false
  let stageEl: HTMLDivElement | null = null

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
      geometry: () => ({ cx, cy, restScale: 1, visualDiameterAtRest: MAIN_MENU_LOGO_DIAMETER * menuUnit() }), // 117（A-01）：与主菜单同为 200 个屏幕单位，交接不跳
    })
  }

  function tick(nowMs: number): void {
    if (startMs === null) startMs = nowMs
    const next = introFrameAt(nowMs - startMs)
    frame = next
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
    rafHandle = requestAnimationFrame(tick)
    // 修复轮 2（leader 裁定 2026-09-23 item 5）：给"工具栏首页不重放 Intro"这条断言一个真正能
    // 被拔线抓到的信号——此前的 e2e 只断言"点完之后某个时刻 intro-screen count 为 0"，如果
    // `handleToolbarHome` 被错误地改成路由回 `'intro'`，Intro 会真的挂载并播 3 秒再自动完成，
    // Playwright 默认 5s 轮询窗口仍然能在它消失之后观察到 count=0，断言照样通过——等于测不出真
    // 重放。这个计数器直接记录"Intro 组件被挂载过几次"，不依赖任何时序窗口：只要被挂载第二次，
    // 计数就会变成 2，routing spec 断言它全程恒为 1。无条件暴露，同本仓一贯的 `window.__ow*`
    // 测试钩子惯例（不加 env 判断）。 */
    const w = window as unknown as { __owIntroMountCount?: number }
    w.__owIntroMountCount = (w.__owIntroMountCount ?? 0) + 1
  })
  onDestroy(() => {
    if (rafHandle !== null) cancelAnimationFrame(rafHandle)
  })
</script>

<div class="intro-stage" data-testid="intro-screen" data-complete={frame.complete} bind:this={stageEl}>
  <!-- 官方 GlitchingTriangles：随机三角形闪现故障层。素材自绘（纯 CSS 三角形，非官方贴图）。 -->
  <div class="intro-triangles" class:is-visible={frame.trianglesVisible} aria-hidden="true">
    <span class="intro-triangle t1"></span>
    <span class="intro-triangle t2"></span>
    <span class="intro-triangle t3"></span>
  </div>

  {#if frame.welcomeTextVisible && frame.welcomeText}
    <p class="intro-welcome-text" data-testid="intro-welcome-text">{frame.welcomeText}</p>
  {/if}

  {#if frame.rulesetsVisible}
    <!-- 官方 RulesetFlow：四模式图标横排飞向镜头（Scale 从 0.8 涨到 4）。图标与难度面板共用同一套自绘形状（RulesetIcon.svelte），
         不使用官方 OsuIcon 字体字形。 -->
    <div class="intro-rulesets" data-testid="intro-rulesets" style:--intro-ruleset-scale={frame.rulesetsScale}>
      <span class="intro-ruleset-icon" data-mode="osu" aria-hidden="true"><RulesetIcon mode="osu" /></span>
      <span class="intro-ruleset-icon" data-mode="taiko" aria-hidden="true"><RulesetIcon mode="taiko" /></span>
      <span class="intro-ruleset-icon" data-mode="catch" aria-hidden="true"><RulesetIcon mode="catch" /></span>
      <span class="intro-ruleset-icon" data-mode="mania" aria-hidden="true"><RulesetIcon mode="mania" /></span>
    </div>
  {/if}

  {#if frame.lazerLogoVisible}
    <!-- 官方 LazerLogo：双层剪影随 Progress 展开——本移植用一个简单描边圆环近似"正在成形的
         logo 剪影"，播完立即让位给真正的 MenuLogo（由 App.svelte 切到 'menu' 屏后接手）。 -->
    <div class="intro-lazer-logo" data-testid="intro-lazer-logo" aria-hidden="true"></div>
  {/if}
</div>

<style>
  .intro-stage {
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

  .intro-triangles {
    position: absolute;
    inset: 0;
    opacity: 0;
    transition: opacity 120ms linear;
    pointer-events: none;
  }
  .intro-triangles.is-visible {
    opacity: 1;
  }
  .intro-triangle {
    position: absolute;
    width: 60px;
    height: 60px;
    background: hsl(var(--accent-h) 70% 60% / 0.5);
    clip-path: polygon(50% 0%, 100% 100%, 0% 100%);
    mix-blend-mode: plus-lighter;
  }
  .t1 {
    left: 20%;
    top: 30%;
  }
  .t2 {
    left: 65%;
    top: 55%;
  }
  .t3 {
    left: 40%;
    top: 70%;
  }

  .intro-welcome-text {
    position: relative;
    z-index: 1;
    font-family: var(--font-family-base);
    font-weight: var(--font-weight-light, 300);
    font-size: 2.5rem;
    letter-spacing: 0.2em;
    /* 46a：同上，黑底上的白字属于「无主题可换」的固定值（官方开场欢迎语是默认白色的 `OsuSpriteText`，
     * `IntroTriangles.cs:138`），不进令牌；0.92 是在纯白上压一点、留出与故障层的层次。 */
    color: hsl(0 0% 100% / 0.92);
    margin: 0;
  }

  .intro-rulesets {
    position: relative;
    z-index: 1;
    display: flex;
    gap: var(--space-lg);
    font-size: 1.5rem;
    color: hsl(var(--accent-h) 75% 68%);
    transform: scale(var(--intro-ruleset-scale, 1));
    transition: transform 200ms linear;
  }

  /* 46f：RulesetIcon 撑满这个盒子。盒子取 0.8em（osu 环外径 13.8/16 个单位，taiko 圆环 13/16，二者同高）；
     catch 水滴高 12/16、mania 柱高 11/16，按可见高度放大到与环同高（视觉循环第一轮定）。 */
  .intro-ruleset-icon {
    display: block;
    width: 0.8em;
    height: 0.8em;
  }

  .intro-ruleset-icon[data-mode='catch'] {
    width: 0.92em;
    height: 0.92em;
  }

  .intro-ruleset-icon[data-mode='mania'] {
    width: 1em;
    height: 1em;
  }

  .intro-lazer-logo {
    position: relative;
    z-index: 1;
    width: 220px;
    height: 220px;
    border-radius: 50%;
    border: 4px solid hsl(var(--accent-h) 80% 68% / 0.9);
    box-shadow: 0 0 60px hsl(var(--accent-h) 70% 55% / 0.5);
    animation: intro-logo-appear 400ms var(--ease-out-expo, ease-out) both;
  }
  @keyframes intro-logo-appear {
    0% {
      opacity: 0;
      transform: scale(0.6);
    }
    100% {
      opacity: 1;
      transform: scale(1);
    }
  }
</style>
