<script lang="ts">
  // #17 PR-2：统计格的一格，照官方 V2 `ArgonScoreStatisticsGrid.StatisticsCell`（`osu.Game/Screens/RankingV2/Argon/ArgonScoreStatisticsGrid.cs:276-454`，`latest-20261126`）：
  //   - 斜切的小卡（`Shear = OsuGame.SHEAR`、圆角 7，`:346-353`），底色 Background5（`:427`）；高 = 字号 + (字号 − 12) + 2 × 5（`:341`），右留 5（`:343`）；
  //   - 标题在左上：大写、粗体、字号 − 12（`:372-376`）；数值在左下：字号（`:385-390`），满数字号 − 10（`:391-397`）；
  //   - 有强调色时（判定格用判定色，准确率 100% / 全连用 PERFECT 渐变，`:145-174`）：描 2 的边、底色向强调色混 5%、文字用强调色（`:418-424`）；
  //     没有时标题 Content2、数值用总分那条竖直渐变（`:427-430`）。
  //   - 逐格从左 30 滑入、300 ms OutQuint（`:434-445`），时刻由 `resultsEntry.ts` 给出（对齐 PR-1 的滚动时刻）。
  // 斜切只加在背景层（`.cell-bg`）上，文字与命中区不斜：`getBoundingClientRect` 不被斜切加宽，#80 的标题量宽照旧成立。
  // 偏离：满数照本仓 `/N`（官方 V2 是「/ N」，V1 `CounterStatistic.cs:64` 是 `/N`，测试与读屏沿用后者）；数值不加千分位（同 V1）。
  //
  // 以下是 46h 起的原注释（标题、数值的定宽格与滚动），结构沿用，外观改成上面的 V2 格子：
  //   - 标题小牌：`StatisticDisplay.cs:48-68`，高 12 的胶囊（全圆角），底色 `#222`（这里是令牌 `--stat-title-bg`），
  //     标题大写、12、SemiBold、居中；判定结果的标题颜色取该判定的颜色（`HitResultStatistic.cs:21-25`）。
  //     17q（Refs #17，方案 1.6）有意偏离官方：官方标题不截断，靠 Torus 够窄放得下（`StatisticDisplay.cs:60-65`），本仓不能用 Torus，
  //     `SPINNER BONUS` 在 80 宽的小牌里要 84、被裁。所以字距收紧到 −0.02em，仍放不下就把这一块标题的字号按比例缩小、最小 10；不截断、不换行。算法见 `statisticHeaderFit.ts`。
  //   - 数值：`CounterStatistic.cs:45-66` 与 `StatisticCounter.cs:21-22`：20、等宽（FixedWidthText）、字距 −2（像素）；
  //     有满数时后面跟满数，12、等宽、字距 −2，底对齐（`BottomCentre`）。
  //   - 数值只淡入（`StatisticDisplay.cs:80-81`、`:92`）：标题一直显示，数值未淡入时仍占位（`AlwaysPresent`）。
  //   - PERFECT 标记：`ComboStatistic.cs:47-68`，数值右边 10，11、SemiBold、竖直渐变（颜色走令牌）；它自己的不透明度，不跟数值走。
  //
  // 数值滚动（#17 PR-1，推翻 Q31）：`value` 是此刻显示的文本（滚动中是中间值），`finalValue` 是滚完之后的终值；滚动文字占终值的宽度（`FixedWidthText` 的 `reserve`），
  // 不引起重排；数值容器 `aria-label` 写终值（连同满数），里面滚动的文字 `aria-hidden`。不播时间线时 `value` 一直等于 `finalValue`。
  // 测试 testid 挂在数值元素上（不含标题、不含 PERFECT），它的 textContent 就是「数值 + 满数」。
  import FixedWidthText from '../../shell/FixedWidthText.svelte'
  import { fitHeaderFontUnits, refineHeaderFontUnits, HEADER_BASE_UNITS, HEADER_LETTER_SPACING_EM, HEADER_REFINE_MAX_STEPS } from './statisticHeaderFit.ts'

  interface Props {
    /** 标题（英文显示名，或本仓的基础判定短标签）。展示时大写。 */
    header: string
    /** 数值文本：此刻显示的（滚动中是中间值）。 */
    value: string
    /** 滚完之后的终值文本（读屏的 `aria-label` 与占宽用）；缺省 = `value`（不滚动的用法）。 */
    finalValue?: string
    /** 数值里不定宽的字符（如 `x` 后缀，见 `fixedWidth.ts` 的 `NEVER_FIXED_WIDTH_X_SUFFIX`）。缺省用 `FixedWidthText` 的默认排除表。 */
    exclude?: readonly string[]
    /** 满数的文本（如 `/4`，照 `CounterStatistic.cs:64` 的 `/{maxCount}`：斜杠与数字之间没有空格；由 `statisticGrid.ts` 的 `maxCountLabel` 给出）。缺省不显示。 */
    max?: string
    /** 数值的不透明度（由 `statOpacityAt` 给出）。 */
    opacity: number
    /** PERFECT 标记的不透明度；缺省 = 不显示该标记。 */
    perfectOpacity?: number
    /** 数值元素的 testid（测试读它的文本、计算样式）。 */
    valueTestId?: string
    /** 整项的 testid（判定行，`results-breakdown-row-<slug>`）。 */
    rowTestId?: string
    /** 判定计数（`data-count`）与满数（`data-max`），46e 的断言读这两个属性。 */
    dataCount?: number
    dataMax?: number
    /** 这一项在统计序列里的序号（0 准确率、1 最大连击、3 起判定明细，见 `resultsRolling.ts`）：写成 `data-stat-index`，端到端按它算该项此刻应显示什么。 */
    statIndex?: number
    /** #17 PR-2：格子的基准字号（单位数）：准确率 / 连击一行 36、基础判定 32、其余判定 28（官方 `BaseFontSize`，`:163`、`:173`、`:184`、`:308`）。 */
    size?: number
    /** #17 PR-2：强调色（CSS 颜色）：判定格是判定色；缺省 = 没有强调色。 */
    accent?: string
    /** #17 PR-2：描 PERFECT 渐变边（准确率 100%、全连）。优先于 `accent`。 */
    perfect?: boolean
    /** #17 PR-2：入场（不透明度、横向位移单位数，`resultsEntry.ts`）。缺省 = 静止。 */
    entryOpacity?: number
    entryOffset?: number
  }

  let {
    header,
    value,
    finalValue = value,
    exclude,
    max,
    opacity,
    perfectOpacity,
    valueTestId,
    rowTestId,
    dataCount,
    dataMax,
    statIndex,
    size = 36,
    accent,
    perfect = false,
    entryOpacity = 1,
    entryOffset = 0,
  }: Props = $props()

  // 17q：标题字号。量宽与 `FixedWidthText` 同一口径（取浏览器排出来的实际宽，不查字形表）：先把字号还原到样式表里的 12 再量，
  // 所以重复量不抖动，也不需要读 Svelte 状态（读了会让这个 effect 自己触发自己）。小牌的宽由格子决定（窗口缩放、字体晚到都会变），所以挂 ResizeObserver，字体加载完再量一次。
  // 两个读数都取 `getBoundingClientRect`：入场动画带缩放（`.enter`），两者同乘一个系数，比值不受影响。
  let pillEl: HTMLElement | null = null
  let textEl: HTMLElement | null = null
  $effect(() => {
    void header // 标题文字变了要重新量
    const pill = pillEl
    const text = textEl
    if (!pill || !text) return
    // 小牌里文字两侧各留 `HEADER_PADDING_UNITS` 个单位（`.stat-header` 的 `padding-inline`），不让字贴着圆头。读数与量宽同一口径（`getBoundingClientRect`，带缩放），
    // 内边距按布局宽的占比折算，所以入场动画的缩放不影响结果。
    const usableWidth = (el: HTMLElement): number => {
      const rect = el.getBoundingClientRect().width
      const style = getComputedStyle(el)
      const pad = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
      const layout = el.offsetWidth
      return layout > 0 && Number.isFinite(pad) ? (rect * (layout - pad)) / layout : rect
    }
    const fit = (): void => {
      text.style.fontSize = '' // 回到样式表里的 12，再量
      const units = fitHeaderFontUnits({
        measuredWidth: text.getBoundingClientRect().width,
        measuredUnits: HEADER_BASE_UNITS,
        availableWidth: usableWidth(pill),
      })
      if (units >= HEADER_BASE_UNITS) return
      let current = units
      text.style.fontSize = `calc(var(--u) * ${current})`
      // 装上之后用实测复核：宽度对字号不严格成正比（字形前进宽的取整随字号变，Linux 无亚像素排版时尤其明显），只信 12 号读数的线性折算会在个别窗口尺寸下差零点几个像素，
      // 而小牌尺寸不变、ResizeObserver 不会再触发，就一直停在放不下的字号上。
      for (let step = 0; step < HEADER_REFINE_MAX_STEPS; step++) {
        const next = refineHeaderFontUnits({ units: current, measuredWidth: text.getBoundingClientRect().width, availableWidth: usableWidth(pill) })
        if (next >= current) break
        current = next
        text.style.fontSize = `calc(var(--u) * ${current})`
      }
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(pill)
    // 字体加载完成时再量一次（`document.fonts` 在没有该接口的环境里省掉）。
    document.fonts?.addEventListener('loadingdone', fit)
    return () => {
      observer.disconnect()
      document.fonts?.removeEventListener('loadingdone', fit)
    }
  })
</script>

<div
  class="stat"
  class:is-accent={accent !== undefined && !perfect}
  class:is-perfect={perfect}
  data-testid={rowTestId}
  data-perfect={perfect ? 'true' : undefined}
  style:--cell-size={size}
  style:--cell-accent={accent}
  style:opacity={entryOpacity}
  style:transform={entryOffset === 0 ? undefined : `translateX(calc(var(--u) * ${entryOffset}))`}
>
  <div class="cell-bg" aria-hidden="true"></div>
  <div class="stat-header" bind:this={pillEl}><span class="stat-header-text" style:letter-spacing="{HEADER_LETTER_SPACING_EM}em" bind:this={textEl}>{header.toUpperCase()}</span></div>
  <div class="stat-line">
    <span class="stat-value" data-testid={valueTestId} data-count={dataCount} data-max={dataMax} data-stat-index={statIndex} role="img" aria-label={`${finalValue}${max ?? ''}`} style:opacity={opacity}><span class="stat-ink" aria-hidden="true"><FixedWidthText text={value} reserve={finalValue} {exclude} />{#if max !== undefined}<span class="stat-max"><FixedWidthText text={max} /></span>{/if}</span></span>
    {#if perfectOpacity !== undefined}
      <span class="stat-perfect" data-testid={valueTestId ? `${valueTestId}-perfect` : undefined} style:opacity={perfectOpacity}>PERFECT</span>
    {/if}
  </div>
</div>

<style>
  /* 尺寸单位：结算页在屏幕层，一个官方单位是全局 `--u`，长度一律 `calc(var(--u) * 单位数)`。`--cell-size` 是格子的基准字号（单位数）。 */
  .stat {
    position: relative;
    z-index: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
    flex: 1 1 0;
    /* 高 = 字号 + (字号 − 12) + 2 × 5（`:341`）；右留 5（`:343`，相邻格的缝）。 */
    height: calc(var(--u) * (var(--cell-size) * 2 - 2));
    margin-right: calc(var(--u) * 5);
    padding: calc(var(--u) * 5) calc(var(--u) * 7) calc(var(--u) * 5) calc(var(--u) * 12);
    text-align: left;
    color: var(--ov-content1);
    /* 逐格入场时逐帧改不透明度与位移：自成一层，只走合成。 */
    will-change: opacity, transform;
  }

  /* 斜切的底（`:346-358`）：只斜背景层，从底边起斜（顶边向右 0.2 × 高），圆角 7，Background5，阴影同官方 `CreateShadowEdgeEffect`（半径 4、黑 0.2）。 */
  .cell-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    border-radius: calc(var(--u) * 7);
    background: var(--ov-background5);
    box-shadow: 0 0 calc(var(--u) * 4) rgb(0 0 0 / 0.2);
    transform: skewX(-11.3099deg);
    transform-origin: 0 100%;
  }

  /* 有强调色：描 2 的边，底色向强调色混 5%（`:420-422`）。 */
  .stat.is-accent .cell-bg {
    background: color-mix(in srgb, var(--cell-accent) 5%, var(--ov-background5));
    border: calc(var(--u) * 2) solid var(--cell-accent);
  }

  /* PERFECT：渐变边（官方 `PERFECT_GRADIENT`，`ArgonTotalScorePanel.cs:41-47`；色值走本仓令牌 `--perfect-gradient-*`）。边框不能直接用渐变，画成渐变底 + 内层底色。 */
  .stat.is-perfect .cell-bg {
    background:
      linear-gradient(color-mix(in srgb, var(--perfect-gradient-top) 6%, var(--ov-background5)), color-mix(in srgb, var(--perfect-gradient-top) 6%, var(--ov-background5))) padding-box,
      linear-gradient(135deg, var(--perfect-gradient-top), var(--perfect-gradient-bottom)) border-box;
    border: calc(var(--u) * 2) solid transparent;
  }

  /* 标题（`:372-376`）：大写、粗体、字号 − 12；左右留 3，量宽脚本把这部分算作不可用（#80 的标题适配，`statisticHeaderFit.ts`）。 */
  .stat-header {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    padding-inline: calc(var(--u) * 3);
    white-space: nowrap;
    min-width: 0;
  }

  .stat-header-text {
    flex: none;
    font-size: calc(var(--u) * (var(--cell-size) - 12));
    font-weight: var(--font-weight-bold);
    line-height: 1.05;
    color: var(--ov-content2);
  }

  .stat.is-accent .stat-header-text {
    color: var(--cell-accent);
  }

  .stat.is-perfect .stat-header-text {
    color: var(--perfect-gradient-top);
  }

  /* 数值行：数值与满数底对齐（`:385-397`，间距 3），PERFECT 字样跟在后面。 */
  .stat-line {
    display: flex;
    align-items: baseline;
    gap: calc(var(--u) * 10);
    margin-top: calc(var(--u) * -2);
    padding-left: calc(var(--u) * 3);
    white-space: nowrap;
  }

  .stat-value {
    font-family: var(--font-family-numeric);
    font-size: calc(var(--u) * var(--cell-size));
    font-weight: var(--font-weight-numeric);
    line-height: 1;
    letter-spacing: 0;
  }

  /* 数值的颜色：没有强调色时用总分那条竖直渐变（`TEXT_GRADIENT`，`:430`）。渐变字照官方（impeccable `gradient-text` 的保留理由见 PR 正文）。 */
  /* 定宽格里的字形是绝对定位的子元素（`FixedWidthText.svelte`），父级的 `background-clip: text` 够不到它们，所以渐变在字形与普通文本上各铺一次（竖直渐变，各自铺满一行高，看起来是同一条）。 */
  .stat-ink,
  .stat-ink :global(.fw-glyph) {
    background-image: linear-gradient(to bottom, var(--results-score-top), var(--results-score-bottom));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }

  .stat.is-accent .stat-ink,
  .stat.is-accent .stat-ink :global(.fw-glyph) {
    background-image: none;
    color: var(--cell-accent);
  }

  .stat.is-perfect .stat-ink,
  .stat.is-perfect .stat-ink :global(.fw-glyph) {
    background-image: linear-gradient(to bottom, var(--perfect-gradient-top), var(--perfect-gradient-bottom));
  }

  /* 满数：字号 − 10（`:395`），前面留 3。 */
  .stat-max {
    margin-left: calc(var(--u) * 3);
    font-size: calc((var(--cell-size) - 10) / var(--cell-size) * 1em);
    opacity: 0.8;
  }

  .stat-value :global(.fw-cell) {
    margin-inline: calc(0.04ch + var(--u) * -1);
  }

  /* PERFECT（V1 `ComboStatistic.cs:59-68` 的字样，留着）：竖直渐变。 */
  .stat-perfect {
    font-size: calc(var(--u) * 13);
    font-weight: var(--font-weight-bold);
    line-height: 1;
    letter-spacing: 0.06em;
    background: linear-gradient(to bottom, var(--perfect-gradient-top), var(--perfect-gradient-bottom));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
</style>
