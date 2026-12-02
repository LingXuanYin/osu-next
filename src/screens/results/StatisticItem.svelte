<script lang="ts">
  // 303：统计面板里的一项，照官方 `StatisticItemContainer`（外框、圆角、内距）与 `StatisticItemHeader`（标题与下划线）。
  // 10a2：跟上官方 2026-08 的重画（`latest-20261126`，ppy/osu PR 38643，commit 49ebb6e）：宽度可选半宽（`StatisticItem.cs:35`、`:44-48` 的 `FullWidth`，
  // `StatisticItemContainer.cs:31` 的 `Width = item.FullWidth ? 1 : 0.5f`）、圆角 20（指数 2.5）、内层内距 2、内容内距 15（上 40）、
  // 顶 30 / 底 20 的渐变、半径 2 的空心边缘阴影、标题外边距（Horizontal 12、Top 8）。
  // 数值在 `statisticsPanel.ts`；颜色取本仓令牌（下划线、外框），不抄官方的 hex。
  import type { Snippet } from 'svelte'

  interface Props {
    /** 标题（读屏与可见文字）。 */
    title: string
    /** 项目的测试挂钩（外框的 `data-testid`）。 */
    testid: string
    /** 官方 `StatisticItem.FullWidth`（缺省 true）：false 时占面板宽的一半，两个半宽项并排一行。 */
    fullWidth?: boolean
    /** 项目内容（图或数值）。 */
    children: Snippet
  }

  let { title, testid, fullWidth = true, children }: Props = $props()

  // 官方 `CornerExponent = 2.5`（`StatisticItemContainer.cs:39`、`:112`）的 CSS 写法：`superellipse(k)` 的曲线指数是 2^k，指数 2.5 即 k = log2(2.5)。
  // 写成元素的行内样式而不是样式表里的声明：svelte-check 的 CSS 语言服务还不认识 `corner-shape`（报 Unknown property），不支持它的浏览器直接丢掉这条。
  const CORNER_SHAPE = `superellipse(${Math.log2(2.5).toFixed(4)})`
</script>

<section class="stat-item" class:stat-item-half={!fullWidth} data-testid={testid}>
  <div class="stat-card" style:corner-shape={CORNER_SHAPE}>
    <div class="stat-item-body">
      <div class="stat-item-content">{@render children()}</div>
    </div>
    <span class="stat-item-fade stat-item-fade-top" aria-hidden="true"></span>
    <span class="stat-item-fade stat-item-fade-bottom" aria-hidden="true"></span>
    <div class="stat-item-header">
      <h2 class="stat-item-title">{title}</h2>
      <span class="stat-item-underline" aria-hidden="true"></span>
    </div>
  </div>
  <span class="stat-item-edge" style:corner-shape={CORNER_SHAPE} aria-hidden="true"></span>
</section>

<style>
  /* 最外层：官方 `StatisticItemContainer` 自己的 `Padding = 5`（`StatisticItemContainer.cs:30`）与宽度（`:31`）：1 或 0.5，包含这 5 的内距，
   * 所以两个半宽项恰好并排一行，之间隔 10。项目之间没有流间距（官方 `StatisticsPanel` 的流不再设 `Spacing`，`StatisticsPanel.cs:147-151`）。 */
  .stat-item {
    position: relative;
    flex: 0 0 100%;
    box-sizing: border-box;
    min-width: 0;
    padding: calc(var(--u) * 5);
    text-align: left;
  }

  .stat-item-half {
    flex-basis: 50%;
  }

  /* #17 PR-2：比 3:2 窄的窗口（4:3 等）上，V2 的左列占去 640 单位，统计面板只剩约 420：两张半宽卡并排时直方图的轴标签挤在一起，改成上下排（偏离）。 */
  @media (max-aspect-ratio: 3/2) {
    .stat-item-half {
      flex-basis: 100%;
    }
  }

  /* 卡片：圆角 20、`CornerExponent = 2.5`（`StatisticItemContainer.cs:38-39`），纵向渐变 Gray .25 / .8 → Gray .18 / .95（`:44-46`）。
   * 圆角的近似：CSS 没有指数，`border-radius` 只能画圆弧。圆角 20 配指数 2.5 的角，沿对角线离方框顶点 20 × (1 − 2^(−1/2.5)) = 4.84；
   * 圆弧要在同一点上，半径取 4.84 / (1 − 2^(−1/2)) = 16.5，下面的缺省值就是它。支持 `corner-shape`（Chromium 139+）的浏览器由行内样式
   * 画成真正的超椭圆（见脚本里的 `CORNER_SHAPE`），半径照官方 20。 */
  .stat-card,
  .stat-item-edge {
    border-radius: calc(var(--u) * 16.5);
  }

  @supports (corner-shape: superellipse(1.3219)) {
    .stat-card,
    .stat-item-edge {
      border-radius: calc(var(--u) * 20);
    }
  }

  .stat-card {
    position: relative;
    overflow: hidden;
    background: linear-gradient(
      color-mix(in srgb, var(--gray-700) 80%, transparent),
      color-mix(in srgb, var(--gray-800) 95%, transparent)
    );
  }

  /* 内层：`Padding = 2`（`:54`）；内容再缩 15，上 40（`:61`）。标题不在这一层里，是卡片的直接子项（`:95-103`），所以内容顶离卡片顶 2 + 40 = 42。 */
  .stat-item-body {
    padding: calc(var(--u) * 2);
  }

  .stat-item-content {
    min-width: 0;
    padding: calc(var(--u) * 15);
    padding-top: calc(var(--u) * 40);
  }

  /* 顶 30 高：Gray .25 → 透明；底 20 高：Gray .18 透明 → 不透明（`:73-89`）。盖在内容上面、标题下面，不接收指针。 */
  .stat-item-fade {
    position: absolute;
    left: 0;
    right: 0;
    pointer-events: none;
  }

  .stat-item-fade-top {
    top: 0;
    height: calc(var(--u) * 30);
    background: linear-gradient(var(--gray-700), color-mix(in srgb, var(--gray-700) 0%, transparent));
  }

  .stat-item-fade-bottom {
    bottom: 0;
    height: calc(var(--u) * 20);
    background: linear-gradient(color-mix(in srgb, var(--gray-800) 0%, transparent), var(--gray-800));
  }

  /* 标题：粗体 16，外边距左右 12、上 8（`StatisticItemContainer.cs:95-103`），下 20（`StatisticItemHeader.cs:48`，不占位：标题是叠在内容上的绝对子项）。
   * 宽度取文字宽：下划线是 `RelativeSizeAxes = X` 放在 `AutoSizeAxes = Both` 的容器里（`StatisticItemHeader.cs:45`、`:59-64`），只和标题一样宽。 */
  .stat-item-header {
    position: absolute;
    top: calc(var(--u) * 8);
    left: calc(var(--u) * 12);
    max-width: calc(100% - var(--u) * 24);
    width: max-content;
  }

  .stat-item-title {
    margin: 0;
    font-size: calc(var(--u) * 16);
    font-weight: 700;
    line-height: 1.25;
  }

  /* 下划线：高 2、距文字 4、横向铺满标题宽。颜色是本仓的青绿令牌（官方 `#66FFCC`，见 `app.css` 的「统计图色」段）。 */
  .stat-item-underline {
    display: block;
    height: calc(var(--u) * 2);
    margin-top: calc(var(--u) * 4);
    background: var(--stat-underline);
  }

  /* 空心边缘阴影：官方在卡片之上再放一层同尺寸、同圆角的空容器，`EdgeEffect` 半径 2、`Hollow`、Gray .18（`:107-128`）。
   * CSS 的外阴影本来就不画进盒子里面（等同 Hollow），所以只要一层铺满卡片区的空元素；位置缩进外层的 5（官方的相对尺寸容器也在 `Padding` 之内）。 */
  .stat-item-edge {
    position: absolute;
    inset: calc(var(--u) * 5);
    pointer-events: none;
    box-shadow: 0 0 calc(var(--u) * 2) calc(var(--u) * 1) var(--gray-800);
  }
</style>
