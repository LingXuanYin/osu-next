<script lang="ts">
  // 16e：过渡屏右栏（官方 `PlayerLoader` 的 `sideContent`，`PlayerLoader.cs:239-278`）：右上角、宽 320、可纵向滚动的三个设置组（视觉、音频、输入），
  // 组与条目在 `LoaderSettingsGroups.svelte`（回放设置面板共用）。
  //
  // 位置：整栏的横移与淡入由过渡屏每帧写进根元素的 `--loader-side-offset`、`--loader-side-alpha`（`loaderTimeline.ts` 的 `sideOffset`、`sideAlpha`，
  // 首次进场延迟 750 ms，重开延迟 0），底部让出页脚高度（`:246-248`，`--loader-side-bottom`），顶部让出工具栏（与左边的提示卡同一个让法）。
  // 窄视口没有分支：固定宽 320、纵向滚动（`:244`）。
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
</style>
