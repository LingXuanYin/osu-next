<script lang="ts">
  // 集合面板的背景（官方 `PanelSetBackground`，43q 段 3 / D238）。叠在面板内容之下、面板底色之上，自下而上：
  //   1. 底色横向渐变 `Background3 → Background4`（`PanelSetBackground.cs:94-99`，取本仓的 `--ov-background3/4` 令牌，不抄官方色值）；
  //   2. 这一集的背景条带（中心条带、`FillMode.Fill` 居中，`:163-170`），屏内 400 ms OutQuint 淡入（`:173`）；
  //   3. 三段黑色渐变（左 40% 宽黑 0.5、中 20% 宽 0.5 → 0.3、右 45% 宽 0.3 → 0.2，剪切 0.8，`:106-128`）。
  // 没有背景图的集合只有 1 与 3（官方没有兜底图，`WorkingBeatmapCache.cs:200-223`）。条带的缓存与引用计数在 `panelBackgroundStrips.ts`，挂载时取、卸载时还。
  import type { StripImage, StripRequest, StripStore } from './panelBackgroundStrips.ts'

  interface Props {
    store: StripStore
    /** 这个面板要的背景（`panelBackgroundRequest`）；`null` = 没有背景图。 */
    request: StripRequest | null
  }

  let { store, request }: Props = $props()

  let image = $state.raw<StripImage | null>(null)

  $effect(() => {
    const req = request
    image = null
    if (!req) return
    const handle = store.acquire(req, (ready) => {
      image = ready
    })
    return () => handle.release()
  })
</script>

<span class="panel-bg" aria-hidden="true" data-testid="set-background" data-bg-key={request?.key ?? ''} data-bg-state={image ? 'image' : request ? 'loading' : 'none'}>
  {#if image}
    <img class="panel-bg-img" data-testid="set-background-image" src={image.url} alt="" />
  {/if}
  <span class="panel-bg-shade"></span>
</span>

<style>
  .panel-bg {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    background: linear-gradient(to right, var(--ov-background3), var(--ov-background4));
  }

  .panel-bg-img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    animation: panel-bg-in 400ms var(--ease-out-quint) both;
  }

  @keyframes panel-bg-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  /* 剪切 0.8（≈ 38.66°）的三段黑：宽度合计 1.05 倍面板宽（官方注释「slightly more than 1.0 in total to account for shear」），各段边界按 1.05 折成百分比。
   * 斜切方向（120 / B-01）：官方 `Shear = (0.8, 0)` 经 `DrawInfo.cs:46-50` 以 `ShearFromLeft(ref Matrix, -shear)` 进矩阵（framework `MatrixExtensions.cs:86-91`），
   * 行向量约定下 x′ = x − 0.8·y：顶边不动、底边左移 0.8 × 高（「/」形），左缘整列都在遮罩之内。CSS `skewX(θ)` 是 x′ = x + tan θ·y，所以取负角；
   * 原先的正角让底边右移，面板左下角露出一块高 = 面板高、底宽 ≈ 0.8 × 高的亮三角。原点 = 左上（官方 FillFlowContainer 缺省 Origin = TopLeft）。 */
  .panel-bg-shade {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 105%;
    transform-origin: 0 0;
    transform: skewX(-38.66deg);
    background: linear-gradient(
      to right,
      rgb(0 0 0 / 0.5) 0%,
      rgb(0 0 0 / 0.5) 38.095%,
      rgb(0 0 0 / 0.3) 57.143%,
      rgb(0 0 0 / 0.3) 57.143%,
      rgb(0 0 0 / 0.2) 100%
    );
  }

  /* 120 / B-10：这里原先还有一层 120 ms 线性的白色悬停提亮（`.ss-set:hover` 换底色的遗留）。官方 `PanelSetBackground` 没有悬停层，
   * 悬停反馈只有 `Panel` 的 `hoverLayer`（`Panel.cs:338-348`：进 100 ms、出 1000 ms OutQuint），本仓在 `PanelLayers.svelte` 的 `.pl-hover`，画在背景之上。已删。 */
</style>
