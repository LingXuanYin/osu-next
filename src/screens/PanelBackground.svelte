<script lang="ts">
  // 集合面板的背景（官方 `PanelSetBackground`，43q 段 3 / D238）。叠在面板内容之下、面板底色之上，自下而上：
  //   1. 底色横向渐变 `--surface-3 → --surface-4`（石墨阶梯；官方是 `Background3 → Background4`，`PanelSetBackground.cs:94-99`，本站表面不抄其色值）；
  //   2. 这一集的背景条带（中心条带、`FillMode.Fill` 居中，`:163-170`），屏内 400 ms OutQuint 淡入（`:173`）；
  //   3. 一层淡的石墨压暗（取代官方的三段黑，见下方样式）。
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
  /* 斜切改版（所有者裁定的全站视觉语言）：底是石墨面，这一集的背景条带只占右侧、由右向左渐隐的遮罩，文字区干净；面板的斜切由外层 clip-path 给，这里不再画官方的剪切 0.8 三段黑。
   * 条带的取图、缓存、淡入与 `data-*` 钩子不变。 */
  .panel-bg {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    background: linear-gradient(to right, var(--surface-3), var(--surface-4));
  }

  .panel-bg-img {
    position: absolute;
    top: 0;
    right: 0;
    width: 62%;
    height: 100%;
    object-fit: cover;
    -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 55%);
    mask-image: linear-gradient(to right, transparent 0%, #000 55%);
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

  /* 压暗图的右端一点点，免得浅色封面把右侧的徽标与光标托亮。 */
  .panel-bg-shade {
    position: absolute;
    inset: 0;
    background: linear-gradient(to right, rgb(13 14 19 / 0.25), rgb(13 14 19 / 0.35));
  }

  /* 120 / B-10：这里原先还有一层 120 ms 线性的白色悬停提亮（`.ss-set:hover` 换底色的遗留）。官方 `PanelSetBackground` 没有悬停层，
   * 悬停反馈只有 `Panel` 的 `hoverLayer`（`Panel.cs:338-348`：进 100 ms、出 1000 ms OutQuint），本仓在 `PanelLayers.svelte` 的 `.pl-hover`，画在背景之上。已删。 */
</style>
