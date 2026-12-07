<script lang="ts">
  // 100 号票：休息段覆盖层（官方 `BreakOverlay`，`pinned-b11b274d:osu.Game/Screens/Play/BreakOverlay.cs` 与 `Break/*.cs`）的渲染。
  // 数值全在 `breakOverlayModel.ts`（谱面时间的纯函数），这里只把读数写成样式。
  //
  // 层次（官方 `Player.cs:502-507`）：在 HUD 之后、跳过按钮之前，所以 z-index 夹在 `.hud`(5) 与跳过按钮(8) 之间；不在 HUD 里，HUD 隐藏时照样显示。
  // 时钟：宿主传 `timeMs`（谱面时间 = 帧稳定时钟），暂停时它不动，覆盖层的动画一起停。
  //
  // 版式（官方单位 = `--s1`：覆盖层在游玩屏的屏幕层里，游玩时工具栏隐藏，同 `SkipOverlay`）：
  //   · 中央 80×4 的圆角容器，只有阴影（半径 260、灰 0.2 α0.8、Roundness 12）；阴影在框架里是一圈 alpha 平方衰减的圆角矩形（`CompositeDrawable.DrawNode.cs:115-146`：
  //     BlendRange = Radius，AlphaExponent = 2），这里用椭圆径向渐变 (1 − ρ)² 近似。
  //   · 剩余时间条：外框相对宽度 0 → 0.3，里面的圆条宽度 = 比例（阻尼）× 外框宽，高 = min(8, 绘制宽)（`:137-138`）。
  //   · 倒计时：原点下中、Y = −15，Numeric 33（Venera Bold；字族用基础字族令牌，同 `DrawableRank`）；信息块：原点上中、Y = +15。
  //   · 箭头：两层各一对，水平偏移相对屏宽（`RelativePositionAxes = X`），图标大小 60 / 130，模糊 σ 10 / 20，各自套视差（−0.01 / −0.02）。
  // 与官方的差异（有意）：① 图标官方是 FontAwesome 字形（属 osu-resources，不可抄），这里是自画的内联 SVG 单线 chevron；
  // ② 模糊层官方是 Additive 混合，DOM 里视差容器有 transform，会让 `mix-blend-mode` 失去与背景的混合，所以画成普通混合的浅青色模糊（背景在游玩里是压暗过的，观感相近）；
  // ③ 官方的整体淡入淡出是容器 Alpha（子节点各自乘上它，不成组），这里同样逐元素乘 `--break-fade`，不在外层套 `opacity`。
  import { untrack } from 'svelte'
  import { t } from '../../i18n/index.ts'
  import { GameplayStrings } from '../../i18n/strings/gameplay.ts'
  import { formatAccuracy } from '../../scoring/formatUtils.ts'
  import type { ScoreRank } from '../../scoring/rank.ts'
  import { rankLetter } from '../resultsRank.ts'
  import { breakArrowsBlurredParallaxContent, breakArrowsGlowParallaxContent } from '../background/parallaxDriver.ts'
  import type { BreakPeriodLike } from '../localPlayingState.ts'
  import { breakShadowTextureUrl } from './shadowTexture.ts'
  import { breakCentreOpacity } from './stableSection.ts'
  import { breakPeriodsOf, displayPeriodAt, remainingFractionAt, stateAt, stepRemainingBar } from './breakOverlayModel.ts'

  interface Props {
    /** 本局谱面的休息段（`playedBeatmap.breaks`）。 */
    breaks: readonly BreakPeriodLike[]
    /** 谱面时间（帧稳定时钟）。 */
    timeMs: number
    /** 实时准确率（官方 `ScoreProcessor.Accuracy`，初值 1）。 */
    accuracy: number
    /** 实时评级（官方 `ScoreProcessor.Rank`，初值 X）。 */
    rank: ScoreRank
    /** 宿主要不要显示（失败演出里整个内容层要退场）。 */
    shown?: boolean
    /**
     * #198「对齐 stable」：中间三样（剩余秒数、剩余时间条、信息块）额外乘的透明度，section-pass / fail 显示期间宿主把它压到 0
     * （`stableSection.ts` 的 `stableSectionInfoAlpha`）。缺省 1：不写行内透明度，样子与之前逐字相同（`breakCentreOpacity`）。
     */
    centreAlpha?: number
  }
  let { breaks, timeMs, accuracy, rank, shown = true, centreAlpha = 1 }: Props = $props()

  /** 阴影位图（运行期生成一次，见 `shadowTexture.ts`）。 */
  const shadowImage = breakShadowTextureUrl()

  const periods = $derived(breakPeriodsOf(breaks))
  const period = $derived(displayPeriodAt(periods, timeMs))
  const view = $derived(stateAt(period, timeMs))
  const visible = $derived(shown && view.fadeAlpha > 0)
  /** #198 stable：中间三样的行内透明度（让位时才有）。 */
  const centre = $derived(breakCentreOpacity(view.fadeAlpha, centreAlpha))

  // 剩余时间条的阻尼：状态在本组件里，每帧按谱面时间的差推进（暂停时差为 0，不动）。官方 `Update` 每帧写一次（`BreakOverlay.cs:133-139`）。
  let barFraction = $state(0)
  let lastTimeMs: number | null = null
  $effect(() => {
    const now = timeMs
    const target = remainingFractionAt(period, now)
    untrack(() => {
      const elapsed = lastTimeMs === null ? 0 : now - lastTimeMs
      lastTimeMs = now
      barFraction = stepRemainingBar(barFraction, target, elapsed)
    })
  })

  /** 官方 `RemainingTimeCounter.OnCountChanged`：`ceil(count / 1000)`；模型已取整。 */
  const counterText = $derived(String(view.counterValue))
  const accuracyText = $derived(formatAccuracy(accuracy))
  /** 评级文本：全仓共用 `rankLetter`（X / XH 显示 SS，S / SH 显示 S；银色只换颜色，这里的字色是固定的 YellowLight，官方也不区分，`BreakInfoLine.cs:41`）。 */
  const gradeText = $derived(rankLetter(rank))
</script>

{#snippet chevron()}
  <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><path d="M30 8 L72 50 L30 92" /></svg>
{/snippet}

<div
  class="break-overlay"
  class:hidden={!visible}
  data-testid="break-overlay"
  data-visible={visible}
  data-fade-alpha={view.fadeAlpha.toFixed(4)}
  data-counter={view.counterValue}
  style:--break-fade={view.fadeAlpha}
  aria-hidden="true"
>
  <div class="shadow" data-testid="break-glow" style:background-image={shadowImage}></div>

  <div
    class="bar-adjust"
    data-testid="break-remaining"
    data-bar-adjust-width={view.barAdjustWidth.toFixed(4)}
    style:--break-adjust={view.barAdjustWidth}
    style:opacity={centre.remaining ?? undefined}
  >
    <div class="bar" style:--break-fraction={barFraction}></div>
  </div>

  <div class="counter" data-testid="break-counter" style:--break-slide={view.counterX} style:opacity={centre.counter ?? undefined}>{counterText}</div>

  <div
    class="info"
    data-testid="break-info"
    style:--break-slide={view.infoX}
    style:opacity={centre.info ?? undefined}
  >
    <div class="info-title">{t(GameplayStrings.breakCurrentProgress)}</div>
    <div class="info-line">
      <span class="info-name">{t(GameplayStrings.menuAccuracy)}</span>
      <span class="info-value" data-testid="break-accuracy">{accuracyText}</span>
    </div>
    <div class="info-line">
      <span class="info-name">{t(GameplayStrings.breakGrade)}</span>
      <span class="info-value" data-testid="break-grade">{gradeText}</span>
    </div>
  </div>

  {#if visible}
    <div class="arrows" data-testid="break-arrows" data-glow-offset={view.arrowOffsets.glow.toFixed(4)} data-blurred-offset={view.arrowOffsets.blurred.toFixed(4)}>
      <!-- 视差容器（`BreakArrows.cs:35-37`）：`use:` 挂在内容元素上，驱动写它的 transform；两层各一个驱动（−0.01、−0.02）。 -->
      <div class="parallax" use:breakArrowsGlowParallaxContent>
        <div class="icon glow left" style:--break-offset={-view.arrowOffsets.glow}>
          <span class="halo">{@render chevron()}</span>
          <span class="glyph">{@render chevron()}</span>
        </div>
        <div class="icon glow right" style:--break-offset={view.arrowOffsets.glow}>
          <span class="halo">{@render chevron()}</span>
          <span class="glyph">{@render chevron()}</span>
        </div>
      </div>
    </div>
  {/if}
</div>

<!-- 外侧的模糊箭头（官方 `BlurredIcon`：`EffectBlending = Additive`、`DrawOriginal = false`，`BlurredIcon.cs:13-14`）：加法混合要和下面的游玩画布叠，
     所以它必须是 `.break-overlay` 的兄弟、自己带 z-index（混合的背景是最近的层叠上下文）；它的祖先链上不能有层叠上下文（`.break-overlay` 因 `container-type` 与 `z-index` 就是一个，所以不能包着它）。
     混合元素本身可以带 transform 的子节点（视差容器）。 -->
<div
  class="break-additive"
  class:hidden={!visible}
  data-testid="break-arrows-additive"
  style:--break-fade={view.fadeAlpha}
  aria-hidden="true"
>
  {#if visible}
    <div class="parallax" use:breakArrowsBlurredParallaxContent>
      <div class="icon blurred left" style:--break-offset={-view.arrowOffsets.blurred}>
        <span class="halo">{@render chevron()}</span>
      </div>
      <div class="icon blurred right" style:--break-offset={view.arrowOffsets.blurred}>
        <span class="halo">{@render chevron()}</span>
      </div>
    </div>
  {/if}
</div>

<style>
  .break-overlay {
    /* 官方单位（同 `SkipOverlay`：屏幕层里、工具栏隐藏时单位等于外层 s1）。 */
    --break-u: var(--s1);
    --break-glow: #ddffff; /* 官方 `OsuColour.BlueLighter`（`OsuColour.cs:323`），值写在 osu.Game 的 C# 源码里，可抄 */
    --break-yellow: #ffcc22; /* `OsuColour.Yellow`（`:331`） */
    --break-yellow-light: #ffdd55; /* `OsuColour.YellowLight`（`:330`） */
    position: absolute;
    inset: 0;
    z-index: 6; /* 高于 .hud(5)，低于跳过按钮(8)：官方里 HUDOverlay 先于 BreakOverlay、SkipOverlay 在其后加入 */
    pointer-events: none;
    container-type: inline-size; /* 箭头与剩余时间条的偏移是相对屏宽的（`RelativePositionAxes = X`），用 cqw 表达 */
    overflow: hidden; /* 屏外的箭头与大半径阴影不撑出滚动区 */
    font-family: var(--font-family-base, sans-serif);
    color: #fff;
  }

  .break-overlay.hidden,
  .break-additive.hidden {
    visibility: hidden;
  }

  /* 加法混合的箭头层：与 `.break-overlay` 同层（z-index 6）、DOM 在它之后，所以画在它的发光箭头之上（官方 BreakArrows 里模糊层在后）。
     `plus-lighter`：结果 = 背景 + 源（按源的 alpha），对应官方 `BlendingParameters.Additive`。 */
  .break-additive {
    --break-u: var(--s1);
    --break-glow: #ddffff;
    position: absolute;
    inset: 0;
    z-index: 6;
    pointer-events: none;
    container-type: inline-size;
    overflow: hidden;
    mix-blend-mode: plus-lighter;
  }

  /* 中央发光横条的阴影：外接 600 × 524（80 + 2·260，4 + 2·260）；形状与 alpha 来自官方 EdgeEffect 着色器的逐点复现（`shadowAlphaAt`，`shadowTexture.ts` 生成位图，由 `style:background-image` 给）。 */
  .shadow {
    position: absolute;
    left: 50%;
    top: 50%;
    width: calc(600 * var(--break-u));
    height: calc(524 * var(--break-u));
    transform: translate(-50%, -50%);
    opacity: var(--break-fade, 0);
    background-size: 100% 100%;
    background-repeat: no-repeat;
  }

  /* 外框：相对屏宽 `--break-adjust`（0..0.3），居中；里面的圆条宽 = `--break-fraction` × 外框宽，高 = min(8, 绘制宽)。 */
  .bar-adjust {
    --break-bar-box: calc(var(--break-adjust, 0) * 100cqw);
    position: absolute;
    left: 50%;
    top: 50%;
    width: var(--break-bar-box);
    transform: translate(-50%, -50%);
    opacity: var(--break-fade, 0);
  }

  .bar {
    --break-bar-width: calc(var(--break-fraction, 0) * var(--break-bar-box));
    width: var(--break-bar-width);
    height: min(calc(8 * var(--break-u)), var(--break-bar-width));
    margin: 0 auto;
    border-radius: 9999px;
    background: #fff;
  }

  /* 倒计时：原点下中、Y = −15；Numeric 33（Venera Bold）。滑入的 X 在 `--break-slide`（官方单位）。 */
  .counter {
    position: absolute;
    left: 50%;
    bottom: calc(50% + 15 * var(--break-u));
    transform: translateX(calc(-50% + var(--break-slide, 0) * var(--break-u)));
    opacity: var(--break-fade, 0);
    font-family: var(--font-family-rank, var(--font-family-base, sans-serif));
    font-weight: var(--font-weight-bold, 700);
    font-size: calc(33 * var(--break-u));
    line-height: 1;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  /* 信息块：原点上中、Y = +15；标题 Bold 15（大写），与两行之间距 5；两行的标签右对齐在中线左 2、值左对齐在中线右 2（`BreakInfoLine.cs:15,34-45`）。 */
  .info {
    position: absolute;
    left: 50%;
    top: calc(50% + 15 * var(--break-u));
    transform: translateX(calc(-50% + var(--break-slide, 0) * var(--break-u)));
    opacity: var(--break-fade, 0);
    width: max-content;
  }

  .info-title {
    text-align: center;
    text-transform: uppercase;
    font-weight: var(--font-weight-bold, 700);
    font-size: calc(15 * var(--break-u));
    line-height: 1.2;
    margin-bottom: calc(5 * var(--break-u));
    white-space: nowrap;
  }

  .info-line {
    position: relative;
    height: calc(17 * var(--break-u) * 1.2);
    font-size: calc(17 * var(--break-u));
    line-height: 1.2;
    white-space: nowrap;
  }

  .info-name {
    position: absolute;
    right: calc(50% + 2 * var(--break-u));
    color: var(--break-yellow);
  }

  .info-value {
    position: absolute;
    left: calc(50% + 2 * var(--break-u));
    color: var(--break-yellow-light);
    font-weight: var(--font-weight-bold, 700);
  }

  /* 箭头 */
  .arrows,
  .parallax {
    position: absolute;
    inset: 0;
  }

  .icon {
    --break-size: calc(60 * var(--break-u));
    --break-blur: calc(10 * var(--break-u));
    position: absolute;
    top: 50%;
    width: var(--break-size);
    height: var(--break-size);
    margin-top: calc(var(--break-size) / -2);
    /* 左：原点 CentreRight（右缘在中线 + X）；右：原点 CentreLeft（左缘在中线 + X）。`--break-offset` 是带符号的相对屏宽偏移。 */
    transform: translateX(calc(var(--break-offset, 0) * 100cqw));
  }

  .icon.left {
    left: calc(50% - var(--break-size));
  }

  .icon.right {
    left: 50%;
  }

  .icon.blurred {
    --break-size: calc(130 * var(--break-u));
    --break-blur: calc(20 * var(--break-u));
  }

  .icon :global(svg) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    fill: none;
    stroke: currentColor;
    stroke-width: 20;
    stroke-linejoin: miter;
    stroke-linecap: butt;
  }

  /* 左边的箭头指向中间（chevron-right），右边的 chevron-left。 */
  .icon.right :global(svg) {
    transform: scaleX(-1);
  }

  .halo,
  .glyph {
    position: absolute;
    inset: 0;
  }

  /* 发光：图标本体白色，后面一份同形的 BlueLighter 模糊副本（`GlowingDrawable`，`DrawOriginal = true`）。 */
  .halo {
    color: var(--break-glow);
    filter: blur(var(--break-blur));
    opacity: var(--break-fade, 0);
  }

  .glyph {
    color: #fff;
    opacity: var(--break-fade, 0);
  }

  /* 模糊层：只画模糊副本（`DrawOriginal = false`），Alpha 0.7。 */
  .icon.blurred .halo {
    opacity: calc(0.7 * var(--break-fade, 0));
  }
</style>
