<script lang="ts">
  // 07b：血条（官方 `ArgonHealthDisplay.cs`，`pinned-b11b274d`）：位置 (50, 20)、宽 300、内容盒高 = BarHeight 30 + 2 × 半径 10 = 50（`ArgonSkin.cs:169-176`、`ArgonHealthDisplay.cs:61`、`:239`）。
  // 路径着色器（`ArgonBarPath`）是官方资源库里的文件，不在 `.cs` 里，路径形状自绘：横向胶囊，粗 20（半径 10），中心线在盒子顶端的 y = 10 ——
  // 依据是血条线（`ArgonSkin.cs:182`）的 Y = 血条 Y + `MAIN_PATH_RADIUS`，正好接在这条中心线上；分数在它下面（`:192` 的 Y = 50）。已知偏离：盒子下半（BarHeight 的 30）官方怎样用在路径上不可知，这里留空（发光溢出用）。
  // 动态照官方：显示值按半衰期 50 ms 阻尼追血量；失误时「损伤段」（显示值 → 失误前的发光值）停 500 ms 变红再收回（`healthDisplayModel.ts`）。
  // 122：开局 3 s 逐步充满并每步闪一次（`HealthDisplay.cs:105-123`）、命中时光晕闪白（`ArgonHealthDisplay.cs:188-198`）、失误时损伤段从白经粉到红（`:200-216`）；曲线都在 `healthDisplayModel.ts`，这里每帧把它的读数写成 CSS 变量与宽度。
  import { onMount } from 'svelte'
  import { t } from '../../i18n/index.ts'
  import { GameplayStrings } from '../../i18n/strings/gameplay.ts'
  import { createHealthDisplay, revertHealthDisplay, startInitialAnimation, stepHealthDisplay } from './healthDisplayModel.ts'
  import { HEALTH, HEALTH_LINE, PLACEMENTS, placementStyle, type Placement } from './hudLayout.ts'

  interface Props {
    /** 0–1。 */
    health: number
    /** 自上次以来出现了新的失误（命中判定但血量减少），每次递增。 */
    missCount: number
    /** 自上次以来成功命中的判定数，每次递增（官方 `HealthDisplay.onNewJudgement`：`IsHit` 且不是 `IgnoreHit` 时 `Flash`）。 */
    hitCount?: number
    /** #121：判定被撤销（往回 seek、回退）的次数，每次递增：变了就收掉失误显示（`revertHealthDisplay`）。 */
    reverts?: number
    /** 皮肤布局 JSON 给的位置（39i）；省略用官方 Argon 默认位置。 */
    placement?: Placement | null
    /** 血条线（`ArgonSkin.cs:178-184`）是血条 / 分数 / 准确率这一组的衬底，组里有旧版件时不画（39i）。 */
    showLine?: boolean
  }
  let { health, missCount, hitCount = 0, reverts = 0, placement = null, showLine = true }: Props = $props()

  const R = HEALTH.radius
  const SPAN = HEALTH.width - 2 * R
  const display = createHealthDisplay(0)
  let healthBar = $state(0)
  let glowBar = $state(0)
  let mainAlpha = $state(0)
  let glowAlpha = $state(0)
  let glowWhite = $state(0)
  let glowRed = $state(0)
  let glowBase = $state(1)
  let damageRgb = $state('rgb(255 255 255)')
  let missing = $state(false)

  let seenMisses = 0
  let seenHits = 0
  let seenReverts = 0
  onMount(() => {
    // 初始值：官方 `PlayInitialIncreaseAnimation` 默认真（`HealthDisplay.cs:105-123`）：从 0 起每 150 ms 涨 0.05、每步闪一次，血量第一次变化时结束；时钟是墙钟（官方也没接游玩时钟，`:107` 的 TODO）。
    seenMisses = missCount
    seenHits = hitCount
    seenReverts = reverts
    let last = performance.now()
    startInitialAnimation(display, last, health)
    let frame = requestAnimationFrame(function tick(now: number) {
      const missed = missCount !== seenMisses
      if (reverts !== seenReverts) {
        seenReverts = reverts
        revertHealthDisplay(display, now)
      }
      const hits = hitCount - seenHits
      seenMisses = missCount
      seenHits = hitCount
      stepHealthDisplay(display, { health, nowMs: now, dtMs: Math.min(now - last, 100), missed, hits })
      last = now
      healthBar = display.healthBar
      glowBar = display.glowBar
      mainAlpha = display.mainAlpha
      glowAlpha = display.glowAlpha
      missing = display.missing
      glowWhite = display.glow.white
      glowRed = display.glow.red
      glowBase = display.glow.base
      const [r, g, b] = display.damageColour
      damageRgb = `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  })

  /** 一个显示值在盒内对应的横坐标（单位）：胶囊的圆头在两端，中心线从 R 到 W − R。 */
  const endX = (v: number): number => R + SPAN * Math.min(Math.max(v, 0), 1)
</script>

<div
  class="health"
  data-testid="hud-health"
  data-health={health.toFixed(3)}
  data-missing={missing}
  role="progressbar"
  aria-label={t(GameplayStrings.hudHealth)}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={Math.round(health * 100)}
  style={`${placementStyle(placement ?? PLACEMENTS.health)};width:calc(var(--hud-u) * ${HEALTH.width});height:calc(var(--hud-u) * ${HEALTH.boxHeight})`}
>
  <div class="track"></div>
  <!-- 损伤段：显示值到发光值（失误时变红，500 ms 后收回）。胶囊两端各一个半径：左端藏在主条下面，右端落在发光值的位置（与主条同一套「端点 ± 半径」）。 -->
  <div
    class="damage"
    data-testid="hud-health-damage"
    style:left={`calc(var(--hud-u) * ${endX(healthBar) - R})`}
    style:width={`calc(var(--hud-u) * ${Math.max(endX(glowBar) - endX(healthBar), 0) + 2 * R})`}
    style:background-color={damageRgb}
    style:opacity={glowAlpha}
  ></div>
  <div class="fill" data-testid="hud-health-fill" style:width={`calc(var(--hud-u) * ${endX(healthBar) + R})`} style:opacity={mainAlpha}></div>
  <!-- 光晕在发光条的末端（`ProgressRange.Y = max(发光值, 显示值)`）：平时与主条末端重合，失误时落在损伤段的远端。颜色 = 基色 / 红 / 白三个锚点的加权（`GlowWeights`），alpha 基色 0.5、红与白 1。 -->
  <div
    class="glow"
    data-testid="hud-health-glow"
    data-glow-white={glowWhite.toFixed(3)}
    data-glow-red={glowRed.toFixed(3)}
    style:left={`calc(var(--hud-u) * ${endX(Math.max(glowBar, healthBar)) - 40})`}
    style:opacity={glowAlpha * (0.5 * glowBase + glowWhite + glowRed)}
    style:--glow-white={`${(glowWhite * 100).toFixed(2)}%`}
    style:--glow-red={`${(glowRed + glowBase > 0 ? (glowRed / (glowRed + glowBase)) * 100 : 0).toFixed(2)}%`}
  ></div>
</div>
<!-- 血条线（`ArgonSkin.cs:178-184`、`:266-269`）：45 × 3，原点 CentreLeft、Y = 30，圆角 0.5 × 短边。 -->
{#if showLine}
  <div
    class="health-line"
    data-testid="hud-health-line"
    style={`${placementStyle(PLACEMENTS.healthLine)};width:calc(var(--hud-u) * ${HEALTH_LINE.width});height:calc(var(--hud-u) * ${HEALTH_LINE.height})`}
  ></div>
{/if}

<style>
  .health {
    position: absolute;
  }

  .track,
  .damage,
  .fill {
    position: absolute;
    top: 0;
    height: calc(var(--hud-u) * 20);
    border-radius: calc(var(--hud-u) * 10);
  }

  .track {
    left: 0;
    width: 100%;
    background: rgb(255 255 255 / 0.15);
  }

  .fill {
    left: 0;
    background: #fff;
    mix-blend-mode: plus-lighter;
  }

  /* 损伤段（官方发光条的 `BarColour`，`ArgonHealthDisplay.cs:211-212`）：平时白，失误时 (255,147,147)（100 ms OutQuint）→ (255,93,93)（800 ms OutQuint）；颜色与不透明度由 `healthDisplayModel.ts` 逐帧给。 */
  .damage {
    background-color: rgb(255 255 255);
  }

  /* 发光：官方发光条半径 40、占比 0.6、颜色 #7ED7FD α0.5、加法混合（`:50`、`:62-63`、`:~96-103`）；颜色本仓取 HUD 强调色（`--hud-health-glow`）。失误时发光变 (253, 0, 0)（`:214-215`）。 */
  .glow {
    position: absolute;
    top: calc(var(--hud-u) * -30);
    width: calc(var(--hud-u) * 80);
    height: calc(var(--hud-u) * 80);
    border-radius: 50%;
    --glow-white: 0%;
    --glow-red: 0%;
    /* 基色 → 红（失误）→ 白（命中闪）；alpha 另由 opacity 给（基色 0.5，闪与失误 1）。 */
    background: radial-gradient(circle, color-mix(in srgb, white var(--glow-white), color-mix(in srgb, rgb(253 0 0) var(--glow-red), var(--hud-health-glow))) 0%, transparent 70%);
    mix-blend-mode: plus-lighter;
    pointer-events: none;
  }

  .health-line {
    position: absolute;
    border-radius: calc(var(--hud-u) * 1.5);
    background: #fff;
  }
</style>
