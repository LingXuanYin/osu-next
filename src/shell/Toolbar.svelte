<script lang="ts">
  // 38 号票：全局工具栏——draft `12-shell-navigation.md` §2.1/§2.3：跨屏共享、位置固定不变，
  // 不是某个屏幕内部的局部组件（挂载在比"当前屏幕"更外层的节点上，见 §2.1 的推论）。
  // 至少含四项：首页入口 / 设置入口 / 通知入口（角标）/ 点唱机浮层入口（Q26 核心裁定）。
  //
  // **核实方证伪 #1 修复**：`design/` 下没有工具栏/通知托盘/点唱机浮层的稿子
  // （`component-toast.html` 是另一条通道的 OSD，draft §2.5 明确区分）——**无稿，照官方结构**：
  // 布局形状照 `osu.Game/Overlays/Toolbar/Toolbar.cs`（左首页/中点唱机、右设置/通知的横条），
  // 具体像素与配色不抄，令牌全部取自 `design/_tokens.css`（`--toolbar-height` 等），
  // 观感 parity 是"照结构不照像素"（CLAUDE.md）。
  //
  // **本组件不知道自己被挂在哪条路由上**——`App.svelte` 拥有路由，本票不拥有该文件。
  // `hidden` 由调用方传（draft §2.1：游玩画面隐藏工具栏），`onHome`/`onSettings` 由调用方接到
  // 具体的屏幕切换逻辑，具体接线代码见最终报告。
  //
  // **全局模式切换入口（官方 `ToolbarRulesetSelector`）不在这里**——本票的裁定（写进 PR 描述）：
  // 不上工具栏。理由：这个仓库里"当前模式"从来不是一份独立状态，而是`selected.diff.mode`——
  // 被选中的那个谱面难度的属性（见 `SongSelect.svelte`）；官方能做全局切换器是因为它有一个独立于
  // "选中谱面"之外的 `Ruleset` 全局状态（`Bindable<RulesetInfo>`），本项目从未构建这一层。
  // 在工具栏加一个模式切换器意味着新发明一份"当前模式"状态、并让选歌页反过来服从它过滤谱面列表——
  // 这是跨区域的架构变更（影响 06 号区域"当前模式归属"的既有假设，见 draft §5 第 3 条缺口），
  // 不是本票（壳层/工具栏/点唱机/通知）范围内能单方面拍板的实现细节。选歌页目前已经支持"按模式
  // 分组"浏览，选中其它模式的谱面本身就等效于切换模式，这条路径继续有效。

  import { onMount } from 'svelte'
  import { subscribe as subscribeNotifications, pendingCount, toggleTrayVisible, isTrayVisible, subscribeTrayVisible } from './notifications.ts'
  import { jukebox } from './jukebox.ts'
  import { attachBeatSync, type BeatSyncHandle } from './beatSync.ts'
  import JukeboxPopover from './JukeboxPopover.svelte'

  interface Props {
    /** draft §2.1：进入实况游玩画面时隐藏（playfield 对边缘空间敏感，见 CLAUDE.md 12% letterbox
     *  不变量）。默认 `false`——非游玩屏幕的默认状态是工具栏可见。 */
    hidden?: boolean
    onHome: () => void
    onSettings: () => void
  }
  let { hidden = false, onHome, onSettings }: Props = $props()

  let pending = $state(pendingCount())
  let trayVisible = $state(isTrayVisible())
  let jukeboxOpen = $state(false)
  let jukeboxButtonEl: HTMLButtonElement | null = $state(null)
  let beatHandle: BeatSyncHandle | null = null

  onMount(() => {
    const unsub = subscribeNotifications(() => {
      pending = pendingCount()
    })
    const unsubTray = subscribeTrayVisible((v) => {
      trayVisible = v
    })
    // 测试专用钩子——与既有的 `window.__owGameplayRuleset`/`__owCurrentTrackTimeMs`/
    // `__owPushTestNotification` 同一惯例：无条件暴露，不加 env 判断。第三修复轮 gap4 的回归
    // 用例需要观测"点唱机这次播放到底从曲目的第几毫秒开始"——DOM 上没有任何东西渲染这个数字
    // （`JukeboxPopover.svelte` 只展示标题），只能靠钩子读 `jukebox.currentStartMs()`。
    ;(window as unknown as { __owJukeboxStartMs?: () => number | null }).__owJukeboxStartMs = () => jukebox.currentStartMs()
    return () => {
      unsub()
      unsubTray()
      delete (window as unknown as { __owJukeboxStartMs?: () => number | null }).__owJukeboxStartMs
    }
  })

  // 点唱机按钮本身随当前播放曲目的节拍轻微脉动——没有曲目在播时退回静息心跳，两种情形都不是
  // 彻底静止（CLAUDE.md「界面不允许彻底静止」）。只在这一个按钮上做，不是整条工具栏，克制视觉噪音。
  $effect(() => {
    const el = jukeboxButtonEl
    if (!el) return
    const handle = attachBeatSync(el, () => jukebox.beatSyncSource())
    beatHandle = handle
    return () => {
      handle.detach()
      if (beatHandle === handle) beatHandle = null
    }
  })

  function toggleJukebox(): void {
    jukeboxOpen = !jukeboxOpen
  }

  function closeJukebox(): void {
    jukeboxOpen = false
  }
</script>

{#if !hidden}
  <div class="toolbar" data-testid="toolbar">
    <div class="toolbar-inner">
      <button type="button" class="toolbar-btn" onclick={onHome} data-testid="toolbar-home">主菜单</button>

      <div class="jukebox-anchor">
        <button
          type="button"
          class="toolbar-btn jukebox-btn"
          bind:this={jukeboxButtonEl}
          onclick={toggleJukebox}
          aria-expanded={jukeboxOpen}
          aria-haspopup="true"
          data-testid="toolbar-jukebox-toggle"
        >
          点唱机
        </button>
        {#if jukeboxOpen}
          <JukeboxPopover onClose={closeJukebox} />
        {/if}
      </div>

      <div class="toolbar-spacer"></div>

      <button type="button" class="toolbar-btn" onclick={onSettings} data-testid="toolbar-settings">设置</button>

      <button
        type="button"
        class="toolbar-btn notification-indicator"
        aria-expanded={trayVisible}
        aria-label="通知"
        onclick={toggleTrayVisible}
        data-testid="toolbar-notifications"
      >
        通知
        {#if pending > 0}
          <span class="badge" data-testid="toolbar-notification-badge">{pending}</span>
        {/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .toolbar {
    position: fixed;
    inset: 0 0 auto 0;
    height: var(--toolbar-height);
    z-index: 50;
    background: var(--surface-2);
    /* 立体感（delivery-standard-motion-and-depth.md）：单层实色不对齐官方——加一条底部描边 +
     * 向下扩散的阴影，让工具栏读作"浮在内容之上的一层"而不是内容本身的一部分。 */
    box-shadow:
      var(--shadow-inset-highlight),
      0 2px 8px hsl(0 0% 0% / 0.35);
    border-bottom: 1px solid var(--border-default);
  }

  .toolbar-inner {
    height: 100%;
    max-width: 90rem;
    margin: 0 auto;
    padding: 0 var(--space-md);
    display: flex;
    align-items: center;
    gap: var(--space-xs);
  }

  .toolbar-spacer {
    flex: 1 1 auto;
  }

  .toolbar-btn {
    appearance: none;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-family-base);
    font-size: 0.875rem;
    padding: var(--space-2xs) var(--space-sm);
    cursor: pointer;
    transition:
      background var(--duration-fast) var(--ease-out-quint),
      transform var(--duration-fast) var(--ease-out-quint);
  }

  button.toolbar-btn:hover {
    background: var(--surface-4);
  }

  button.toolbar-btn:active {
    transform: scale(0.96);
  }

  .jukebox-btn[aria-expanded='true'] {
    background: var(--surface-4);
    box-shadow: 0 0 0 1px var(--accent);
  }

  /* beatSync 挂载点：`beat-live`/`idle`/`kiai` 由 `attachBeatSync` 用 `classList.toggle` 命令式写入
   * （见 `src/shell/beatSync.ts`），不经过 Svelte 的 `class:` 指令，模板里永远不会字面出现这几个
   * 类名——`:global()` 告诉编译器这部分选择器故意是动态的，不是死选择器（否则会被
   * `svelte-check` 判成 "Unused CSS selector" 报警）。
   *
   * **核实方证伪 #3 修复**：早期版本用 `animation: ... var(--beat-length) infinite`——这是一条
   * 独立的墙钟动画，只要 class 一切换就从 0% 重新播放，与 `attachBeatSync` 每帧写入的
   * `--beat-phase`/`--beat-pulse` 完全脱钩（`grep -rn 'var(--beat-phase'` 曾经在本文件零命中）。
   * 现在直接用 `calc()` 读 `--beat-pulse`（`beatSync.ts` 的 `beatPulse()`：拍点=1，半拍=0 的钟形
   * 强度，每帧刷新）——透明度/光晕**由 JS 侧算出的真实相位直接决定**，不可能与相位脱钩。
   * `prefers-reduced-motion: no-preference` 反选：默认（含"减少动态效果"用户）是静态值，
   * 只有明确不介意动态效果时才启用逐帧的 calc()。
   *
   * **视觉验证第 1 轮发现的真实 bug**：这里最初用 `transform: scale(calc(...))`——`--beat-pulse`
   * 每帧刷新意味着这个按钮的几何边界框（bounding box）永远在变，Playwright 的可点击性检查要求
   * 元素连续两帧几何稳定才判定"可点"，于是这个按钮在有节拍时**永远点不中**（`toolbar-jukebox-
   * toggle` 点击在真实浏览器里挂起超时，`.tmp/38-fix/shots/r1-*` 只截到选歌页那几张）。改成只动
   * `box-shadow`（不影响布局几何，`getBoundingClientRect()` 不变）解决——真实用户点击同样不该被
   * 一个持续抖动的按钮尺寸捉弄到，这不只是测试环境的迁就。 */
  .jukebox-btn:global(.idle) {
    opacity: 0.9;
  }
  .jukebox-btn:global(.beat-live) {
    box-shadow: 0 0 0 0 transparent;
  }
  .jukebox-btn:global(.kiai) {
    box-shadow: 0 0 0 1px var(--warning);
  }

  @media (prefers-reduced-motion: no-preference) {
    .jukebox-btn:global(.idle) {
      opacity: calc(0.85 + 0.15 * var(--beat-pulse, 0));
    }
    .jukebox-btn:global(.beat-live) {
      box-shadow: 0 0 calc(8px * var(--beat-pulse, 0)) calc(1px * var(--beat-pulse, 0)) var(--accent);
    }
  }

  .jukebox-anchor {
    position: relative;
  }

  .notification-indicator {
    position: relative;
    /* 核实方证伪第二轮 #5（第二处）：角标本来贴着按钮内边距的右上角（`top/right: 0.1rem`），
     * 与"通知"两个字的可视区域直接重叠——视觉验证 r3-02/r3-04 截图看到角标压在"知"字上。
     * 加一点右侧余量，把角标真正需要的空间从文字排版里让出来，而不是让它悬浮在文字正上方。 */
    padding-right: calc(var(--space-sm) + 0.65rem);
  }

  .notification-indicator[aria-expanded='false'] {
    opacity: 0.6;
  }

  .badge {
    position: absolute;
    /* 角标一半探出按钮外框——常见的"角标挂在角上"读法，不是"盖在文字上"。用负偏移让它离开
     * 文字排版区域，同时仍然贴在按钮的右上角，读作"挂件"而不是内容的一部分。 */
    top: -0.3rem;
    right: -0.15rem;
    min-width: 1rem;
    height: 1rem;
    padding: 0 0.25rem;
    border-radius: var(--radius-pill);
    background: var(--danger);
    color: var(--gray-50);
    font-size: 0.625rem;
    line-height: 1rem;
    text-align: center;
    box-shadow: 0 0 0 2px var(--surface-2);
  }

</style>
