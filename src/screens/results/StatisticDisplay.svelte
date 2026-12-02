<script lang="ts">
  // 46h：成绩面板下部统计网格的一项，照官方 `StatisticDisplay.cs`（标题小牌在上、数值在下）。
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
    /** 标题颜色（CSS 值）。缺省为 `--text-primary`。 */
    headerColour?: string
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
  }

  let { header, headerColour, value, finalValue = value, exclude, max, opacity, perfectOpacity, valueTestId, rowTestId, dataCount, dataMax, statIndex }: Props = $props()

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

<div class="stat" data-testid={rowTestId}>
  <div class="stat-header" style:color={headerColour} bind:this={pillEl}><span class="stat-header-text" style:letter-spacing="{HEADER_LETTER_SPACING_EM}em" bind:this={textEl}>{header.toUpperCase()}</span></div>
  <div class="stat-line">
    <span class="stat-value" data-testid={valueTestId} data-count={dataCount} data-max={dataMax} data-stat-index={statIndex} role="img" aria-label={`${finalValue}${max ?? ''}`} style:opacity={opacity}><span aria-hidden="true"><FixedWidthText text={value} reserve={finalValue} {exclude} />{#if max !== undefined}<span class="stat-max"><FixedWidthText text={max} /></span>{/if}</span></span>
    {#if perfectOpacity !== undefined}
      <span class="stat-perfect" data-testid={valueTestId ? `${valueTestId}-perfect` : undefined} style:opacity={perfectOpacity}>PERFECT</span>
    {/if}
  </div>
</div>

<style>
  /* 尺寸单位（46c）：结算页在屏幕层，一个官方单位是全局 `--u`（见 `Results.svelte` 样式头注释），下面的长度一律 `calc(var(--u) * 单位数)`。 */
  .stat {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 0;
    flex: 1 1 0;
  }

  /* 标题小牌（官方 `StatisticDisplay.cs:48-68`）：高 12、全圆角、底色走令牌。
   * 17q：不再 `overflow: hidden`（官方不截断）；文字放在小牌里居中，放不下时由脚本缩字号（`statisticHeaderFit.ts`），到了下限仍超出就两边对称溢出，不换行。 */
  .stat-header {
    box-sizing: border-box;
    align-self: stretch;
    display: flex;
    align-items: center;
    justify-content: center;
    height: calc(var(--u) * 12);
    padding-inline: calc(var(--u) * 3); /* 17q：文字不贴圆头；缩字号时这部分宽度不算可用，见脚本里的 `usableWidth` */
    border-radius: 999px;
    background: var(--stat-title-bg);
    color: var(--text-primary);
    white-space: nowrap;
  }

  /* 标题文字：官方 12、SemiBold（`:62`）。字号 12 × `--u`，放不下时脚本在元素上覆盖成更小的 calc；字距 −0.02em 写在模板里（`HEADER_LETTER_SPACING_EM`，17q 偏离，见头注释）。 */
  .stat-header-text {
    flex: none;
    font-size: calc(var(--u) * 12);
    font-weight: var(--font-weight-semibold);
    line-height: calc(var(--u) * 12);
  }

  /* 数值行：数值在小牌下方居中（官方 `StatisticDisplay.cs:69-84` 的 `TopCentre`）；PERFECT 与数值同行，两者垂直居中对齐
   * （官方 `ComboStatistic.cs:54-61` 里计数与 PERFECT 都是 `CentreLeft`），不是底对齐。 */
  .stat-line {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: calc(var(--u) * 2);
    white-space: nowrap;
  }

  /* 数值（官方 `StatisticCounter.cs:21-22`）：20、字距 −2（Spacing 是单位值，不随字号换算）、等宽。 */
  .stat-value {
    font-size: calc(var(--u) * 20);
    line-height: 1;
    letter-spacing: 0; /* 121（C-02）：字距 −2 只落在数字格上，见下面 `.fw-cell` */
    color: var(--text-primary);
  }

  /* 满数（官方 `CounterStatistic.cs:56-66`）：12、等宽、字距 −2（同一个像素值，`CounterStatistic.cs:63`），底对齐（`flex-end` 与数值的底线齐）。 */
  .stat-max {
    font-size: calc(var(--u) * 12);
    letter-spacing: 0; /* 121（C-02）：字距 −2 只落在数字格上，见下面 `.fw-cell` */
    color: var(--text-secondary);
  }

  /* 121（C-02）：数字格 = 1.08ch 再扣官方字距 −2（两侧各 0.04ch − 1 单位的外边距；数值与满数同一个单位值，`StatisticCounter.cs:22`、`CounterStatistic.cs:63`），
   * 小数点、`%`、`/` 等不在格里的字符不扣字距、保持自然宽。理由同 `Results.svelte` 的 `.total-score`。照旧写法「62.50%」里小数点两侧只剩约 0.015em、`0%` 重叠，读起来像 6250%。
   * 同时去掉了原先的 `font-variant-numeric: tabular-nums`：定宽格已经让每个数字等宽（官方 `fixedWidth` 也没有这一层），叠上表格数字只是换了一套字形。 */
  .stat-value :global(.fw-cell) {
    margin-inline: calc(0.04ch + var(--u) * -1);
  }

  /* PERFECT（官方 `ComboStatistic.cs:59-68`）：数值右边 10，11、SemiBold，竖直渐变（颜色走令牌）。
   * impeccable `gradient-text` 提示在此保留：观感 parity 优先，官方就是渐变字（`ComboStatistic.cs:65` 的 `ColourInfo.GradientVertical`），票面明写「竖直渐变」。 */
  .stat-perfect {
    margin-left: calc(var(--u) * 10);
    font-size: calc(var(--u) * 11);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
    letter-spacing: 0;
    background: linear-gradient(to bottom, var(--perfect-gradient-top), var(--perfect-gradient-bottom));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
</style>
