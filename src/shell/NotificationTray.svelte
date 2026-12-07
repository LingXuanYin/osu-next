<script lang="ts">
  // 38 号票：统一通知通道的视觉呈现——`src/shell/notifications.ts` 的唯一 UI 消费方。
  // draft `12-shell-navigation.md` §2.5：单一可堆叠队列，不是历史中心；进度类随操作更新，
  // 一次性类（error/info）到时自动消失或被手动关闭。
  //
  // **核实方证伪 #1 修复**：`design/` 下没有通知托盘的稿子——**无稿，照官方结构**：
  // 视觉形状照 `osu.Game/Overlays/Notifications/NotificationOverlayToastTray.cs` 的
  // 堆叠 toast 卡片，令牌取自 `design/_tokens.css`，色值/间距自定，不逐像素复刻官方。
  //
  // **第三修复轮修复（核实方证伪第二轮 refuted 项 #5）**：上一轮把锚点从右上角改成了右下角，
  // 理由是"官方那块屏幕区域永远不会有游戏内容"——核实方指出这是编造的：官方 toast 托盘同样叠在
  // 选歌界面（`SongSelect`）之上，`ReceivePositionalInputAt` 只在卡片范围内接收输入正是官方为
  // "toast 会盖住下面的内容"这个已知事实设计的机制，不是"永远不会盖到东西"的前提。这里改回照
  // 官方几何，不再为"不遮挡"编造理由：
  //   - `NotificationOverlay.cs`：`public const float WIDTH = 320;`，`X = WIDTH; Width = WIDTH;`，
  //     构造时 `Anchor = Anchor.TopRight; Origin = Anchor.TopRight`（`OsuGame.cs:1204-1208`
  //     `loadComponentSingleFile<INotificationOverlay>(Notifications.With(d => { d.Anchor =
  //     Anchor.TopRight; d.Origin = Anchor.TopRight; }), ...)`）——320 宽，贴着视口右边缘。
  //   - `NotificationOverlayToastTray.cs`：`Origin = Anchor.TopRight`（`NotificationOverlay.cs`
  //     构造 `toastTray` 时设置），`RelativeSizeAxes = Axes.X`（占满父容器整个 320 宽），
  //     `Padding = new MarginPadding(20)`——卡片在 320 宽的框内四边各缩进 20px（卡片自身宽度
  //     320-40=280）。
  //   - 垂直位置：`OsuGame.cs:1723` `overlayOffsetContainer.Padding = new MarginPadding { Top =
  //     toolbarOffset }`（`toolbarOffset = Toolbar.Position.Y + Toolbar.DrawHeight`），
  //     `NotificationOverlay` 挂在 `overlayOffsetContainer` 下的 `rightFloatingOverlayContent`
  //     里（`OsuGame.cs:1141-1148`）——托盘顶边紧贴工具栏底边，`Toolbar.HEIGHT = 40`
  //     （`osu.Game/Overlays/Toolbar/Toolbar.cs:26`）与本项目 `--toolbar-height: 2.5rem`（40px）
  //     一致。
  //   - 堆叠顺序：`NotificationOverlayToastTray.Post()` 给新通知的 `depth = runningDepth`
  //     （递增，未 `DisplayOnTop` 时不取负）；`CompositeDrawable.Compare()`（`git show
  //     pinned-framework-2026.629.0:osu.Framework/Graphics/Containers/CompositeDrawable.cs:400`）
  //     `y.Depth.CompareTo(x.Depth)`——depth 越高排序越靠前，即越新的通知在 `FillFlowContainer`
  //     的 flow 顺序里越靠前（对 `Direction.Vertical` 就是越靠上）。本模块的 `items`（`Map`，
  //     插入序）配合 `flex-direction: column-reverse` 得到同样的效果：数组末尾（最新）渲染在
  //     容器顶端——这是上一轮就选对的部分，没有变。
  //
  // 官方那块屏幕区域确实会盖到 `SongSelect` 的内容（`ss-details` 详情面板/排行榜标签）——
  // 这不是需要修的 bug，"卡片之外的区域点击穿透"（`.notification-tray` 自己 `pointer-events:
  // none`，只有 `.notification-item` 卡片 `pointer-events: auto`）才是官方给出的、也是本模块
  // 一直保留的机制。见 `tests/shell-toolbar-jukebox.spec.ts` 里断言官方几何 + 卡片外区域点击
  // 穿透的回归用例（不再断言"与任何控件都不重叠"）。
  //
  // **修复轮 5（推翻修复轮 4 的判定）**：核实方指出修复轮 4 读错了
  // `osu.Game/Skinning/ArgonSkin.cs`（`pinned-b11b274d` 逐行核对第 169/176/191/192 行）——
  // `score.Origin = Anchor.TopRight` 是真的，但 `score.Anchor` 从未被赋值（默认
  // `Anchor.TopLeft`），`score.Position = new Vector2(components_x_offset + 200, ...)`
  // （`components_x_offset = 50` ⇒ x = 250）：分数实际锚定在屏幕左侧、贴着血条区域，不在右上角。
  // 只有 accuracy（:198-200）与 performancePoints（:203-207）才真的是 `Anchor.TopRight`。
  // 因此「通知盖住分数是官方几何忠实复现」这个判定站不住。
  //
  // **修复轮 6（leader 定点修复，核实方 rv5-32b 3.1）**：修复轮 5 把上面这份坐标事实抄对了，
  // 但当时改成的 `.hud-score { left: 35%; text-align: right; }` 是错的实现——没有 `right`/`width`，
  // `text-align:right` 在 shrink-to-fit 的盒子里是空操作，文本变长时反而向右长，与官方右边缘钉死
  // 正相反；`35%` 也没有官方出处。已在 `Gameplay.svelte` 改成只给 `right: 75.6%`（250/1024，
  // 参考画布 1024×768）、`top: 6.5%`（score.Position.Y=50，见 `Gameplay.svelte` 该处头注释的完整
  // 推导）——不设 `left`/`width`，盒子随内容向左长，右边缘钉死，不再与本组件共用右上角区域。
  // `.hud-accuracy` 仍保留 `right: 3%`（accuracy 确实是官方 `Anchor.TopRight`，与本组件重叠
  // 是忠实复现，不改）。
  //
  // **38b（DEBTS D85）：卡片的到期与点击对齐官方**（规则表与取舍见 `notifications.ts` 的
  // `scheduleAutoDismiss` / `activate` / `requestClose` 注释）：
  //   - 悬停只是一个标记（`setHovered`），到期检查读它——不再暂停计时器（旧律下反复划过能续命）；
  //   - 左键点卡片 = 官方 `Notification.OnClick`（`Notification.cs:247-255`），键盘 Enter / Space 等价；
  //   - 非左键按下 = 官方 `OnMouseDown`（`:235-245`）。右键关卡片之后，浏览器还欠一次 `contextmenu`
  //     （Windows 上顺序是 `pointerdown → pointerup → auxclick → contextmenu`，卡片已被拆掉，原生菜单
  //     会弹在下面的内容上）——同 `Toolbar.svelte` 的 38d（D89）做法，在下面 `onMount` 里一次性吞掉；
  //   - 悬停时底色提亮一档：官方 `Notification.OnHover`（`:223-227`）`Background3 → Background2`、
  //     200ms、OutQuint。
  //
  // **38h：进度卡的三种状态与关闭钮**（官方 `ProgressNotification.cs`、`Notification.cs`；取消与结束的规则见 `notifications.ts` 的 `requestClose`）：
  //   - 官方每张通知都是「图标区 | 内容 | 关闭钮」三栏（`Notification.cs:152-199`，图标区宽 40）。图标区（`.state-cell`）每张卡都画（38h 先补了进度卡，49u 补上 info / error 卡：
  //     info-circle / bomb，底色 `Background5`，`SimpleNotification.cs:31,66-97`、`SimpleErrorNotification.cs:14`）；托盘与卡片的尺寸一律进 `--s1`（宽 320、内边距 20、字号 14、图标区 40、图标 16、内容内边距 10）。进度卡的图标区：
  //     进行中是加载指示（`ProgressNotification.cs:121,130`，`loading_spinner_size = 22`）；取消态（含全部失败，官方用同一个状态）是 ban（`:140-148`），
  //     底色渐变转灰（`:136`）；完成是 check（官方完成时另发的 `ProgressCompletionNotification`，`Icon = Check`，本仓并进同一张卡）。
  //     官方进度卡的光点（`Notification.NotificationLight`）在 toast 区里 `Alpha = 0`（`Notification.cs:130`，离开 toast 区才淡入，`:108-113`），所以这里不画。
  //   - 关闭钮对进度卡的每个状态都画：进行中与取消态用 times（`ProgressNotification.cs:78`），点它与非左键按下一样走 `requestClose`——进行中 = 请求取消，
  //     取消态与完成态 = 移出；完成态用 check（`Notification.cs:89`）。
  //   - 取消态的进度条保留、转灰（`ProgressNotification.cs:154`，`Active = false` 淡到 `Gray(0.5)`）；官方 ban 淡入 200 ms OutQuint（`:150`）。
  //   - 左键：进行中与取消态不响应（`Activated = () => false`，`:231`）；完成态才执行完成动作（`completeProgress` 的 `onActivate`）再关。
  //
  // **#76：本组件也是通知面板（官方 `NotificationOverlay` 的主体）**：工具栏「通知」打开的是面板，不再是「收起 / 展开托盘」。托盘里的卡到期（12 s / 悬停延期）、
  // 面板打开、处理门关闸时转进面板（数据在 `notifications.ts`，规则与官方出处在它的「面板」一节）。托盘与面板共用同一个卡片 snippet（`card`）与同一份样式。
  //
  // 挂载点：本组件是常驻壳层的一部分（不是"屏幕"），固定在视口角落，跨屏幕共享同一份
  // `notifications.ts` 单例状态——不需要由父组件传入任何数据，`onMount` 自己订阅。
  //
  // **118（A-06 / E-06）：进场、退场、补位与托盘开合的动效**，照官方 `Notification` / `NotificationOverlayToastTray` / `NotificationOverlay` 的变换做（变换原语见 `overlayMotion.ts`）。
  // 每张卡三层，对应官方三层：`.notification-slot` = `Notification`（整体透明度、在 flow 里的位置）；`.notification-drag` = `DragContainer`（上下内边距各 3，甩出时的位移与旋转）；
  // `.notification-item` = `MainContent`（卡片本身，进场时横向滑入）。
  //   - 进场（`Notification.cs:257-267`）：整张 `FadeInFromZero(200)`（线性）；卡片从自身宽度处 `MoveToX(0, 500, OutQuint)`；白色加亮层（`initialFlash`，白 0.8、加色混合，`:201-206`）`FadeOutFromOne(2000, OutQuart)`。
  //     组件挂载那一刻已经在的卡（托盘收起再展开、游玩后重新挂载）不再进场一次，`seen` 记着见过的卡。
  //   - 补位（`NotificationOverlayToastTray.cs:81-82`）：flow 的 `LayoutDuration = 150`、`OutQuart`——位置变了的卡从屏幕上的当前位置走 150 ms 到新位置，中途再变就从当下接着走（`FlowContainer.cs:201-207`）。
  //     新卡插在最上面，它的目标位置就是起点，不移动；下面的卡让位。做法是 FLIP：DOM 改动前记下每张卡在屏幕上的位置，改动后把位移差写成 `translate` 再走回 0。
  //   - 退场分三种（原因由 `notifications.ts` 的 `takeRemovalReason` 给）：
  //       · `closed`（左键点卡片，`Close(false)`，`Notification.cs:280-283`）：原地 `FadeOut(100)`，走完撤掉，下面的卡再补位；
  //       · `flung`（× 钮与非左键，`Close(true)` → `DragContainer.FlingLeft`，`:377-391`）：水平速度取 −0.3 − 0.5·随机（单位/毫秒，`:386`），每帧竖直速度加 dt·0.005（重力，`:356-357`），
  //         旋转 = min(0, X·0.1) 度、绕左上角（`:352`），这张卡在 flow 里占的高度按 max(0, 1 + X/300) 收缩（`BoundingBox`，`:300-311`），下面的卡跟着补位；整张 `FadeOut(600, In)`，走完撤掉；
  //       · `forwarded`（到期、关闸收走，`NotificationOverlayToastTray.cs:136-161`）：先从 flow 里拿出来（其余卡立刻补位），原地 `MoveToOffset(400, 0)` + `FadeOut`，各 600 ms OutQuint（`NotificationOverlay.TRANSITION_LENGTH = 600`）。
  //     退场中的卡不接收输入、不进读屏（`inert` + `aria-hidden`），`data-testid` 换成 `notification-item-leaving`：它已经不是一条通知了（官方 `WasClosed`）。
  //   - 开合（工具栏「通知」，`NotificationOverlay.cs:230-248`）：整块 `MoveToX(0 / WIDTH, 600, OutQuint)`，内容 `FadeTo(1 / 0, 300, OutQuint)`；收起时 600 ms 走完才撤掉。#76 起这是**面板**的开合（见下面「面板」一节），toast 托盘本身不再收起。
  //   - 托盘顶边跟着工具栏走（`OsuGame.cs:1720-1723` 每帧按 `Toolbar.Position.Y + DrawHeight` 写 `overlayOffsetContainer` 的上内边距）：工具栏 `MoveToY` 500 ms OutQuint，托盘的 `top` 同样 500 ms OutQuint（170：由 `App.svelte` 每帧按工具栏位移动画的进度写，不是托盘自己的补间）。
  //   - 托盘不再给自己开滚动：滚动容器会把甩出、转走的卡裁在自己的边框里（官方不裁）。只有卡片总高超过视口剩余高度时才打开纵向滚动（`.is-overflowing`），见样式。
  //
  // **#192：手机上的横幅与面板**（官方客户端不在手机浏览器里，没有对应物；桌面版式一字不变）：
  //   - 手机版式（`phoneLayout` 非 null）下，托盘变成视口顶部、工具栏之下的全宽横幅：同时最多露两张（更早的仍在队列里，到期照常转进面板），
  //     字号按 CSS px 给（不随 `--s1` 缩到 11 px），× 钮 44 × 44。层级是通知带的 `--layer-toast`（62，`mobile/layers.ts`）。
  //   - 收起：点 ×（官方 `Close(true)`：普通卡移出，进行中的进度卡是请求取消），或把横幅往上划（`forwardToast`：提前转进面板，不关闭、不取消）。
  //     手机上转走与关掉都是向上滑出 + 淡出（顶部横幅往哪来往哪去），不是桌面那样向右滑走、向左甩出。
  //   - 面板：触屏上（含平板）顶上有一条 `OverlayHeader`（标题 + 44 px 的 ×）；手机上面板铺满视口宽、从工具栏下面落下，下面留一截遮罩，点遮罩收起。
  import { onMount, untrack } from 'svelte'
  import { subscribe, getAll, setHovered, activate, requestClose, forwardToast, isOngoingProgress, takeRemovalReason, isPanelOpen, setPanelOpen, subscribePanelOpen, subscribeLive, getPanelItems, clearSection, sectionOf, type NotificationItem, type NotificationSectionId, type RemovalReason } from './notifications.ts'
  import { phoneLayout, touchTargets } from './phoneLayout.ts'
  import OverlayHeader from './mobile/OverlayHeader.svelte'
  import { isOverlayOpen, markKeyConsumedByOverlay } from './overlayGate.ts'
  import { anyBlockingOverlay } from './blockingOverlays.ts'
  import { setProp, tweenTo } from './overlayMotion.ts'
  import { followToolbarTop, toolbarFollowTop } from './toolbarFollow.ts'
  import { subscribeToolbarShownFraction, toolbarShownFraction } from '../design/screenUnits.ts'
  import { inQuad, linearEase, outQuart, outQuint } from '../design/officialEasing.ts'
  import Icon from './Icon.svelte'
  import LoadingSpinner from './LoadingSpinner.svelte'
  // 44 段 E：关闭钮是官方 `Notification.CloseButton : OsuClickableContainer`（`Notification.cs:400`，缺省悬停加点击）；卡片本身没有悬停 / 点击音。
  // 弹出 / 关闭 / 取消音在 `notifications.ts`（`notificationSounds.ts`）。
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { t } from '../i18n/index.ts'
  import { ShellStrings } from '../i18n/strings/shell.ts'

  // **第四修复轮修复**：官方 `OsuGame.cs:183` `toolbarOffset = Toolbar.Position.Y + Toolbar.DrawHeight`——托盘的垂直偏移量跟着工具栏自己的位置走，不是写死的常量。
  // 工具栏隐藏时托盘贴到视口顶边（`top: 0`）。118：工具栏是动画进出的，托盘的 `top` 跟着走。170：跟的是 `App.svelte` 每帧写的工具栏显示比例（`toolbarFollow.ts`），
  // 不再是组件自己的 `toolbarHidden` 属性 + 一条 500 ms 的 WAAPI `top` 补间。

  /** 渲染列表里的一项：还在的通知，或正在退场的那张（`leaving` 记着为什么离开）。 */
  interface Entry {
    readonly id: string
    readonly item: NotificationItem
    readonly leaving: RemovalReason | null
  }

  // 与本仓「模块级 Map + 订阅者集合」单例的既有约定一致（`src/settings/store.ts` + 其消费方
  // `FpsMeter.svelte`/`KeybindsPanel.svelte` 等）：`subscribe()` 只推送**之后**的变更，不会在
  // 订阅那一刻重放当前快照。初值必须用同步的 `getAll()` 现取一次——否则任何在本组件挂载**之前**
  // 已经存在的通知会被吞掉，直到下一次变更才第一次显示。
  const initialItems = getAll()
  let rendered = $state.raw<readonly Entry[]>(initialItems.map((item) => ({ id: item.id, item, leaving: null })))
  /** 见过的卡：挂载时已经在的、以及进过场的。只有不在这里的新卡才走进场动画。 */
  const seen = new Set<string>(initialItems.map((item) => item.id))
  // #76：toast 托盘不再有「收起 / 展开」：工具栏的通知按钮打开的是面板（下面 `panel*`，状态在 `notifications.ts`），托盘永远在，里面只有刚发出、还没转进面板的卡。

  let trayEl = $state<HTMLDivElement | null>(null)
  let flowEl = $state<HTMLDivElement | null>(null)
  let overflowing = $state(false)

  // ---- #192：手机横幅 ----
  /** 手机版式：托盘是顶部横幅，面板铺满视口宽。 */
  const phone = $derived($phoneLayout !== null)
  /** 触屏手机上工具栏是 `安全区 + max(工具栏高, 44px)` 高（`Toolbar.svelte`）：跟随工具栏的浮层在 `--toolbar-height` 之外再让这么多。 */
  const toolbarExtra = $derived(phone && $touchTargets ? 'calc(var(--safe-top) + max(0px, 44px - var(--toolbar-height)))' : null)
  /** 手机上同时露出的横幅最多几张（新的在上）。 */
  const PHONE_BANNER_MAX = 2
  /** 手机上排在第 `PHONE_BANNER_MAX` 张之后、暂不露出的卡（仍在托盘里，到期照常转进面板）。 */
  const overflowIds = $derived.by(() => {
    if (!phone) return new Set<string>()
    const live = rendered.filter((entry) => entry.leaving === null)
    return new Set(live.slice(0, Math.max(0, live.length - PHONE_BANNER_MAX)).map((entry) => entry.id))
  })
  /** 上划超过这么多 CSS px（或快速上甩）就收起这张横幅。 */
  const SWIPE_DISMISS_PX = 36
  const SWIPE_FLICK_PX_PER_MS = 0.5

  /**
   * 横幅上划收起（手机托盘里的卡）。跟手：往上拖时 `.notification-drag` 跟着走（往下不动）；松手超过阈值或快速上甩就 `forwardToast`，否则回弹。
   * 拖过（超过 8 px 的死区）的这一下不再当成点击（不触发卡片的 `activate`）。
   */
  function swipeUp(node: HTMLElement, params: { id: string; enabled: boolean }) {
    let current = params
    let pointerId: number | null = null
    let startY = 0
    let lastY = 0
    let lastT = 0
    let velocity = 0
    let dragged = false
    const layer = (): HTMLElement | null => node.closest<HTMLElement>('.notification-drag')
    const down = (e: PointerEvent): void => {
      if (!current.enabled || pointerId !== null || e.button !== 0) return
      if ((e.target as Element | null)?.closest('.dismiss')) return
      pointerId = e.pointerId
      startY = lastY = e.clientY
      lastT = e.timeStamp
      velocity = 0
      dragged = false
    }
    const move = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return
      const dy = e.clientY - startY
      if (!dragged && dy < -8) {
        dragged = true
        node.setPointerCapture?.(e.pointerId)
      }
      const dt = e.timeStamp - lastT
      if (dt > 0) velocity = (e.clientY - lastY) / dt
      lastY = e.clientY
      lastT = e.timeStamp
      if (!dragged) return
      const el = layer()
      if (el) setProp(el, 'translate', `0px ${Math.min(0, dy)}px`)
    }
    const up = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return
      pointerId = null
      if (!dragged) return
      const dy = e.clientY - startY
      const el = layer()
      if (e.type !== 'pointercancel' && (dy <= -SWIPE_DISMISS_PX || velocity <= -SWIPE_FLICK_PX_PER_MS)) {
        forwardToast(current.id)
      } else if (el) {
        void tweenTo(el, 'translate', '0px 0px', 200, outQuint)
      }
    }
    const swallowClick = (e: MouseEvent): void => {
      if (!dragged) return
      dragged = false
      e.stopPropagation()
      e.preventDefault()
    }
    node.addEventListener('pointerdown', down)
    node.addEventListener('pointermove', move)
    node.addEventListener('pointerup', up)
    node.addEventListener('pointercancel', up)
    node.addEventListener('click', swallowClick, true)
    return {
      update(next: { id: string; enabled: boolean }): void {
        current = next
      },
      destroy(): void {
        node.removeEventListener('pointerdown', down)
        node.removeEventListener('pointermove', move)
        node.removeEventListener('pointerup', up)
        node.removeEventListener('pointercancel', up)
        node.removeEventListener('click', swallowClick, true)
      },
    }
  }

  /** 每张卡的三层元素（`registerSlot` 登记）。 */
  interface SlotEls {
    readonly slot: HTMLElement
    readonly drag: HTMLElement
    readonly card: HTMLElement
    readonly flash: HTMLElement
  }
  const slots = new Map<string, SlotEls>()
  /** 已经起了退场动画的卡，及其退场的「代」（同一 id 重新出现时作废旧的那次退场）。 */
  const exiting = new Map<string, number>()
  let exitGeneration = 0
  /** 已经从 flow 里拿出来的卡（`forwarded`）。 */
  const detached = new Set<string>()
  /** 正在甩出的卡：每帧推进一次（`rAF`）。 */
  const flinging = new Map<string, { x: number; y: number; vx: number; vy: number; naturalHeight: number; last: number | null }>()
  let flingFrame: number | null = null

  /** 1 个官方单位是多少 CSS px（`main.ts` 写在 `:root` 上的 `--s1`）。 */
  function s1(): number {
    const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s1'))
    return Number.isFinite(value) && value > 0 ? value : 1
  }

  /** 把新快照并进渲染列表：还在的更新内容；不在了的原地留下、标上离开的原因；新来的接在末尾（`column-reverse` 下即最上面）。 */
  function reconcile(next: readonly NotificationItem[]): void {
    const byId = new Map(next.map((item) => [item.id, item] as const))
    const known = new Set<string>()
    const out: Entry[] = []
    for (const entry of rendered) {
      known.add(entry.id)
      const live = byId.get(entry.id)
      if (live) {
        // 退场途中同一个 id 又出现了（调用方重新 push 了同一 id）：作废这次退场，复位成普通的卡。
        if (entry.leaving !== null) reviveSlot(entry.id)
        out.push({ id: entry.id, item: live, leaving: null })
      } else if (entry.leaving !== null) {
        out.push(entry)
      } else {
        out.push({ ...entry, leaving: takeRemovalReason(entry.id) })
      }
    }
    for (const item of next) {
      if (known.has(item.id)) continue
      out.push({ id: item.id, item, leaving: null })
    }
    rendered = out
  }

  function finishExit(id: string, generation: number): void {
    if (exiting.get(id) !== generation) return
    exiting.delete(id)
    detached.delete(id)
    flinging.delete(id)
    rendered = rendered.filter((entry) => entry.id !== id)
  }

  function reviveSlot(id: string): void {
    exiting.delete(id)
    detached.delete(id)
    flinging.delete(id)
    const els = slots.get(id)
    if (!els) return
    els.slot.classList.remove('is-detached')
    for (const prop of ['top', 'height'] as const) els.slot.style.removeProperty(prop)
    setProp(els.slot, 'opacity', '1')
    setProp(els.slot, 'translate', '0px 0px')
    setProp(els.drag, 'translate', '0px 0px')
    setProp(els.drag, 'rotate', '0deg')
  }

  // ---- 补位（FLIP，150 ms OutQuart） ----
  interface Measured {
    readonly visualTop: number
    readonly layoutTop: number
  }

  function translateY(el: HTMLElement): number {
    const value = getComputedStyle(el).translate
    if (!value || value === 'none') return 0
    const parts = value.split(' ')
    return parts.length > 1 ? parseFloat(parts[1]!) || 0 : 0
  }

  /** 记下 flow 里每张卡此刻在屏幕上的位置（含正在走的补位位移）与布局位置。 */
  function measure(): Map<string, Measured> {
    const out = new Map<string, Measured>()
    if (!flowEl) return out
    const base = flowEl.getBoundingClientRect().top
    for (const [id, els] of slots) {
      if (detached.has(id)) continue
      const visualTop = els.slot.getBoundingClientRect().top - base
      out.set(id, { visualTop, layoutTop: visualTop - translateY(els.slot) })
    }
    return out
  }

  /** DOM 改动之后：布局位置变了的卡，从改动前的屏幕位置走 150 ms OutQuart 到新位置（`FlowContainer.cs:201-207`：目标没变就不重起）。 */
  function settle(before: Map<string, Measured>): void {
    if (!flowEl) return
    const base = flowEl.getBoundingClientRect().top
    for (const [id, els] of slots) {
      if (detached.has(id)) continue
      const prev = before.get(id)
      if (!prev) continue
      const currentY = translateY(els.slot)
      const layoutTop = els.slot.getBoundingClientRect().top - base - currentY
      if (Math.abs(layoutTop - prev.layoutTop) < 0.5) continue
      setProp(els.slot, 'translate', `0px ${prev.visualTop - layoutTop}px`)
      void tweenTo(els.slot, 'translate', '0px 0px', 150, outQuart)
    }
    updateOverflow()
  }

  /** 卡片总高（加上托盘内边距）超过托盘的最大高度时才打开纵向滚动（见样式）。 */
  function updateOverflow(): void {
    if (!trayEl || !flowEl) return
    const style = getComputedStyle(trayEl)
    const needed = flowEl.offsetHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    const available = parseFloat(style.maxHeight)
    overflowing = Number.isFinite(available) && needed > available + 0.5
  }

  let pendingMeasure: Map<string, Measured> | null = null
  $effect.pre(() => {
    void rendered
    untrack(() => {
      pendingMeasure = measure()
    })
  })

  $effect(() => {
    const list = rendered
    untrack(() => {
      const before = pendingMeasure ?? new Map<string, Measured>()
      pendingMeasure = null
      const unit = s1()
      const phoneExit = phone
      // 1) 转走的卡先从 flow 里拿出来，钉在它此刻的屏幕位置上。
      for (const entry of list) {
        if (entry.leaving !== 'forwarded' || exiting.has(entry.id)) continue
        const els = slots.get(entry.id)
        const at = before.get(entry.id)
        if (!els) continue
        detached.add(entry.id)
        els.slot.style.top = `${at ? at.visualTop : els.slot.offsetTop}px`
        els.slot.classList.add('is-detached')
        setProp(els.slot, 'translate', '0px 0px')
      }
      // 2) 其余的卡补位。
      settle(before)
      // 3) 新卡进场，退场的卡起退场动画。
      for (const entry of list) {
        const els = slots.get(entry.id)
        if (!els) continue
        if (entry.leaving === null) {
          if (seen.has(entry.id)) continue
          seen.add(entry.id)
          setProp(els.slot, 'opacity', '0')
          void tweenTo(els.slot, 'opacity', '1', 200, linearEase)
          setProp(els.card, 'translate', `${els.card.offsetWidth}px 0px`)
          void tweenTo(els.card, 'translate', '0px 0px', 500, outQuint)
          setProp(els.flash, 'opacity', '1')
          void tweenTo(els.flash, 'opacity', '0', 2000, outQuart)
          continue
        }
        if (exiting.has(entry.id)) continue
        const generation = ++exitGeneration
        exiting.set(entry.id, generation)
        seen.add(entry.id)
        if (entry.leaving === 'closed') {
          void tweenTo(els.slot, 'opacity', '0', 100, linearEase).then(() => finishExit(entry.id, generation))
        } else if (phoneExit) {
          // #192：手机横幅转走、关掉都是往上挪一小段 + 淡出（从此刻的位置接着走，上划松手的那一截也算）。
          // 不整张滑出：下面那张的离场会从上面那张身上扫过去。
          void tweenTo(els.slot, 'translate', '0px -16px', 200, outQuint)
          void tweenTo(els.slot, 'opacity', '0', 200, outQuint).then(() => finishExit(entry.id, generation))
        } else if (entry.leaving === 'forwarded') {
          void tweenTo(els.slot, 'translate', `${400 * unit}px 0px`, 600, outQuint)
          void tweenTo(els.slot, 'opacity', '0', 600, outQuint).then(() => finishExit(entry.id, generation))
        } else {
          flinging.set(entry.id, { x: 0, y: 0, vx: -0.3 - 0.5 * Math.random(), vy: 0, naturalHeight: els.slot.offsetHeight, last: null })
          void tweenTo(els.slot, 'opacity', '0', 600, inQuad).then(() => finishExit(entry.id, generation))
          if (flingFrame === null) flingFrame = requestAnimationFrame(stepFling)
        }
      }
    })
  })

  /** 甩出的物理（`Notification.cs:348-358`，单位是官方单位与毫秒）：每帧推进位置、按 X 写旋转，并按 X 收缩这张卡在 flow 里占的高度，其余的卡跟着补位。 */
  function stepFling(now: number): void {
    flingFrame = null
    if (flinging.size === 0) return
    const before = measure()
    const unit = s1()
    for (const [id, state] of flinging) {
      const els = slots.get(id)
      if (!els) {
        flinging.delete(id)
        continue
      }
      const dt = state.last === null ? 0 : Math.min(100, now - state.last)
      state.last = now
      state.vy += dt * 0.005
      state.x += dt * state.vx
      state.y += dt * state.vy
      setProp(els.drag, 'translate', `${state.x * unit}px ${state.y * unit}px`)
      setProp(els.drag, 'rotate', `${Math.min(0, state.x * 0.1)}deg`)
      els.slot.style.height = `${state.naturalHeight * Math.max(0, 1 + state.x / 300)}px`
    }
    settle(before)
    if (flinging.size > 0) flingFrame = requestAnimationFrame(stepFling)
  }

  /** 登记一张卡的三层元素；撤掉时一并清掉。 */
  function registerSlot(node: HTMLElement, id: string) {
    const drag = node.querySelector<HTMLElement>('.notification-drag')!
    const card = node.querySelector<HTMLElement>('.notification-item')!
    const flash = node.querySelector<HTMLElement>('.initial-flash')!
    slots.set(id, { slot: node, drag, card, flash })
    return {
      destroy(): void {
        if (slots.get(id)?.slot === node) slots.delete(id)
      },
    }
  }

  // ---- 面板（#76；官方 `NotificationOverlay`，`osu.Game/Overlays/NotificationOverlay.cs`） ----
  // 开合：整块 `MoveToX(0 / WIDTH, 600, OutQuint)`，内容 `FadeTo(1 / 0, 300, OutQuint)`（`PopIn`/`PopOut`，`:230-248`）；收起时 600 ms 走完才撤出 DOM。
  // 结构：「通知」（兜底）与「运行中的任务」两个分区（`:119-120`），每区一个标题、一个数、一个「全部清除」（`NotificationSection.cs:70-117`）。
  let panelOpen = $state(isPanelOpen())
  /** 面板在不在 DOM 上：比 `panelOpen` 晚落下，收起动画走完才撤。 */
  let panelPresent = $state(isPanelOpen())
  let panelEl = $state<HTMLDivElement | null>(null)
  let panelItems = $state.raw<readonly NotificationItem[]>(getPanelItems())
  const SECTIONS = [
    { id: 'notifications', title: ShellStrings.notificationSectionNotifications },
    { id: 'running', title: ShellStrings.notificationSectionRunning },
  ] as const satisfies readonly { readonly id: NotificationSectionId; readonly title: unknown }[]
  const itemsOf = (section: NotificationSectionId): readonly NotificationItem[] => panelItems.filter((item) => sectionOf(item) === section)

  /** 面板元素当前摆在哪一头（null = 刚挂上、还没摆）。 */
  let panelPose: boolean | null = null
  /** 这次挂上是「收起后再展开」：要从收起位走进来；组件初次挂载时已经展开的直接落位。 */
  let panelEnterPending = false
  $effect(() => {
    const v = panelOpen
    const el = panelEl
    untrack(() => {
      if (v && !panelPresent) {
        panelPresent = true
        panelEnterPending = true
        return
      }
      if (!el) {
        panelPose = null
        return
      }
      // #192：手机上面板铺满视口宽，从工具栏下面落下一小段（不是从右边滑进来）。
      const away = phone ? '0px -24px' : `${320 * s1()}px 0px`
      if (panelPose === null) {
        if (v && panelEnterPending) {
          setProp(el, 'translate', away)
          setProp(el, 'opacity', '0')
          panelPose = false
        } else {
          panelPose = v
          setProp(el, 'translate', v ? '0px 0px' : away)
          setProp(el, 'opacity', v ? '1' : '0')
          return
        }
      }
      panelEnterPending = false
      if (v === panelPose) return
      panelPose = v
      if (v) {
        void tweenTo(el, 'translate', '0px 0px', 600, outQuint)
        void tweenTo(el, 'opacity', '1', 300, outQuint)
        // 官方是焦点浮层（`OsuFocusedOverlayContainer`）：打开就拿到焦点，Esc 才有处可去。
        el.focus({ preventScroll: true })
      } else {
        // 收起时焦点还在面板里（或已因 `inert` 掉到 body）就还给工具栏的通知按钮；焦点已在别处（点了别的控件、设置抽屉接手）不抢。
        const active = document.activeElement
        if (active === null || active === document.body || el.contains(active)) {
          document.querySelector<HTMLElement>('[data-testid="toolbar-notifications"]')?.focus({ preventScroll: true })
        }
        void tweenTo(el, 'opacity', '0', 300, outQuint)
        void tweenTo(el, 'translate', away, 600, outQuint).then((done) => {
          if (!done || panelOpen) return
          panelPresent = false
        })
      }
    })
  })

  // ---- 顶边跟着工具栏（170：不起自己的补间，跟 `App.svelte` 每帧写的工具栏显示比例，见 `toolbarFollow.ts`） ----
  $effect(() => {
    const el = trayEl
    if (!el) return
    // 谱面列表开着时（它写 `--toast-tray-listing-offset`）托盘让到列表的提示条与头部下面，不盖住头部的关闭钮；没开时变量不存在，偏移为 0。
    if (!phone) return followToolbarTop(el, 'var(--toast-tray-listing-offset, 0px)')
    // #192：手机横幅再往下让 6 px，与工具栏下沿隔开；触屏手机的工具栏更高，多让 `toolbarExtra`。
    // 工具栏收起时（游玩屏）也不顶到最上面：至少让开 `安全区 + 50px`，那里是游玩屏触屏暂停钮的位置（`GameplayTouchPause.svelte`）。
    const extra = `calc(var(--toast-tray-listing-offset, 0px)${toolbarExtra === null ? '' : ` + ${toolbarExtra}`} + 6px)`
    const apply = (f: number): void => {
      el.style.top = `max(${toolbarFollowTop(f, extra)}, calc(var(--safe-top) + 50px))`
    }
    apply(toolbarShownFraction())
    return subscribeToolbarShownFraction(apply)
  })
  $effect(() => {
    const el = panelEl
    if (!el) return
    return followToolbarTop(el, toolbarExtra)
  })
  /** #192：手机面板下的遮罩从工具栏下沿开始（工具栏不压暗，铃铛照样能点）。 */
  let scrimEl = $state<HTMLDivElement | null>(null)
  $effect(() => {
    const el = scrimEl
    if (!el) return
    return followToolbarTop(el, toolbarExtra)
  })

  /** 面板开着时 Esc 收起它（官方 `OsuFocusedOverlayContainer.OnPressed` 的 `Back` → `Hide()`，`:109-111`）；事件标记为浮层已消费，屏幕不再把它当返回键（`overlayGate.ts`）。 */
  function handlePanelKeydown(event: KeyboardEvent): void {
    if (!panelOpen || event.key !== 'Escape' || event.defaultPrevented) return
    // 面板上面还压着确认框、下拉、右键菜单、弹层：Esc 先归最上面那一层（它们自己在冒泡阶段收），这里不抢。
    if (anyBlockingOverlay() || isOverlayOpen('dropdown') || isOverlayOpen('contextMenu') || isOverlayOpen('popover')) return
    event.preventDefault()
    markKeyConsumedByOverlay(event)
    setPanelOpen(false)
  }

  /**
   * 点面板外面收起面板（官方 `OsuFocusedOverlayContainer.cs:73-91`：按下与抬起都落在范围之外才 `Hide()`）。「外面」不含工具栏（点「通知」按钮由按钮自己切换，
   * 不能先被收起、再被点开）、托盘里的卡、挂到 body 下的下拉菜单与确认框。
   */
  function isOutsidePanel(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return true
    if (panelEl?.contains(target)) return false
    return target.closest('[data-testid="toolbar"], .notification-item, .dd-menu, .cd-overlay') === null
  }
  let closeOnPanelUp = false
  function handleDocumentPointerDown(event: PointerEvent): void {
    closeOnPanelUp = panelOpen && event.button === 0 && isOutsidePanel(event.target)
  }
  function handleDocumentPointerUp(event: PointerEvent): void {
    if (closeOnPanelUp && panelOpen && event.button === 0 && isOutsidePanel(event.target)) setPanelOpen(false)
    closeOnPanelUp = false
  }

  /** 「这次手势还欠一次 `contextmenu` 要吞」的一次性标记——与 `Toolbar.svelte` 的 `contextMenuOwed`
   *  （38d / D89）同一机制：非左键按下关掉卡片后，浏览器随后发的 `contextmenu` 落在已被拆掉的卡片
   *  之下，没人拦就弹原生菜单。普通变量，不参与渲染。 */
  let contextMenuOwed = false

  onMount(() => {
    const unsub = subscribe((next) => {
      reconcile(next)
    })
    const unsubPanelOpen = subscribePanelOpen((next) => {
      panelOpen = next
    })
    const unsubLive = subscribeLive(() => {
      panelItems = getPanelItems()
    })
    document.addEventListener('pointerdown', handleDocumentPointerDown, true)
    document.addEventListener('pointerup', handleDocumentPointerUp, true)
    window.addEventListener('keydown', handlePanelKeydown, true)
    // 捕获阶段挂在 window 上：先于任何冒泡阶段的观察者；组件销毁时一并摘掉。`pointerdown` 那条无条件
    // 清标记——下一次手势的 `pointerdown` 必然先于它自己的 `contextmenu`（Linux 顺序下 `contextmenu`
    // 排在 `pointerup` 之前，标记可能没等到配对的那次），任由标记活过一次手势会误吞下一次。它在捕获
    // 阶段，先于卡片自己的 `handlePointerDown`，所以不会把刚设上的标记清掉。
    function handleOwedContextMenu(event: MouseEvent): void {
      if (!contextMenuOwed) return
      contextMenuOwed = false
      event.preventDefault()
    }
    function clearOwedContextMenu(): void {
      contextMenuOwed = false
    }
    window.addEventListener('contextmenu', handleOwedContextMenu, true)
    window.addEventListener('pointerdown', clearOwedContextMenu, true)
    window.addEventListener('resize', updateOverflow)
    return () => {
      unsub()
      unsubPanelOpen()
      unsubLive()
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true)
      document.removeEventListener('pointerup', handleDocumentPointerUp, true)
      window.removeEventListener('keydown', handlePanelKeydown, true)
      if (flingFrame !== null) cancelAnimationFrame(flingFrame)
      window.removeEventListener('contextmenu', handleOwedContextMenu, true)
      window.removeEventListener('pointerdown', clearOwedContextMenu, true)
      window.removeEventListener('resize', updateOverflow)
    }
  })

  /** 悬停跟踪（Svelte action）。`pointerenter`/`pointerleave` 只写 `setHovered` 的标记，到期检查自己读
   *  （`notifications.ts` `scheduleAutoDismiss`）。**`destroy` 里必须补一次 `setHovered(id, false)`**：
   *  卡片被拆掉（点关、到期、托盘整个卸载或收起）时浏览器不会补发 `pointerleave`，标记残留的话
   *  检查点永远判成悬停，卡片永远不消失。`id` 在这个元素的一生里不变（`{#each}` 以 `item.id` 为键）。 */
  function trackHover(node: HTMLElement, id: string) {
    const enter = (): void => setHovered(id, true)
    const leave = (): void => setHovered(id, false)
    node.addEventListener('pointerenter', enter)
    node.addEventListener('pointerleave', leave)
    return {
      destroy(): void {
        node.removeEventListener('pointerenter', enter)
        node.removeEventListener('pointerleave', leave)
        setHovered(id, false)
      },
    }
  }

  /** 非左键按下——官方 `Notification.OnMouseDown`（`Notification.cs:235-245`）按下即处理并吞掉事件，
   *  不等抬起。右键要记下欠一次 `contextmenu`（见 `contextMenuOwed`）——不论这张卡最后关没关：
   *  进行中的进度卡对非左键是「请求取消」，卡片还在（`requestClose` 注释），但原生菜单照样不该弹在它上面。 */
  function handlePointerDown(event: PointerEvent, id: string): void {
    if (event.button === 0) return
    if (event.button === 2) contextMenuOwed = true
    event.preventDefault()
    requestClose(id)
  }

  /** 键盘等价左键：Enter / Space（`<button>` 的惯例）。`event.target === event.currentTarget` 排除从
   *  `×` 冒泡上来的 Enter/Space——它们自己的 keydown 会被浏览器原生翻译成一次 click，不额外判断的话
   *  键盘按 `×` 会先走这里的 `activate`、再走按钮自己的 `dismiss`（同 `SongSelect.svelte`
   *  `handlePanelKeydown` 的写法）。 */
  function handleKeydown(event: KeyboardEvent, id: string): void {
    if (event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault() // Space 不要顺带滚动页面
    if (event.repeat) return
    activate(id)
  }

  function progressPercent(item: NotificationItem): number | null {
    if (!item.progress || item.progress.total <= 0) return null
    return Math.min(100, Math.round((item.progress.current / item.progress.total) * 100))
  }
</script>

<!-- 一张通知卡（托盘与面板共用；`where` 只决定 `data-testid`）。进度卡三种状态（38h）：`ongoing`（进行中）、`cancelled`（取消态：请求取消被接受后，或以取消态外观结束——零成功的取消、全部失败）、`done`（完成）。
     非进度卡没有这个属性。左键点得动的只有「不在进行中、也不是取消态」的卡（官方进度卡的 `Activated = () => false`，进行中与取消态点了不关）。 -->
{#snippet card(item: NotificationItem, leaving: boolean, where: 'tray' | 'panel')}
  {@const ongoing = isOngoingProgress(item)}
  {@const cancelled = item.kind === 'progress' && item.cancelled === true}
  {@const progressState = item.kind !== 'progress' ? undefined : ongoing ? 'ongoing' : cancelled ? 'cancelled' : 'done'}
  {@const actionable = !ongoing && !cancelled && !leaving}
  <!-- 卡片整体可点（官方 `Notification.OnClick`）：`role="group"` 是它作为「通知」的语义，点击与键盘是
       附加的快捷关闭；进行中与取消态的进度卡左键点不关，所以不可聚焦、不是 `is-actionable`。
       46a：托盘里的错误卡改用 `role="alert"`（隐含 assertive + atomic）——「导入失败」这类消息要立刻、完整地念出来，不能排在 polite 队尾（WCAG 4.1.3）。
       #76：面板里是历史，不是刚发生的事：打开面板时一批旧错误卡同时挂上，都是 `alert` 会被读屏一口气全念一遍，所以面板里一律 `group`。
       `aria-label` 保留；点击/键盘行为不变。取消态的卡 `aria-label` 写明已取消：它的文字原样不改（官方取消不改文案），读屏用户只能从这里知道。 -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
  <div
    class="notification-item"
    class:is-error={item.kind === 'error'}
    class:is-progress={item.kind === 'progress'}
    class:is-info={item.kind === 'info'}
    class:is-agent={item.accent === 'agent'}
    class:is-ongoing={ongoing}
    class:is-cancelled={cancelled}
    class:is-actionable={actionable}
    role={item.kind === 'error' && where === 'tray' ? 'alert' : 'group'}
    aria-label={t(item.kind === 'error' ? ShellStrings.notificationError : item.kind === 'progress' ? (cancelled ? ShellStrings.notificationProgressCancelled : ShellStrings.notificationProgress) : ShellStrings.notificationInfo)}
    tabindex={actionable ? 0 : undefined}
    data-testid={where === 'panel' ? 'panel-notification-item' : leaving ? 'notification-item-leaving' : 'notification-item'}
    data-kind={item.kind}
    data-state={progressState}
    use:trackHover={item.id}
    onclick={() => activate(item.id)}
    onpointerdown={(event) => handlePointerDown(event, item.id)}
    onkeydown={(event) => handleKeydown(event, item.id)}
    use:swipeUp={{ id: item.id, enabled: phone && where === 'tray' && !leaving }}
  >
    <!-- 图标区（官方 `IconContent`，宽 40、铺满卡高，`Notification.cs:170-174`；每张通知都有，49u）。进度卡进行中放加载指示——装饰性的，包一层 `aria-hidden`（它自带的 `role="status"` 不该在 live region 里再念一遍）；
         info 卡是 info-circle（`SimpleNotification.cs:31`）、error 卡是 bomb（`SimpleErrorNotification.cs:14`），16 单位（`SimpleNotification.cs:74-80`）。 -->
    <span class="state-cell" data-testid="notification-state" aria-hidden="true">
      {#if item.kind !== 'progress'}
        <span class="state-icon"><Icon name={item.kind === 'error' ? 'bomb' : item.accent === 'agent' ? 'asterisk' : 'info-circle'} /></span>
      {:else if ongoing}
        <LoadingSpinner size="calc(var(--s1) * 22)" label={t(ShellStrings.notificationImporting)} />
      {:else}
        <span class="state-icon"><Icon name={cancelled ? 'ban' : 'check'} /></span>
      {/if}
    </span>
    <p class="message">{item.message}</p>
    {#if item.kind === 'progress' && item.progress && (!item.done || cancelled)}
      {@const pct = progressPercent(item)}
      <div class="progress-track" role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100}>
        {#if pct !== null}
          <div class="progress-fill" style:width="{pct}%"></div>
        {/if}
      </div>
    {/if}
    <!-- 关闭钮每张卡都有（官方 `Notification.cs:192-197`，进度卡也有）。图标按官方分状态：进度卡进行中与取消态用 times（`ProgressNotification.cs:78`），
         其余（完成的进度卡、error、info）用 check（`Notification.cs:89`）。点它走 `requestClose`：进行中的进度卡 = 请求取消，其余 = 移出（46f 交接、38h）。 -->
    <button
      type="button"
      class="dismiss"
      use:hoverClickSounds={{ set: 'default', tag: 'notification-dismiss' }}
      onclick={(event) => {
        event.stopPropagation() // 这一下点击归按钮，不再冒泡成卡片自己的 `activate`
        requestClose(item.id)
      }}
      data-testid="notification-dismiss"
      aria-label={ongoing ? t(ShellStrings.notificationCancelImport) : t(ShellStrings.notificationDismiss)}><span class="dismiss-icon"><Icon name={ongoing || cancelled || phone ? 'times' : 'check'} /></span></button>
    <!-- 118：进场的白色加亮层（官方 `initialFlash`：白 0.8、加色混合，`Notification.cs:201-206`），盖在卡片最上面，2000 ms OutQuart 淡掉。不接收输入。 -->
    <span class="initial-flash" aria-hidden="true"></span>
  </div>
{/snippet}

<!-- 46a：live region **常驻挂载**，内容后到（WCAG 4.1.3 Status Messages；46 号票审计 P2「`aria-live` 区域是条件挂载的」）。
     原来 `aria-live="polite"` 就写在 `{#if visible}` 里面那个托盘容器上：用户在工具栏收起、再展开托盘时，区域与卡片同时新建，多数读屏不会播报
     「区域创建时已有的内容」。现在 live region 是外面这一层，只要本组件挂着它就在；`visible` 只控制里面的托盘（卡片）出不出现。
     `data-testid="notification-tray"` 仍在托盘上，收起动画走完后整块摘掉（`38b-toast-parity.spec.ts` 的 `toHaveCount(0)` 断言不变）；收起途中不接收输入（`inert`）。
     这一层必须是 `position: fixed`（见样式）：`#app` 是 `display: grid`，一个在流内的零高度 div 会成为额外的隐式网格行，把主屏内容挤偏。
     游玩判定中 `App.svelte` 卸载本组件；官方的 `FlushAllToasts()`（关闸即收走正在显示的 toast）由 `notifications.ts` 的 `setNotificationsProcessing(false)` 做（38h，D251），不靠这里的卸载，所以重新挂载时不会冒出进判定之前显示过的卡。 -->
<div class="notification-live" aria-live="polite" data-testid="notification-live-region" data-phone={$phoneLayout ?? undefined}>
  <div class="notification-tray" class:is-overflowing={overflowing} data-testid="notification-tray" bind:this={trayEl}>
    <div class="toast-flow" bind:this={flowEl}>
    {#each rendered as entry (entry.id)}
      {@const leaving = entry.leaving !== null}
      <!-- 118：三层（见 script 头注释）：slot = `Notification`，drag = `DragContainer`，item = `MainContent`。退场中的卡 `inert`、不进读屏。 -->
      <div class="notification-slot" class:is-overflow={overflowIds.has(entry.id)} data-leaving={entry.leaving ?? undefined} inert={leaving} aria-hidden={leaving ? 'true' : undefined} use:registerSlot={entry.id}>
        <div class="notification-drag">
          {@render card(entry.item, leaving, 'tray')}
        </div>
      </div>
    {/each}
    </div>
  </div>
</div>

<!-- #76：通知面板（官方 `NotificationOverlay`）。不放进上面的 live region：里面是历史，不是「刚发生的事」，读屏不该把它每次变动都念一遍。 -->
{#if panelPresent && phone}
  <!-- #192：手机上面板下面那一截的遮罩：点它收起面板（不让这一下点到下面的屏幕）。 -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="notification-scrim" class:is-open={panelOpen} data-testid="notification-panel-backdrop" onclick={() => setPanelOpen(false)} bind:this={scrimEl}></div>
{/if}
{#if panelPresent}
  <div
    class="notification-panel"
    data-testid="notification-panel"
    data-open={panelOpen}
    data-phone={$phoneLayout ?? undefined}
    role="dialog"
    aria-label={t(ShellStrings.notificationPanelTitle)}
    tabindex="-1"
    inert={!panelOpen}
    bind:this={panelEl}
  >
    <!-- #192：触屏上（手机与平板）面板顶上有屏内可见的关闭钮：没有 Esc。 -->
    {#if $touchTargets}
      <div class="panel-header">
        <OverlayHeader title={t(ShellStrings.notificationPanelTitle)} onclose={() => setPanelOpen(false)} safeTop={false} testid="notification-panel" />
      </div>
    {/if}
    {#each SECTIONS as section (section.id)}
      {@const sectionItems = itemsOf(section.id)}
      <section class="panel-section" data-testid="notification-section-{section.id}" aria-labelledby="notification-section-title-{section.id}">
        <div class="panel-section-header">
          <!-- 官方：标题与数字同一行，数字黄色（`NotificationSection.cs:85-107`）；「全部清除」靠右（`:78-84`）。标题与按钮文字官方都转大写（`ToUpper()`），这里用 CSS。 -->
          <h2 class="panel-section-title" id="notification-section-title-{section.id}">
            <span>{t(section.title)}</span>
            <span class="panel-section-count" data-testid="notification-section-count-{section.id}">{sectionItems.length}</span>
          </h2>
          <button
            type="button"
            class="panel-clear-all"
            use:hoverClickSounds={{ set: 'default', tag: 'notification-clear-all' }}
            onclick={() => clearSection(section.id)}
            data-testid="notification-clear-all-{section.id}">{t(ShellStrings.notificationClearAll)}</button
          >
        </div>
        <div class="panel-flow">
          {#each sectionItems as item (item.id)}
            <div class="notification-drag">
              {@render card(item, false, 'panel')}
            </div>
          {/each}
        </div>
      </section>
    {/each}
  </div>
{/if}

<style>
  /* 46a：常驻的 live region 外壳。零尺寸、固定定位——不占版面、不进 `#app` 的网格流；`z-index` 必须与托盘原来的 60 相同：
   * `position: fixed` 自己就是一个层叠上下文，里面托盘的 `z-index` 只在它内部比较，外层不写的话托盘会掉到工具栏（50）与设置浮层（40）之下。
   * `pointer-events: none`：外壳从不接收输入（托盘与卡片各自管自己的 `pointer-events`）。 */
  .notification-live {
    position: fixed;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    z-index: 60;
    pointer-events: none;
  }

  .notification-tray {
    position: fixed;
    /* 第三修复轮：官方几何——`Anchor`/`Origin` 都是 `TopRight`，紧贴工具栏底边、贴视口右边缘，
     * `WIDTH = 320`，`Padding(20)`（卡片在 320 宽的框内缩进 20px，见上面 script 块头注释引用的
     * 三处官方常量/行号）。118：`top`、`translate`、`opacity` 由脚本按工具栏位置与托盘开合写（见 script 头注释），这里是静止值。 */
    top: var(--toolbar-height, 2.5rem);
    right: 0;
    z-index: 60;
    /* 49u：尺寸进 `--s1` 缩放链（`main.ts` 写在 `:root` 上，1 官方单位 = `--s1` 个 CSS px；通知层在外层 `ScalingContainer(Everything)` 里，`OsuGame.cs:1184-1193`）：
     * 宽 320（`NotificationOverlay.cs:38`）、内边距 20（`NotificationOverlayToastTray.cs:55`）。1 px 描边不缩。 */
    width: calc(var(--s1) * 320);
    padding: calc(var(--s1) * 20);
    /* 通知区最高不超过视口剩余高度——官方没有这条（`AutoSizeAxes.Y` 无限向下长），但卡片堆多了没有滚动兜底会直接看不见。
     * 118：平时不开滚动（滚动容器会把甩出、转走的卡裁在自己的边框里，官方不裁），卡片总高真的超过这个高度时才打开（`.is-overflowing`，脚本判断）。 */
    max-height: calc(100vh - var(--toolbar-height, 2.5rem));
    overflow: visible;
    pointer-events: none;
  }

  .notification-tray.is-overflowing {
    overflow-x: hidden;
    overflow-y: auto;
  }

  /* 官方 `toastFlow`（`FillFlowContainer`）。`column-reverse` 沿用不变——数组末尾（最新一条）渲染在容器顶端，
   * 对应官方"depth 越高越靠前"排序出的"新通知在上"。转走的卡从 flow 里拿出来（`.is-detached`）钉在原位，所以这里是定位上下文。 */
  .toast-flow {
    position: relative;
    display: flex;
    flex-direction: column-reverse;
  }

  /* 官方 `Notification`：整体透明度与 flow 里的位置（补位 / 转走的 `translate`）。甩出时脚本写 `height`，按 max(0, 1 + X/300) 收缩它在 flow 里占的高度。 */
  .notification-slot {
    flex: none;
    box-sizing: border-box;
  }

  /* `is-detached` 由脚本直接加在元素上（与补位的测量同一拍，不等下一轮渲染），所以用 `:global`。 */
  .notification-slot:global(.is-detached) {
    position: absolute;
    left: 0;
    right: 0;
  }

  /* 官方 `DragContainer`：上下内边距各 3（`Notification.cs:137-141`，两张卡之间因此隔 6），甩出时的位移与旋转绕左上角（`Origin` 缺省 TopLeft）。 */
  .notification-drag {
    padding-block: calc(var(--s1) * 3);
    transform-origin: 0 0;
  }

  .notification-item {
    /* 必须是定位上下文——`.dismiss` 是 `position: absolute`，若这里不设 `position` 它会一路
     * 找到 `.notification-tray`（`position: fixed`）身上去，导致所有卡片的关闭按钮叠在同一个
     * 像素点（发现于视觉验证轮：三条通知只看得到一个 `×`）。 */
    position: relative;
    pointer-events: auto;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: calc(var(--s1) * 4);
    /* 49u：官方一行「图标区 40 | 内容（内边距 10）| 关闭钮」，行最小高 60（`Notification.cs:158-179`）：文字起点 = 40 + 10，三种卡对齐。
     * `overflow: hidden` 让图标区（绝对定位、贴左铺满）的直角跟着卡片的圆角走。 */
    min-height: calc(var(--s1) * 60);
    padding: calc(var(--s1) * 10) calc(var(--s1) * 10) calc(var(--s1) * 10) calc(var(--s1) * 50);
    overflow: hidden;
    background: var(--surface-3);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-md);
    color: var(--text-primary);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    /* 官方 `Notification.OnHover` / `OnHoverLost`（`Notification.cs:223-233`）：悬停时底色
     * `Background3 → Background2`（亮一档），200ms、OutQuint；所有卡片都有，进行中的进度卡也有。 */
    transition: background-color 200ms var(--ease-out-quint, ease-out);
  }

  .notification-item:hover {
    background: var(--surface-4);
  }

  /* 点了会有反应（关闭 / 执行动作）的卡片才给手形光标；进行中的进度卡左键点不关，不假装可点。 */
  .notification-item.is-actionable {
    cursor: pointer;
  }

  /* 46a：环色改读全站令牌 `--focus-ring`（原 `--text-secondary`，是灰；全站现在是一种焦点颜色，见 `app.css`「键盘焦点环」）。
   * 这里仍保留自己的一条（而不是只靠全局默认）：卡片是 `pointer-events: auto` 的浮层，规则就近放着方便读；值与全局默认一致，不会出现双环。 */
  .notification-item:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .is-error {
    border-color: var(--judgement-miss);
  }

  /* 渠道的「Agent 写好的谱面」通知（`accent: 'agent'`）：琥珀边框与琥珀图标区，区别于普通导入的灰底 info 卡。 */
  .is-agent {
    border-color: var(--warning);
  }

  .is-agent .state-cell {
    color: var(--surface-1);
    background: linear-gradient(to bottom, var(--warning-strong), var(--warning));
  }

  /* 图标区（官方 `IconContent`，宽 40，`Notification.cs:170-174`；38h 起进度卡有，49u 起 info / error 卡也有）。贴着卡片左边铺满整个高度（卡片的 `overflow: hidden` 让它的直角跟着圆角走）。
   * info / error 卡的底色是 `Background5`（`SimpleNotification.cs:95`，本仓令牌 `--ov-background5`），图标 16 单位（`:74-80`）。
   * 进度卡的底色是竖直渐变（官方 `ColourInfo.GradientVertical(c, c.Lighten(0.5))`，`ProgressNotification.cs:120,129,136`）：进行中用品牌强调色（官方是蓝，色值自选，`docs/SPEC.md` §0），
   * 取消态转灰（官方 `Color4.Gray`），完成用语义色 success（官方完成通知的 `GreenDark → GreenLight`，`ProgressCompletionNotification.cs:23`）。 */
  .state-cell {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: calc(var(--s1) * 40);
    display: grid;
    place-items: center;
    color: var(--text-primary);
    background: var(--ov-background5);
  }

  .is-progress .state-cell {
    background: linear-gradient(to bottom, var(--success-strong), var(--success));
  }

  .is-ongoing .state-cell {
    background: linear-gradient(to bottom, var(--accent-strong), var(--accent));
  }

  .is-cancelled .state-cell {
    background: linear-gradient(to bottom, var(--surface-5), var(--surface-6));
  }

  /* info / error 卡的图标 16 单位（`SimpleNotification.cs:79`）；进度卡的完成 / 取消图标按官方图标尺寸 22（`loading_spinner_size`，`ProgressNotification.cs:26,145`）。取消态的 ban 淡入 200 ms OutQuint（`:150`）。 */
  .state-icon {
    display: grid;
    place-items: center;
    font-size: calc(var(--s1) * 16);
  }

  .is-progress .state-icon {
    font-size: calc(var(--s1) * 22);
  }

  .is-cancelled .state-icon {
    animation: state-icon-in 200ms var(--ease-out-quint, ease-out) both;
  }

  @keyframes state-icon-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  /* 10b-2c 裁定 4：正文只在这一处用 balance（去掉行首「——」与末行孤字）。全局 pretty（app.css:1829）对这张卡不起作用。 */
  .message {
    margin: 0;
    font-size: calc(var(--s1) * 14); /* `SimpleNotification.cs:83` 字号 14 */
    padding-right: calc(var(--s1) * 24); /* 给右上角的关闭钮让位 */
    position: relative;
    text-wrap: balance;
  }

  .progress-track {
    height: calc(var(--s1) * 4);
    border-radius: var(--radius-pill);
    background: var(--surface-5);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--text-primary);
    transition: width var(--duration-fast, 300ms) var(--ease-out-cubic, ease);
  }

  /* 取消态的进度条转灰、停在最后的进度上（官方 `progressBar.Active = false`，`ProgressNotification.cs:154`，`:312` 100 ms 淡到 `Gray(0.5)`）。 */
  .is-cancelled .progress-fill {
    background: var(--text-muted);
    transition: width var(--duration-fast, 300ms) var(--ease-out-cubic, ease), background-color 100ms linear;
  }

  .dismiss {
    position: absolute;
    top: calc(var(--s1) * 8);
    right: calc(var(--s1) * 8);
    width: calc(var(--s1) * 20);
    height: calc(var(--s1) * 20);
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    line-height: 1;
    font-size: calc(var(--s1) * 16);
  }

  .dismiss:hover {
    color: var(--text-primary);
  }

  /* 46f（视觉循环第一轮）：对勾比 16px 的字号略大（1.2em），与 20px 的圆钮之间留出呼吸。 */
  .dismiss-icon {
    display: inline-block;
    font-size: 1.2em;
  }

  /* 118：进场加亮层（官方 `initialFlash`，白 0.8、`BlendingParameters.Additive`）：`plus-lighter` 是加色混合。静止时透明，只有新卡进场时脚本把它从 1 淡到 0。 */
  .initial-flash {
    position: absolute;
    inset: 0;
    background: rgb(255 255 255 / 0.8);
    mix-blend-mode: plus-lighter;
    opacity: 0;
    pointer-events: none;
  }

  /* #76：通知面板（官方 `NotificationOverlay`，`NotificationOverlay.cs:38-127`）。宽 320、整块贴视口右边缘、顶边跟着工具栏（同托盘，`followToolbarTop`）、一路到底；
   * 底色 `Background4`（`:103`，本仓令牌 `--ov-background4`），边缘一圈半径 10 的阴影（`:91-97`）。位移与透明度由脚本写（`PopIn` / `PopOut`），这里是静止值。
   * 面板自己的滚动：官方是一个 `OsuScrollContainer`（`:105-110`）。 */
  .notification-panel {
    position: fixed;
    top: var(--toolbar-height, 2.5rem);
    right: 0;
    bottom: 0;
    z-index: 60;
    box-sizing: border-box;
    width: calc(var(--s1) * 320);
    overflow-x: hidden;
    overflow-y: auto;
    background: var(--ov-background4);
    color: var(--text-primary);
    box-shadow: 0 0 calc(var(--s1) * 10) rgb(0 0 0 / 0.4);
  }

  /* 面板是脚本里拿焦点的容器（Esc 的落点），不是一个控件：不画焦点环。 */
  .notification-panel:focus {
    outline: none;
  }

  /* 官方分区内边距：上 10、下 5、左右各 20（`NotificationSection.cs:62-68`）。 */
  .panel-section {
    padding: calc(var(--s1) * 10) calc(var(--s1) * 20) calc(var(--s1) * 5);
  }

  .panel-section-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    margin-bottom: calc(var(--s1) * 5);
  }

  /* 标题与数字同一行，间距 5，粗体、转大写；数字取黄（官方 `colours.Yellow`，`NotificationSection.cs:85-107`）。 */
  .panel-section-title {
    display: flex;
    gap: calc(var(--s1) * 5);
    margin: 0;
    font-size: calc(var(--s1) * 16);
    font-weight: 700;
    text-transform: uppercase;
  }

  .panel-section-count {
    color: var(--warning);
  }

  /* 「全部清除」：官方是一个只有文字的可点容器（`ClearAllButton`，`:146-165`），靠右、转大写。 */
  .panel-clear-all {
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-secondary);
    font: inherit;
    font-size: calc(var(--s1) * 16);
    text-transform: uppercase;
    cursor: pointer;
  }

  .panel-clear-all:hover {
    color: var(--text-primary);
  }

  .panel-flow {
    display: flex;
    flex-direction: column;
  }

  /* ---- #192：手机横幅（手机版式下的托盘）---- */
  .notification-live[data-phone] {
    z-index: var(--layer-toast);
  }

  .notification-live[data-phone] .notification-tray {
    left: calc(var(--safe-left) + 8px);
    right: calc(var(--safe-right) + 8px);
    width: auto;
    padding: 0;
    max-height: none;
  }

  /* 横屏手机：横幅靠右、宽 400 px，不横跨整个画面。 */
  .notification-live[data-phone='landscape'] .notification-tray {
    left: auto;
    width: min(400px, calc(100vw - var(--safe-left) - var(--safe-right) - 16px));
  }

  /* 离场中的横幅（`inert`）不挡点按：Chromium 里点在 inert 元素上的一下不会落到它下面，刚上划收起一张、马上点下一张的 × 会被吃掉。 */
  .notification-live[data-phone] .notification-slot[data-leaving] {
    pointer-events: none;
  }

  /* 第三张起不露出（仍在托盘里，到期照常转进面板）。 */
  .notification-slot.is-overflow {
    display: none;
  }

  .notification-live[data-phone] .notification-drag {
    padding-block: 3px;
  }

  /* 横幅：直角、底色压实一档、左边 40 px 的图标区、右边 44 px 的 ×；正文 14 px、最多两行。上划交给脚本（`touch-action: none`）。 */
  .notification-live[data-phone] .notification-item {
    min-height: 52px;
    padding: 6px 44px 6px 52px;
    border-radius: 0;
    background: var(--surface-2);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.45);
    touch-action: none;
  }

  .notification-live[data-phone] .message {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  :is(.notification-live, .notification-panel)[data-phone] .message {
    padding-right: 0;
    font-size: 14px;
    line-height: 1.35;
  }

  :is(.notification-live, .notification-panel)[data-phone] .state-cell {
    width: 40px;
  }

  :is(.notification-live, .notification-panel)[data-phone] .state-icon {
    font-size: 16px;
  }

  :is(.notification-live, .notification-panel)[data-phone] .dismiss {
    top: 50%;
    right: 0;
    width: 44px;
    height: 44px;
    border-radius: 0;
    font-size: 16px;
    translate: 0 -50%;
  }

  .notification-panel[data-phone] .notification-item {
    min-height: 52px;
    padding: 6px 44px 6px 52px;
    border-radius: 0;
  }

  /* ---- #192：触屏的面板顶栏，手机上的面板与遮罩 ---- */
  .panel-header {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--ov-background4);
  }

  .notification-panel[data-phone] {
    left: 0;
    right: 0;
    bottom: auto;
    width: auto;
    max-height: 78dvh;
    padding: 0 var(--safe-right) 8px var(--safe-left);
    border-bottom: 1px solid var(--border-default);
  }

  .notification-panel[data-phone] .panel-section {
    padding: 10px 16px 4px;
  }

  .notification-panel[data-phone] .panel-section-header {
    align-items: center;
    min-height: 44px;
    margin-bottom: 0;
  }

  .notification-panel[data-phone] .panel-section-title {
    font-size: 14px;
  }

  .notification-panel[data-phone] .panel-clear-all {
    min-height: 44px;
    padding: 0 4px;
    font-size: 13px;
  }

  .notification-scrim {
    position: fixed;
    inset: 0;
    top: var(--toolbar-height);
    z-index: 60;
    background: color-mix(in srgb, var(--surface-0) 55%, transparent);
    opacity: 0;
    transition: opacity 300ms var(--ease-out-quint);
  }

  .notification-scrim.is-open {
    opacity: 1;
  }

  .notification-scrim:not(.is-open) {
    pointer-events: none;
  }
</style>
