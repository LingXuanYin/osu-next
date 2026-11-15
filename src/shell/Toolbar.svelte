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
  import { subscribe as subscribeNotifications, pendingCount, isTrayVisible, subscribeTrayVisible } from './notifications.ts'
  import { jukebox } from './jukebox.ts'
  import { applyMusicButtonWheel, volumeController } from './volumeShell.ts'
  import { attachBeatSync, type BeatSyncHandle } from './beatSync.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import JukeboxPopover from './JukeboxPopover.svelte'
  import { t } from '../i18n/index.ts'
  import { ShellStrings } from '../i18n/strings/shell.ts'

  interface Props {
    /** draft §2.1：进入实况游玩画面时隐藏（playfield 对边缘空间敏感，见 CLAUDE.md 12% letterbox
     *  不变量）。默认 `false`——非游玩屏幕的默认状态是工具栏可见。 */
    hidden?: boolean
    onHome: () => void
    onSettings: () => void
    /** 2c 裁定 1：通知按钮的点击交给调用方。抽屉开着时要关抽屉、托盘展开（见 `App.svelte` 的 `handleToolbarNotifications`）；
     *  参数是按钮本身，调用方把焦点留在它上面。 */
    onNotifications: (anchor: HTMLElement) => void
    /** 05b 修复轮 4（leader 裁定 2026-09-24 item 1，核实方核实第 3 轮 N1）：点唱机浮层
     *  （`JukeboxPopover`）与官方 `NowPlayingOverlay` 同为 `OsuFocusedOverlayContainer`——
     *  `MainMenu.svelte` 的闲置收起计时器需要知道这个浮层是不是开着，才能在用户正读着浮层内容时
     *  不被强行收起、抢走焦点（`overlayOpen` 语义，见其头注释）。本组件的 `jukeboxOpen` 是纯局部
     *  `$state`，没有任何外部模块能读到——这个可选回调在每次 `jukeboxOpen` 改变时把新值报给
     *  调用方（`App.svelte`），调用方自己决定怎么折叠进全局的 `overlayOpen`。不传时（例如测试里
     *  单独挂载本组件）本组件行为不变，纯粹是可选的对外广播。 */
    onJukeboxOpenChange?: (open: boolean) => void
    /** 32c 第一阶段：设置抽屉是否开着，只用来给「设置」按钮报 `aria-expanded`。按钮本身不加 `inert`（再点一次要能关抽屉，票面「要建什么」5）。 */
    settingsOpen?: boolean
  }
  let { hidden = false, onHome, onSettings, onNotifications, onJukeboxOpenChange, settingsOpen = false }: Props = $props()

  let pending = $state(pendingCount())
  let trayVisible = $state(isTrayVisible())
  let jukeboxOpen = $state(false)
  let jukeboxButtonEl: HTMLButtonElement | null = $state(null)
  /** 修复轮 5（核实第 4 轮 T7/二·1）：点唱机按钮 + 浮层共同的锚点容器——「点外面关闭」判断
   *  「外面」时要把这两者都算作"里面"，不能只认浮层自己（否则点触发按钮本身会被误判成
   *  "点了外面"，先把浮层关掉，紧接着按钮自己的 `onclick` 又把它打开，出现自相矛盾的闪烁）。 */
  let anchorEl: HTMLDivElement | null = $state(null)
  let beatHandle: BeatSyncHandle | null = null
  /** 38 号票的 38d（DEBTS D89）：「这次手势还欠一次 `contextmenu` 要吞」的一次性标记。
   *
   *  Windows 上 Chromium 的真实顺序是 `pointerdown → pointerup → auxclick → contextmenu`（本机实测，
   *  见 `.tmp/02c-logs/diag-ctxmenu.txt`）：右键在浮层外按下抬起时，`handlePointerUp` 先关掉浮层，
   *  随之被拆掉的正是那个挂 `handleContextMenuCapture` 的 effect——排在后面的 `contextmenu` 就没人
   *  拦了，原生右键菜单照弹。所以吞菜单的这次判断必须活到浮层关掉之后：标记在这里（组件作用域），
   *  两个监听器在下面 `onMount` 里注册（组件销毁时才摘），都不在浮层的 `$effect` 里。
   *  不能用 `$state`——它不参与渲染，只被事件处理器设置与读取；普通变量即可。 */
  let contextMenuOwed = false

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
    // 修复轮 10 item 1：撑满队列到可滚动这条端到端只关心"滚轮能不能正常滚这个 DOM 列表"，不关心
    // 队列里这些条目是不是真的从谱面库导入来的——实测发现通过真实批量导入 14 份合成 .osz 会撞上
    // 库的去重/分组细节（不是这条用例想测的东西，写在 `.tmp/05b-fix-r10.md` 里没有继续深挖），
    // 改成直接造 N 条最小合法的 `JukeboxTrack` 塞进队列，同一惯例：无条件暴露、只供测试用。
    ;(window as unknown as { __owJukeboxFillTestQueue?: (n: number) => void }).__owJukeboxFillTestQueue = (n: number) => {
      jukebox.setQueue(
        Array.from({ length: n }, (_, i) => ({
          id: `test-queue-${i}`,
          title: t(ShellStrings.toolbarTestQueueTrack, { index: i }),
          previewTime: 0,
          lengthMs: 1000,
          diffKey: `test-${i}.osu`,
          load: () => Promise.reject(new Error('Entries made by __owJukeboxFillTestQueue cannot be played')),
        })),
      )
    }
    // 38 号票的 38d（DEBTS D89）：一次性吞掉「右键关闭手势还欠的那次 `contextmenu`」。
    //
    // 为什么挂在这里而不是浮层的 effect 里：Windows 的顺序把 `contextmenu` 排在被右键关掉的浮层
    // 之后，那个 effect 已经拆了（见 `contextMenuOwed` 的声明注释）。所以这里一进组件生命周期就
    // 注册，组件销毁时连同本函数已有的那几项一起摘掉——不会留漏的 window 监听器。
    //
    // 两个监听器都必须是捕获阶段：要与浮层 effect 里的 `handleContextMenuCapture` 同层，先于任何
    // 冒泡阶段的观察者（测试就是靠这个读到 `defaultPrevented`）；`preventDefault` 本身幂等，与
    // 浮层还开着时那个 listener 同时命中也不会出问题。
    function handleOwedContextMenu(e: MouseEvent): void {
      if (!contextMenuOwed) return
      contextMenuOwed = false
      e.preventDefault()
    }
    // 清除点之一：任由标记活过一次手势就会误吞下一次（例如 Windows 顺序下抬起欠了一次、却没等到配对的
    // `contextmenu` 就被打断）。下一次手势的 `pointerdown` 必然先于它自己的 `contextmenu` 到来，
    // 所以这里无条件清掉——不管按在哪儿、也不管是哪个键。（68：Linux 顺序不再经由这里兜底，
    // 抬起时根本不置标记，见 `handlePointerUp` 的 `swallowedInGesture`。）
    function clearOwedContextMenuOnPointerDown(): void {
      contextMenuOwed = false
    }
    window.addEventListener('contextmenu', handleOwedContextMenu, true)
    window.addEventListener('pointerdown', clearOwedContextMenuOnPointerDown, true)
    return () => {
      unsub()
      unsubTray()
      window.removeEventListener('contextmenu', handleOwedContextMenu, true)
      window.removeEventListener('pointerdown', clearOwedContextMenuOnPointerDown, true)
      delete (window as unknown as { __owJukeboxStartMs?: () => number | null }).__owJukeboxStartMs
      delete (window as unknown as { __owJukeboxFillTestQueue?: (n: number) => void }).__owJukeboxFillTestQueue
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
    onJukeboxOpenChange?.(jukeboxOpen)
  }

  /** `ToggleNowPlaying` 热键（默认 F6）：官方它是音乐按钮的 Hotkey，等于点一下按钮（`ToolbarMusicButton.cs:30`、`ToolbarButton.cs:195-204`）。
   *  工具栏收起（`hidden`）时按钮不在，返回 false，键不被吃掉。 */
  export function toggleNowPlaying(): boolean {
    if (hidden) return false
    toggleJukebox()
    return true
  }

  // 38f（D327 ②）：音乐按钮上的滚轮调主音量（官方 `ToolbarMusicButton.OnScroll`，`ToolbarMusicButton.cs:105-110`：先选中 Master、出音量条，再 Adjust）。
  // 处理了就不再往外冒：官方这个 OnScroll 返回 true，外层的全局滚轮不重复处理。
  function handleMusicButtonWheel(e: WheelEvent): void {
    if (applyMusicButtonWheel(volumeController, e, performance.now())) e.stopPropagation()
  }

  function closeJukebox(): void {
    jukeboxOpen = false
    onJukeboxOpenChange?.(jukeboxOpen)
  }

  /**
   * 修复轮 5 item 1（核实第 4 轮 T7，本轮新引入的生产缺陷，二·1）：`{#if !hidden}` 把整条工具栏
   * 连同点唱机浮层一起从 DOM 卸载（下面 markup），但浮层是否"开着"这份状态只在本组件的
   * `jukeboxOpen` 局部 `$state` 里，卸载并不会自动把它归零——`App.svelte:179` 镜像来的
   * `mainMenuOverlayOpen` 因此会一直卡在 true，主菜单键盘与闲置收起被无限期冻结，而屏幕上却
   * 已经看不到任何浮层（不变量「`overlayOpen` 为真的每一刻，屏幕上都必须真有一个浮层」被打破）。
   * `hidden` 变 true 时主动关掉浮层，恢复这条不变量——`closeJukebox()` 已经会通过
   * `onJukeboxOpenChange` 把 false 镜像回 `App.svelte`。 */
  $effect(() => {
    if (hidden && jukeboxOpen) closeJukebox()
  })

  /**
   * 修复轮 6 item 1（核实第 5 轮一·4/二·1，推翻修复轮 5 的"点击穿透是网页惯用交互、判别力等价"
   * ——O1/O2/O3 实测证明不等价，与官方语义不同，已改正）：官方 `OsuFocusedOverlayContainer`
   * （`osu.Game/Graphics/Containers/OsuFocusedOverlayContainer.cs`）：
   *   - `:71` `BlockScreenWideMouse => BlockPositionalInput`（framework
   *     `OverlayContainer.cs:18` 默认 `true`，`NowPlayingOverlay` 没有覆盖它）；
   *   - `:74` `ReceivePositionalInputAt` 在 `BlockScreenWideMouse` 为真时对屏幕任意位置都返回
   *     `true`——浮层打开时"吃下"整个屏幕的定位输入，不管点在哪；
   *   - framework `OverlayContainer.cs:47` `OnMouseDown => BlockPositionalInput`（返回
   *     `true`，事件到这里就被吃掉，不再传给下层的 Drawable）；
   *   - `:78-90` `OnMouseDown` 记下"这次按下是否落在浮层自身范围之外"（`closeOnMouseUp`），
   *     `OnMouseUp` 只有**按下与抬起都在范围外**时才 `Hide()`——按下在外、拖到里面抬起不关；
   *     按下在里、拖到外面抬起也不关（`closeOnMouseUp` 从未被置真）。
   * 核实方实测（O1/O2/O3）：修复轮 5 的实现按下即关 + 点击穿透——带浮层点 logo 直接展开、点
   * 「开始游玩」直接进选歌页；在外面按下拖到浮层内抬起也会先关掉。都与官方不同。
   *
   * 本轮改法：`pointerdown`/`pointerup` 都挂在 `window`（**捕获阶段**，`true`），但只记录"这次
   * 按下/抬起是否落在锚点容器之外"两个布尔值，**不在这两个处理器里直接调用 `closeJukebox()`**
   * ——真正的关闭判断与"吃掉点击"都挪到 `click` 的捕获阶段处理器里一起做，原因见下面的踩坑记录。
   * 键盘 Enter/Space 触发的合成 `click`（例如 Tab 到工具栏按钮再按 Enter）同样会经过这个捕获
   * 监听器，一并被吃掉——但 `MenuLogo.svelte` 自己的 `handleKeydown` 会在合成 `click` 生成之前
   * 就 `e.preventDefault()` 直接调用激活逻辑，不经过这条路径，这一条单独在
   * `handleActivateLogo()` 里加 `overlayOpen` 判断处理（E3，见 `MainMenu.svelte`）。
   *
   * **踩坑记录（云端首跑 O1/O2 两条精确复现）**：最初的写法在 `pointerup` 里直接调
   * `closeJukebox()`——这会让 `jukeboxOpen` 在 `pointerup` 处理完、`click` 事件还没触发之前的
   * 那个微任务检查点就翻成 `false`：`$effect` 依赖 `jukeboxOpen`，翻false 会立刻跑这个 effect
   * 自己的清理函数、把这三个监听器全部拆掉，`click` 真正触发时已经没有监听器能吞掉它，
   * `MainMenu.svelte` 那边 `overlayOpen`（由 `jukeboxOpen` 派生）也已经同步变成 `false`——两层
   * 防线因为"关闭动作发生得比事件序列本身更早"同时失效，点击直接穿透触发了下层的 `onclick`
   * （`main-menu` 的 `data-stage` 从 `initial` 变成了 `topLevel`，云端实测）。现在
   * `pointerdown`/`pointerup` 只写局部变量，`click` 是这条交互序列里时间上最后触发的事件，
   * 在它的处理器里一次性做完"要不要吞"与"要不要关"，不会被中途的响应式更新抢跑。 */
  /**
   * 修复轮 8 item 4（核实第 6 轮一·1 K/R/W 三处次要偏差，更正）：
   *   - R：`click` 事件只有左键会触发——右键（或中键）在外面按下抬起，官方 `OnMouseDown`/
   *     `OnMouseUp` 对任意鼠标键都成立（`InputState.Mouse.Buttons` 没有筛选具体是哪个键），
   *     应该照样关闭，此前的实现只处理了左键路径（依赖 `click`），右键点外面浮层纹丝不动。
   *     非左键（`button!==0`）都在 `pointerup` 里判定关闭——**这一段历史写法已被修复轮 10
   *     推翻，具体设计与理由见下面 `handlePointerUp`/`handleContextMenuCapture` 各自的头注释，
   *     这里只留一句摘要，不重复**：修复轮 8 一度把右键单独挪到 `handleContextMenuCapture`
   *     里判定，核实第 7 轮抓到一个"外按、拖到里面抬起"会被错误关闭的反例，修复轮 10 改回
   *     "非左键统一在 `pointerup` 里判定，`contextmenu` 只管 preventDefault"这个更简单也更
   *     正确的版本。
   *   - K（残留状态）：`downOutside`/`upOutside` 此前只写不清——一次真正的"点外面"手势判定完
   *     （无论关没关）之后，这两个标志的值会带进下一次交互；如果下一次是键盘触发的合成
   *     `click`（例如 Tab 到"设置"按钮按 Enter，根本没有真实的 `pointerdown`/`pointerup`），
   *     `handleClickCapture` 会用上一次手势遗留的"外部按下+外部抬起"误判成这次也该关闭浮层——
   *     核实方实测：浮层被关掉，「设置」浮层却没打开。改成每次 `click` 处理完（不管走哪条分支）
   *     都把两个标志清空；`pointerdown` 开头也先清一次 `upOutside`（防"按下在外、之后没有
   *     配对的 `pointerup` 就被打断"——例如中途切到别的窗口——这种半截手势的残留值）。
   *   - W：官方 `OnScroll` 在 `!e.AltPressed` 时整个吃掉滚轮（`OsuFocusedOverlayContainer.cs`
   *     的 `OnScroll` 覆写），此前完全没接这个路径，浮层打开时背后内容照常滚动。补上：
   *     `wheel` 事件（必须 `passive:false` 才能 `preventDefault`），`altKey` 时放行（官方同一个
   *     "Alt 按住时调音量"的例外，与 `OsuFocusedOverlayContainer.cs` 注释一致）。**修复轮 10
   *     item 1 更正（核实第 7 轮抓到的生产缺陷）**：这个"整个吃掉"当时做得太粗——官方吃掉的
   *     只是浮层**外面**的滚轮，浮层自己的播放列表（`OsuScrollContainer`，
   *     `Overlays/Music/Playlist.cs:25`）子节点先收到滚轮，照样能滚。此前不分青红皂白对任意
   *     目标都 preventDefault，把浮层自己的队列也锁死了——具体修法见下面
   *     `handleWheelCapture` 自己的头注释。
   * 见下面第二个 `$effect`：焦点陷阱（Tab 不能走到浮层外已经被吞的"死"按钮）单独一段处理，
   * 因为它跟这里的鼠标/滚轮逻辑关注点不同、依赖的是 `keydown` 而不是指针事件。 */
  $effect(() => {
    if (!jukeboxOpen) return

    function isOutside(target: EventTarget | null): boolean {
      return !(target instanceof Node && anchorEl?.contains(target))
    }

    let downOutside = false
    let upOutside = false
    // 68：本次手势（自这次 `pointerdown` 起）里，浮层自己的捕获监听器是否已经吞过一次 `contextmenu`。
    // Linux / macOS 顺序（`pointerdown → contextmenu → pointerup`）下，原生 `contextmenu` 在按下时就到了、
    // 浮层还开着，已被 `handleContextMenuCapture` 吞掉；抬起关浮层时就不该再欠一次——欠了也没有下一个
    // 配对的 `contextmenu` 来消费，标记会悬到下一次 `pointerdown`，其间键盘菜单键 / Shift+F10 的
    // `contextmenu` 会被误吞。语义同选歌页绝对滚动的 `swallowedInGesture`
    // （`songSelectScrollInput.ts` 的 `createAbsoluteScrollSession`，47p）。
    let swallowedInGesture = false

    function handlePointerDown(e: PointerEvent): void {
      upOutside = false // 半截手势（按下后没等到配对的 pointerup）不该让残留值污染下一次判断。
      downOutside = isOutside(e.target)
      swallowedInGesture = false
    }

    function handlePointerUp(e: PointerEvent): void {
      upOutside = isOutside(e.target)
      // 修复轮 10 item 3（核实第 7 轮，推翻修复轮 8 把右键关闭判定挪到 handleContextMenuCapture
      // 的做法）：非左键（`button!==0`，中键+右键）都在这里判定关闭，`click` 事件规范上只有
      // 左键会触发，所以非左键没有"click 抢跑拆监听器"这层顾虑（那是左键专属的踩坑，见上面
      // 另一条头注释）。
      //
      // 之前（修复轮 8）把右键的关闭判定挪到 `handleContextMenuCapture`、用 `contextmenu` 事件
      // 自己的落点当"抬起位置"的替身——这个想法本身建立在一次不完整的实测上：只验证了
      // Chromium/Linux 的事件顺序（`pointerdown → contextmenu → pointerup`，`contextmenu` 在
      // pointerdown 附近触发，几乎等于按下的位置），却没考虑"外按、拖到里面抬起"这个场景——
      // Linux/macOS 上 `contextmenu` 本质是按下时就发的，它的落点约等于**按下**位置，不是**抬起**
      // 位置；一旦用户按下后拖动了鼠标再松开（`outside 按下 → inside 抬起`），
      // `handleContextMenuCapture` 里 `downOutside && isOutside(contextmenu.target)` 实际算的是
      // "downOutside && downOutside"，完全没看真正的抬起位置，会在"抬起在浮层内部"时错误地关闭
      // ——核实第 7 轮实测抓到这个反例。改法：关闭判定只认真实的 `pointerdown`/`pointerup` 位置
      // （`downOutside`/`upOutside` 都是物理事件写的，不受任何浏览器/平台的 `contextmenu` 时序
      // 影响），`contextmenu` 只负责 preventDefault，两件事完全解耦。
      //
      // 这样右键还会不会撞上"抢跑拆监听器"的竞态？不会——即使在 Chromium/Linux 顺序下
      // `contextmenu` 排在 `pointerup` 之前，此时 `pointerup` 还没跑、`closeJukebox()` 还没
      // 调用，`jukeboxOpen` 还是 `true`，`handleContextMenuCapture` 这个监听器仍然存活，能正常
      // preventDefault；`pointerup` 真正调用 `closeJukebox()` 是在 `contextmenu` 处理完之后，
      // 不会抢跑。**38d 更正（DEBTS D89，此前第 7 轮把下面这一半当"次要观感瑕疵"接受，本票推翻）**：
      // 若平台把 `contextmenu` 排在 `pointerup` 之后（Windows 就是这样，本机实测
      // `pointerdown → pointerup → auxclick → contextmenu`），关闭会先发生、上面的
      // `handleContextMenuCapture`（活在浮层的 effect 里）随之被拆掉，后面那次 `contextmenu`
      // 就没人吞——原生右键菜单照弹。现在补一个**一次性**标记来兜住这一半：右键
      // （`button === 2`）在这里关掉浮层时置 `contextMenuOwed`，由注册在 `onMount`（浮层 effect
      // 之外，所以浮层关掉之后它仍然活着，组件销毁时才摘）的 `handleOwedContextMenu` 在下一次
      // `contextmenu` 上 `preventDefault()` 并清掉；下一次 `pointerdown` 也清一次，防止标记漏进
      // 下一个手势。**68 更正**：Linux 顺序下这次手势的 `contextmenu` 已经先来过（被浮层 effect 里的
      // `handleContextMenuCapture` 吞了，记在 `swallowedInGesture`），那就根本不置标记——此前一律置，
      // 标记悬到下一次 `pointerdown`，期间键盘菜单键 / Shift+F10 的 `contextmenu` 会被误吞。
      // 中键没有 `contextmenu`，不置标记。这样"该不该关"依旧只由真实的按下/抬起位置决定，与
      // `contextmenu` 什么时候来完全无关——第 7 轮那道取舍的两头现在都保住了。
      if (e.button !== 0 && downOutside && upOutside) {
        // 只有右键欠一次 `contextmenu`（中键没有 `contextmenu` 事件）。置标记要发生在
        // `closeJukebox()` 之前——后者会让浮层的 effect 在下一个微任务里被拆掉，而吞菜单的那个
        // 监听器必须在浮层关掉之后还活着（它注册在 `onMount` 里，与浮层 effect 无关）。
        // 68：本次手势里已经吞过 `contextmenu`（Linux 顺序）就不再欠——见 `swallowedInGesture`。
        if (e.button === 2 && !swallowedInGesture) contextMenuOwed = true
        closeJukebox()
        downOutside = false
        upOutside = false
      }
    }

    function handleContextMenuCapture(e: MouseEvent): void {
      // 只负责吞掉原生右键菜单（浮层外才吞，浮层内部——例如队列列表——正常弹出），不做任何
      // 关闭判定，理由见上面 handlePointerUp 的头注释。
      if (isOutside(e.target)) {
        swallowedInGesture = true
        e.preventDefault()
      }
    }

    function handleClickCapture(e: MouseEvent): void {
      const outside = isOutside(e.target)
      if (outside) {
        e.preventDefault()
        e.stopPropagation()
      }
      if (downOutside && upOutside) closeJukebox()
      downOutside = false
      upOutside = false
    }

    function handleWheelCapture(e: WheelEvent): void {
      // 修复轮 10 item 1（核实第 7 轮，修复轮 8 引入的生产缺陷）：官方 NowPlayingOverlay 的播放
      // 列表是 `OsuScrollContainer`（`Overlays/Music/Playlist.cs:25`）——子节点先于
      // `OsuFocusedOverlayContainer.OnScroll` 收到滚轮事件，浮层自己的列表照样能滚，被吃掉的只是
      // 浮层**外面**的滚轮。这里此前对任意目标都无差别 preventDefault，把浮层自己的队列也锁死了
      // ——目标落在锚点容器内部（触发按钮+浮层）就直接放行，不吞不拦。
      if (!isOutside(e.target)) return
      if (e.altKey) return // 官方同一条例外：按住 Alt 时滚轮不被吃掉（调音量的惯例）。
      e.preventDefault()
      e.stopPropagation()
    }

    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('pointerup', handlePointerUp, true)
    window.addEventListener('contextmenu', handleContextMenuCapture, true)
    window.addEventListener('click', handleClickCapture, true)
    window.addEventListener('wheel', handleWheelCapture, { capture: true, passive: false })
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('pointerup', handlePointerUp, true)
      window.removeEventListener('contextmenu', handleContextMenuCapture, true)
      window.removeEventListener('click', handleClickCapture, true)
      window.removeEventListener('wheel', handleWheelCapture, { capture: true })
    }
  })

  /**
   * 修复轮 8 item 4（核实第 6 轮一·1 K 次要偏差）：官方浮层打开时输入焦点被"圈"在浮层内——
   * Web 端没有 osu!framework 那套输入焦点树，Tab 键默认可以走到浮层外任何仍在 DOM 里的可聚焦
   * 元素（工具栏其它按钮、主菜单按钮），即使它们的点击/回车已经被上面那个 `$effect` 的
   * `click` 捕获吞掉、按下去什么都不会发生——核实方称之为"死按钮"：能 Tab 到、看起来能操作，
   * 实际按下没有任何反应，是一种可感知的可用性缺陷。这里补一个标准的 Tab 焦点陷阱：只在
   * `anchorEl`（点唱机按钮+浮层）内部循环，出不去也进不来（从外面按 Tab 也会被拉回第一个）。
   * **每次 `keydown` 时现查可聚焦元素**，不在 `$effect` 建立时查一次缓存——`jukebox-queue-item`
   * 这类按钮会随播放队列变化随时增减，`disabled` 的传送带按钮（空队列时 prev/next/play-pause）
   * 必须被排除在外，缓存一份陈旧列表会导致陷阱把焦点甩到一个已经不存在或已经变成 disabled
   * 的元素上。 */
  $effect(() => {
    if (!jukeboxOpen) return

    function focusableElements(): HTMLElement[] {
      if (!anchorEl) return []
      const selector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      return Array.from(anchorEl.querySelectorAll<HTMLElement>(selector))
    }

    function handleKeydown(e: KeyboardEvent): void {
      if (e.key !== 'Tab') return
      const focusable = focusableElements()
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      const active = document.activeElement

      // 当前焦点根本不在锚点容器内（比如浮层刚打开、焦点还停在触发按钮上以外的什么地方）：
      // 一律拉回第一个可聚焦元素，不管是不是 Shift+Tab——"回不去外面"是这个陷阱的核心不变量。
      if (!(active instanceof Node) || !anchorEl?.contains(active)) {
        e.preventDefault()
        first.focus()
        return
      }

      if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', handleKeydown, true)
    return () => window.removeEventListener('keydown', handleKeydown, true)
  })
</script>

{#if !hidden}
  <div class="toolbar" data-testid="toolbar">
    <div class="toolbar-inner">
      <!-- 44（H 表工具栏行）：官方 `ToolbarButton : OsuClickableContainer`（`ToolbarButton.cs:24`）默认挂 `HoverClickSounds`，样本集 default（`OsuClickableContainer.cs:31,59`）。
           本仓工具栏的四个按钮（首页 / 点唱机 / 设置 / 通知）对应官方的 ToolbarHomeButton / ToolbarMusicButton / ToolbarSettingsButton / ToolbarNotificationButton，都是它的子类。 -->
      <button type="button" class="toolbar-btn" onclick={onHome} data-testid="toolbar-home" use:hoverClickSounds={{ tag: 'toolbar-home' }}>{t(ShellStrings.toolbarHome)}</button>

      <div class="jukebox-anchor" bind:this={anchorEl}>
        <button
          type="button"
          class="toolbar-btn jukebox-btn"
          bind:this={jukeboxButtonEl}
          onclick={toggleJukebox}
          onwheel={handleMusicButtonWheel}
          aria-expanded={jukeboxOpen}
          aria-haspopup="true"
          data-testid="toolbar-jukebox-toggle"
          use:hoverClickSounds={{ tag: 'toolbar-jukebox' }}
        >
          {t(ShellStrings.toolbarJukebox)}
        </button>
        {#if jukeboxOpen}
          <JukeboxPopover onClose={closeJukebox} />
        {/if}
      </div>

      <div class="toolbar-spacer"></div>

      <button type="button" class="toolbar-btn" onclick={onSettings} aria-expanded={settingsOpen} data-testid="toolbar-settings" use:hoverClickSounds={{ tag: 'toolbar-settings' }}>{t(ShellStrings.toolbarSettings)}</button>

      <button
        type="button"
        class="toolbar-btn notification-indicator"
        aria-expanded={trayVisible}
        aria-label={t(ShellStrings.toolbarNotifications)}
        onclick={(e) => onNotifications(e.currentTarget)}
        data-testid="toolbar-notifications"
        use:hoverClickSounds={{ tag: 'toolbar-notifications' }}
      >
        {t(ShellStrings.toolbarNotifications)}
        {#if pending > 0}
          <span class="badge" data-testid="toolbar-notification-badge">{pending}</span>
        {/if}
      </button>
    </div>
  </div>
{/if}

<style>
  /* 尺寸单位（46c）：官方工具栏挂在 `topMostOverlayContent`（`OsuGame.cs:1183-1191`），它在包住整个游戏内容的外层
   * `ScalingContainer(Everything)` 里（`OsuGameBase.cs:409`、`OsuGame.cs:942`），所以整条工具栏按外层单位 s1 缩放：高 40·s1（`--toolbar-height`，
   * `Toolbar.cs:26`），里面的按钮、字号、间距也一起缩放。本仓按钮是文字钮（官方是图标钮，照结构不照像素），这些尺寸没有官方常量，
   * 取 1024×768（s1 = 1）下原来的 px 数作单位数，与 40 高的条保持同比。1 px 的描边与装饰阴影不进缩放。 */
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

  /* 全宽，不封顶、不居中（43 号票，DEBTS D55）：官方 `Toolbar : OverlayContainer` 的外框是
   * `RelativeSizeAxes = Axes.X` + `Size = new Vector2(1, HEIGHT)`
   * （`osu.Game/Overlays/Toolbar/Toolbar.cs:49-50`），内部 `GridContainer` 是 `Axes.Both`（`:76-77`）、
   * 左栏 `AutoSizeAxes = Axes.X` 贴左（`:90-91`）、右栏 `Anchor/Origin = TopRight` 贴右（`:147-148`）；
   * 整个 `osu.Game/Overlays/Toolbar` 目录**零处 `MaxWidth`**，官方也没有任何居中语义
   * ⇒ 工具的可用宽就是整个窗口宽，首项贴左沿。
   * 官方工具栏挂在 `topMostOverlayContent`（`OsuGame.cs:1151` 建、`:1183-1191` 挂），它不在屏幕层里，但在外层
   * `ScalingContainer(Everything)` 里（46c 第一阶段审查：此处原先写的「未缩放」不对），宽仍是整个窗口宽。
   * 此处曾写 `max-width: 90rem`（1440px）+ `margin: 0 auto`：那是无出处的（该值在设计稿与令牌里都搜不到），
   * 1920 视口下把首项推到 x≈268 而不是贴近左沿。 */
  .toolbar-inner {
    height: 100%;
    padding: 0 calc(var(--s1) * 16);
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 8);
  }

  .toolbar-spacer {
    flex: 1 1 auto;
  }

  .toolbar-btn {
    appearance: none;
    border: 1px solid transparent;
    border-radius: calc(var(--s1) * 6);
    background: transparent;
    color: var(--text-primary);
    font-family: var(--font-family-base);
    font-size: calc(var(--s1) * 14); /* 字阶 Caption1（14）的外层单位数 */
    padding: calc(var(--s1) * 4) calc(var(--s1) * 12);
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
   * 减少动效偏好不改变这里的动效（`.out-of-scope/reduced-motion.md`），两种偏好下都是逐帧的 calc()。
   *
   * **视觉验证第 1 轮发现的真实 bug**：这里最初用 `transform: scale(calc(...))`——`--beat-pulse`
   * 每帧刷新意味着这个按钮的几何边界框（bounding box）永远在变，Playwright 的可点击性检查要求
   * 元素连续两帧几何稳定才判定"可点"，于是这个按钮在有节拍时**永远点不中**（`toolbar-jukebox-
   * toggle` 点击在真实浏览器里挂起超时，`.tmp/38-fix/shots/r1-*` 只截到选歌页那几张）。改成只动
   * `box-shadow`（不影响布局几何，`getBoundingClientRect()` 不变）解决——真实用户点击同样不该被
   * 一个持续抖动的按钮尺寸捉弄到，这不只是测试环境的迁就。 */
  .jukebox-btn:global(.idle) {
    opacity: calc(0.85 + 0.15 * var(--beat-pulse, 0));
  }
  .jukebox-btn:global(.kiai) {
    box-shadow: 0 0 0 1px var(--warning);
  }
  .jukebox-btn:global(.beat-live) {
    box-shadow: 0 0 calc(8px * var(--beat-pulse, 0)) calc(1px * var(--beat-pulse, 0)) var(--accent);
  }

  .jukebox-anchor {
    position: relative;
  }

  .notification-indicator {
    position: relative;
    /* 核实方证伪第二轮 #5（第二处）：角标本来贴着按钮内边距的右上角（`top/right: 0.1rem`），
     * 与"通知"两个字的可视区域直接重叠——视觉验证 r3-02/r3-04 截图看到角标压在"知"字上。
     * 加一点右侧余量，把角标真正需要的空间从文字排版里让出来，而不是让它悬浮在文字正上方。 */
    padding-right: calc(var(--s1) * 22.4);
  }

  .notification-indicator[aria-expanded='false'] {
    opacity: 0.6;
  }

  .badge {
    position: absolute;
    /* 角标一半探出按钮外框——常见的"角标挂在角上"读法，不是"盖在文字上"。用负偏移让它离开
     * 文字排版区域，同时仍然贴在按钮的右上角，读作"挂件"而不是内容的一部分。 */
    top: calc(var(--s1) * -4.8);
    right: calc(var(--s1) * -2.4);
    min-width: calc(var(--s1) * 16);
    height: calc(var(--s1) * 16);
    padding: 0 calc(var(--s1) * 4);
    border-radius: var(--radius-pill);
    background: var(--danger);
    color: var(--gray-50);
    font-size: calc(var(--s1) * 10);
    line-height: calc(var(--s1) * 16);
    text-align: center;
    box-shadow: 0 0 0 calc(var(--s1) * 2) var(--surface-2);
  }

</style>
