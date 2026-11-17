<script lang="ts">
  // 16e：过渡屏右栏（官方 `PlayerLoader` 的 `sideContent`，`PlayerLoader.cs:239-278`）：右上角、宽 320、可纵向滚动的三个设置组（视觉、音频、输入），
  // 组与条目在 `LoaderSettingsGroups.svelte`（回放设置面板共用）。
  //
  // 位置：整栏的横移与淡入由过渡屏每帧写进根元素的 `--loader-side-offset`、`--loader-side-alpha`（`loaderTimeline.ts` 的 `sideOffset`、`sideAlpha`，
  // 首次进场延迟 750 ms，重开延迟 0；140 起画面由过渡屏建在本栏根上的合成器动画给出，同一条曲线，见 `loaderSideTracks.ts`），底部让出页脚高度（`:246-248`，`--loader-side-bottom`），顶部让出工具栏（与左边的提示卡同一个让法）。
  // 窄视口（≤ 720 宽，49z）：进过渡屏的纵向流，排在内容之后、页脚之前，见样式里的 `@media`；宽视口仍是官方的右上角绝对定位（`:244`，宽 320、纵向滚动）。
  import LoaderSettingsGroups from './LoaderSettingsGroups.svelte'
</script>

<div class="loader-side" data-testid="loader-side">
  <div class="loader-side-scroll" data-testid="loader-side-scroll">
    <div class="loader-settings" data-testid="loader-settings">
      <LoaderSettingsGroups />
    </div>
  </div>
</div>

<style>
  /* 右栏：锚点右上、宽 = 组宽 270 + 内边距 25 × 2（`PlayerLoader.cs:244`），底部让出页脚（`:246-248`）。整栏的横移与淡入读过渡屏写的变量。
     尺寸单位（46c）：右栏与左列同在过渡屏里（官方 `sideContent` 与 `disclaimers` 是同一层的兄弟，`PlayerLoader.cs:227-248`），长度一律乘过渡屏的单位 `--loader-u`
     （从选歌页进来是 u，重开回来是 s1，窄视口 1 px，见 `PlayerLoader.svelte` 样式头注释）；顶部让出的工具栏高取 `--loader-toolbar`（重开回来工具栏隐藏时为 0）。 */
  .loader-side {
    /* 49z：开关与滑条的 nub、轨道（官方 `Nub.cs` 50 × 15 边 3、`RoundedSliderBar.cs:64-65` 轨道 5）读设置页共用的 `--settings-nub-*` 令牌，`app.css` 里是 px；
       右栏在屏幕层的缩放链里，在栏根上按本屏单位重新声明（同设置抽屉根上的做法，49y；回放面板在 `WatchControls.svelte` 里接到 `--hud-u`）。 */
    --settings-nub-height: calc(var(--loader-u, 1px) * 15);
    --settings-nub-width: calc(var(--loader-u, 1px) * 50);
    --settings-nub-border: calc(var(--loader-u, 1px) * 3);
    --settings-track-height: calc(var(--loader-u, 1px) * 5);
    position: absolute;
    top: var(--loader-toolbar, var(--toolbar-height));
    right: 0;
    bottom: var(--loader-side-bottom, 0px);
    display: flex;
    width: calc(var(--loader-u, 1px) * 320);
    transform: translateX(calc(var(--loader-side-offset, 1) * 100%));
    opacity: var(--loader-side-alpha, 0);
    pointer-events: none;
  }

  /* 滚动容器自己接指针（滚轮、滚动条），组与条目在里面；空白处只管滚动，不算悬停在窗格上（过渡屏只数组与滚动条）。 */
  .loader-side-scroll {
    flex: 1;
    min-width: 0;
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: thin;
    pointer-events: auto;
  }

  /* 组间距 20、内边距 25（`PlayerLoader.cs:265-270`）。 */
  .loader-settings {
    display: flex;
    flex-direction: column;
    gap: calc(var(--loader-u, 1px) * 20);
    padding: calc(var(--loader-u, 1px) * 25);
    box-sizing: border-box;
  }

  /* 窄视口（≤ 720 宽，与 `PlayerLoader.svelte` 的 `@media` 同一个断点）：过渡屏是 16b2 的纵向版式（提示卡 → 内容 → 页脚），固定 320 宽的右栏贴右绝对定位，
     在 360 宽上盖住居中的 logo 与标题（49z，360 × 640 读数：右栏 x 40–360，logo x 145–214）。官方的绝对定位在这个宽度上没有对应（官方是桌面窗口），所以右栏在这里进纵向流：
     排在内容之后、页脚之前，宽度仍是 16e 定的 320（视口不足 320 时取满）并贴右，高度封顶在内容区的 40%，更长的部分在栏内纵向滚动（滚动容器照旧是 `.loader-side-scroll`；16e 的窄视口用例钉着「宽 320、贴右、纵向滚动」）。
     组宽 270 在栏内居中；底部仍让出页脚高度（回放入口的过渡屏页脚预留是 0，右栏照官方 `:246-248` 仍让，所以补上差额）。进场的横移与淡入读同样的变量，不变。 */
  @media (max-width: 720px) {
    .loader-side {
      position: relative;
      inset: auto;
      order: 3;
      flex: 0 1 auto;
      align-self: flex-end;
      width: min(320px, 100%);
      max-height: 40%;
      min-height: 120px; /* 88 / 144：内容区不再被压缩，右栏吃剩下的高度；矮视口里剩下的不够 120 时由滚动层整层滚动 */
      margin-bottom: max(0px, calc(var(--loader-side-bottom, 0px) - var(--loader-footer-reserve, 0px)));
    }

    .loader-settings {
      align-items: center;
      gap: 10px;
      padding: 12px 0;
    }
  }
</style>
