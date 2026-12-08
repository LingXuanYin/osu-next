<script lang="ts">
  // 选歌页详情区「排行榜」标签的内容：官方 `BeatmapLeaderboardWedge` + `BeatmapLeaderboardScore` 的本地化版本。
  //
  // 29 号票定语义（排序 Date/Score、无 Local/Global/Country/Friend scope）；30 号票起点卡片 = 打开成绩详情页
  // （官方 `BeatmapLeaderboardScore.cs:44` 的点击是 `PresentScore`；重放从详情页的「回放」进）；
  // 43p（DEBTS D80）定外观：斜切滚动列表 + 成绩卡 + 进场/占位/读取中状态。版式数字与响应阈值的官方出处
  // 在 `leaderboardCardLayout.ts` 头注释；逐项「做 / 不做 + 理由」的规则表在
  // `.scratch/rebuild/lane-reports-2026-10-01/43p-evidence/official-rules.md`，这里只记结构性的几条：
  //
  //   · 列表本身斜切（官方 `BeatmapLeaderboardWedge.cs:116`，因子 0.2），卡片自己不再斜切（`:331`），
  //     文字块各自反向斜切保持直立（`BeatmapLeaderboardScore.cs:203-453` 的 `Shear = -OsuGame.SHEAR`）。
  //   · 在线字段（头像、国旗、战队旗、用户名）本地没有数据：整块省略，不留空位，不造数据。个人最佳栏
  //     （`:132-180`）本地永远不出现——`LeaderboardManager.cs:198` 对本地范围的 `userScore` 恒传 `null`。
  //   · 确认框 `ConfirmDialog` 是 `position: fixed`，所以它**不在**任何带 transform / mask 的祖先里：
  //     斜切、遮罩、进场动画全部落在 `.lb-wedge` 内部，`ConfirmDialog` 与它是兄弟。
  //
  // 43r（DEBTS D163）：成绩卡的右键菜单，官方 `BeatmapLeaderboardScore.cs:614-641`——套用这条成绩的 mods / 观看回放 / 删除这一条（带确认）。
  //   菜单本身是 `src/shell/ContextMenu.svelte`（43v 复用），菜单项的规则在 `scoreContextMenu.ts`，逐项出处与不做的两项（Copy link、Export）
  //   的依据在 `.scratch/rebuild/lane-reports-2026-10-01/43r-evidence/official-rules.md`。触发区域（`.lb-slot`）打 `data-has-context-menu`：
  //   选歌页的右键绝对滚动据此让路（官方 `Carousel.ScrollContainer.cs:193-205`）。30 号票起点卡片是打开详情页（官方 `PresentScore`），菜单里的「观看回放」直接进回放（官方同一条菜单项走 `ScorePresentType.Gameplay`）；两条路径不同。
  //
  // #50 D2：官方榜（范围「全球」）。调用方传 `online`（状态机 `src/online/onlineLeaderboard.ts`）与映射好的卡片记录：
  //   · 各态照官方占位（`BeatmapLeaderboardWedge.cs:507-543`）：未登录 = 可点的登录占位（`LoginPlaceholder`，点了开登录浮层）、谱面不可用、要 supporter、
  //     取不到（官方是可点的「重新获取」，本站不自动重试也不给重试钮：再选一次谱面才重取）、空榜；读取中同本地榜（250 ms 之后出指示）。
  //   · 卡片照本地榜的结构，补上官方在线字段：头像、用户名（`BeatmapLeaderboardScore.cs:203-260`），名次取服务器顺序；自己的成绩高亮（`Wedge.cs:303-304`）。
  //   · 「个人最好」（`Wedge.cs:132-180,363-381`）：服务器给了 `user_score` 就在楔形底部单独一栏，标题带名次与总数。
  //   · 官方成绩没有本地文件：右键菜单只有「Use these mods」（`scoreContextMenu.ts`），点卡打开详情页（无回放，`scoreDetail.ts` 的 `onlineScore`）。
  //   · 排序固定按分数（官方在线范围把排序下拉锁在 Score，`BeatmapDetailsArea.Header.cs:134-139`），不在这里重排。
  // 列哪些成绩（同 md5、同模式，官方 `LeaderboardManager.cs:74-81`）由调用方用 `scoresOfDifficulty.ts` 求好传进来。
  // 清空本地成绩的入口是难度面板右键菜单与 Options 弹层（`SoloSongSelect.cs:88-91`），由选歌页持有。
  import { untrack } from 'svelte'
  // 44 E5：榜单进场的 swish（`BeatmapLeaderboardWedge.cs:315-358`）与成绩卡的悬停加点击音（官方 `BeatmapLeaderboardScore : OsuClickableContainer`）。
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { createSongSelectSounds, swishDelayMs } from '../screens/songSelectSounds.ts'
  import type { StoredScoreRecord } from './types.ts'
  import { sortScores, type ScoreSortMode } from './scoreSort.ts'
  import { computeRankDisplay, scoreRankName, type RankDisplay } from '../screens/resultsRank.ts'
  import { adjustRankForSilverMods, hasSilverRankMod } from '../scoring/rank.ts'
  import ConfirmDialog from './ConfirmDialog.svelte'
  import ContextMenu from '../shell/ContextMenu.svelte'
  import Dropdown from '../shell/Dropdown.svelte'
  import { copyableMods, scoreMenuEntries } from './scoreContextMenu.ts'
  // 16b：读取指示迁到共享组件（同一份契约只留一份）；盒子边长仍是官方 `LoadingLayer.cs:87` 的公式，单位是本楔形的 `--u`。
  import LoadingSpinner, { boxSizeCss } from '../shell/LoadingSpinner.svelte'
  import { EXIT_DURATION_MS, LOADING_SHOW_DELAY_MS, bottomFadeActive, bottomPaddingUnits, cardDisplayMode, cardWidthUnits, exitDelayMs, leaderboardCssVars, type CardDisplayMode } from './leaderboardCardLayout.ts'
  import { formatAbsoluteDateTime, formatShortRelativeTime } from './scoreTimeLabel.ts'
  import { currentLanguage, prefer24HourTime, t } from '../i18n/index.ts'
  import { htmlLangOf } from '../i18n/languages.ts'
  import { ScoresStrings } from '../i18n/strings/scores.ts'
  import { formatAccuracy, formatRank } from '../scoring/formatUtils.ts'
  import FixedWidthText from '../shell/FixedWidthText.svelte'
  import { NEVER_FIXED_WIDTH_X_SUFFIX } from '../shell/fixedWidth.ts'
  import OsuAvatar from '../shell/OsuAvatar.svelte'
  import SkinRankBadge from './SkinRankBadge.svelte'
  import { isOnlineRecord, type LeaderboardRecord, type OnlineBoardView } from '../online/onlineLeaderboard.ts'

  interface Props {
    /** 要列出的成绩（本地榜未排序，排序在这里做；官方榜按服务器顺序原样列）。 */
    scores: LeaderboardRecord[]
    /** 点一张卡：打开这条成绩的详情页。 */
    onOpen: (record: LeaderboardRecord) => void
    /** 43r：右键菜单「观看回放」：直接重放这一条（不经详情页）。 */
    onWatch: (record: StoredScoreRecord) => void
    /** 43r：右键菜单「套用这些 mods」。参数是这条成绩在当前模式下可复制的 mod 缩写（顺序同成绩里的顺序，已去掉 System 类与当前模式面板里没有的）；
     *  官方 `SelectedMods.Value = copyableMods`（`BeatmapLeaderboardScore.cs:624`）：整体替换选歌页当前选中的 mods。 */
    onUseMods: (acronyms: string[]) => void
    /** 43r：右键菜单「删除」确认后调用，只删这一条。 */
    onDeleteScore: (record: StoredScoreRecord) => void
    /** 43d R3：排序控件的宿主由调用方决定。选歌页把官方那组 `leaderboardControls`
     *  （`BeatmapDetailsArea.Header.cs:64-102`）搬到标签所在的那一行右侧，所以它传 `false`
     *  并把 `sortMode` 单向传入；不传时组件自己渲染那一行（本组件在别处单独用时尺寸/行为不变）。 */
    showSortControl?: boolean
    sortMode?: ScoreSortMode
    /** 43p：本机成绩还在读取。官方 `LeaderboardState.Retrieving`（`BeatmapLeaderboardWedge.cs:238,419-437`）：
     *  读取期间既不显示列表也不显示「没有成绩」占位，250 ms 之后才出读取指示。只在「还没有任何可显示的成绩」时生效。 */
    loading?: boolean
    /** 43p（N5）：这份难度的满连击——官方 `Score.GetMaximumAchievableCombo()`（`BeatmapLeaderboardScore.cs:327-328`）。
     *  调用方按谱面现算（`scoreMaxCombo.ts`）；`undefined` 表示还没算出来（或算不出来），此时**不点亮**任何一张卡。 */
    maxCombo?: number
    /** #50 D2：官方榜。不传 / null 是本地榜。 */
    online?: OnlineBoardView | null
    /** #50 D2：登录占位被点（打开登录浮层）。 */
    onSignIn?: () => void
  }
  let {
    scores,
    onOpen,
    onWatch,
    onUseMods,
    onDeleteScore,
    showSortControl = true,
    sortMode = $bindable<ScoreSortMode>('score'),
    loading = false,
    maxCombo = undefined,
    online = null,
    onSignIn = () => {},
  }: Props = $props()

  // 29-fix：官方 `OsuConfigManager.cs:45`
  // `SetDefault(OsuSetting.BeatmapLeaderboardSortMode, LeaderboardSortMode.Score)`——默认排序是
  // 按分数，不是按日期（票面所依据的草稿写的是按日期，leader 裁定按官方改，这是行为默认值不是版式）。
  // 43d R3：这里的默认值只在调用方不绑定 `sortMode` 时生效；选歌页绑定后由它持有（会话内保持）。

  // 33 段 B：选项文字用 getter，每次读都按当前语言（下拉在 `$derived` 里读它，切语言后跟着变）。
  const SCORE_SORT_OPTIONS: readonly { value: ScoreSortMode; readonly label: string }[] = [
    {
      value: 'date',
      get label() {
        return t(ScoresStrings.sortDate)
      },
    },
    {
      value: 'score',
      get label() {
        return t(ScoresStrings.sortScore)
      },
    },
  ]
  // 33 段 B：数字的千分位跟界面语言走（`toLocaleString()` 不带区域会跟系统区域走，德语区域的浏览器上 1.234.567）。
  const numberLocale = $derived(htmlLangOf(currentLanguage()))
  const sortedAll = $derived(online ? scores : sortScores(scores, sortMode))
  const hasAny = $derived(sortedAll.length > 0)
  const retrieving = $derived(online ? online.state.kind === 'retrieving' : loading && !hasAny)
  /** #50 D2：官方榜不出列表时的占位种类（`retrieving` 与空榜另算）。 */
  const onlinePlaceholder = $derived(
    online && (online.state.kind === 'notLoggedIn' || online.state.kind === 'beatmapUnavailable' || online.state.kind === 'notSupporter' || online.state.kind === 'unavailable')
      ? online.state.kind
      : null,
  )
  const viewState = $derived(retrieving ? 'retrieving' : onlinePlaceholder !== null ? onlinePlaceholder : hasAny ? 'list' : 'empty')
  const personalBest = $derived(online && online.state.kind === 'list' ? online.personalBest : null)

  /** 43p：官方 `RefetchScores` → `SetScores` 每次都把整张列表清掉再重新进场（`BeatmapLeaderboardWedge.cs:228-264,285-383`）。
   *  这里内容或顺序一变（换排序、切 Selected Mods、删掉成绩、新成绩进来）就换一个 key，卡片整体重建、进场动画重放；
   *  内容与顺序都没变时 key 不变，不会无故重放。 */
  const listKey = $derived(`${online ? 'online' : sortMode}|${sortedAll.map((r) => r.id).join(',')}`)

  // ---- 43r：成绩卡的右键菜单与「删除这一条」的确认 ----
  // `menuRecord` 在菜单收起后保留（淡出期间还要渲染同样的项），`menuOpen` 才是开关。
  let menuOpen = $state(false)
  let menuRecord = $state<LeaderboardRecord | null>(null)
  let menuPoint = $state({ x: 0, y: 0 })
  /** 138：被右键的那一槽（`.lb-slot`）。菜单跟着它走、滚动不收起（官方 framework `ContextMenuContainer.cs:107-131`，120 / B-12 对轮播面板已是这样）；
   *  它被摘掉（成绩删除、列表重建）即「目标不在场」，菜单收起（`:113-117`）。 */
  let menuAnchor: HTMLElement | null = null
  function menuTargetElement(): Element | null {
    const el = menuAnchor
    return el && el.isConnected ? el : null
  }
  const menuItems = $derived(menuRecord ? scoreMenuEntries({ copyable: copyableMods(menuRecord.mods, menuRecord.mode), local: !isOnlineRecord(menuRecord) }) : [])

  function openScoreMenu(event: MouseEvent, record: LeaderboardRecord): void {
    event.preventDefault()
    // 官方成绩没有可复制的 mod 时菜单是空的：官方空菜单不弹（framework `ContextMenuContainer` 只在有项时显示）。
    if (isOnlineRecord(record) && copyableMods(record.mods, record.mode).length === 0) return
    menuRecord = record
    menuPoint = { x: event.clientX, y: event.clientY }
    menuAnchor = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    menuOpen = true
  }

  function onMenuSelect(id: string): void {
    const record = menuRecord
    if (!record) return
    if (id === 'use-mods') onUseMods(copyableMods(record.mods, record.mode))
    else if (id === 'watch-replay') onWatch(record)
    else if (id === 'delete') deleteTarget = record
  }

  let deleteTarget = $state<StoredScoreRecord | null>(null)
  /** 确认框关掉之后的焦点：取消 ⇒ 回到那张卡（还在的话）；确认 ⇒ 卡已经没了，落在面板本身（`.lb-wedge`，`tabindex="-1"`）。
   *  本面板里没有范围切换按钮（29 号票定的「无 Local/Global/Country/Friend scope」，选歌页的「本地」是静态文字），所以备用控件是面板本身。 */
  let deleteFocusId = ''
  function returnFocusAfterDelete(confirmed: boolean): void {
    const card = confirmed || !wedgeEl ? null : Array.from(wedgeEl.querySelectorAll<HTMLElement>('.lb-card[data-score-id]')).find((el) => el.dataset.scoreId === deleteFocusId)
    if (card?.isConnected) card.focus()
    else wedgeEl?.focus()
  }
  $effect(() => {
    if (deleteTarget) deleteFocusId = deleteTarget.id
  })

  const cssVars = leaderboardCssVars()

  // ---- 相对时间：官方 `DrawableDate` 会自己刷新；这里半分钟重算一次，组件卸载即停 ----
  let now = $state(Date.now())
  $effect(() => {
    const id = setInterval(() => {
      now = Date.now()
    }, 30_000)
    return () => clearInterval(id)
  })

  // ---- 读取中：250 ms 之后才显示指示（`BeatmapLeaderboardWedge.cs:429`），期间读完就一次都不闪 ----
  let showSpinner = $state(false)
  $effect(() => {
    if (!retrieving) {
      showSpinner = false
      return
    }
    const id = setTimeout(() => {
      showSpinner = true
    }, LOADING_SHOW_DELAY_MS)
    return () => clearTimeout(id)
  })

  // ---- 四档响应：官方按**卡片自身宽度**分档（`BeatmapLeaderboardScore.cs:596-608`）。卡片宽 = 列表宽 − 左内边距 80，
  // 单位取宿主的 `--ss-u`（选歌页下发；组件单独使用、没有这个变量时按 1px）。ResizeObserver 之外
  // 先同步量一次，避免首帧用错档。----
  let wedgeEl = $state<HTMLDivElement | null>(null)
  let listWidthPx = $state(Number.NaN)
  let uPx = $state(1)
  /** 宿主给列表左侧留的屏幕边距（单位）：斜切把越靠下的卡向左推，推出宿主左缘的部分会被裁掉，所以它也算进下边距的反算。 */
  let edgeUnits = $state(0)
  const mode: CardDisplayMode = $derived.by(() => {
    const width = cardWidthUnits(listWidthPx, uPx)
    return Number.isNaN(width) ? 'regular' : cardDisplayMode(width)
  })
  $effect(() => {
    const el = wedgeEl
    if (!el) return
    const measure = (): void => {
      listWidthPx = el.getBoundingClientRect().width
      const parsed = Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-u'))
      uPx = Number.isFinite(parsed) && parsed > 0 ? parsed : 1
      const edge = Number.parseFloat(getComputedStyle(el).getPropertyValue('--ss-edge'))
      edgeUnits = Number.isFinite(edge) && edge > 0 ? edge / uPx : 0
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  })

  // ---- 顶 / 底渐隐：官方 `BeatmapLeaderboardWedge.cs:455-503`（`UpdateAfterChildren`）每帧给越过视口上 / 下沿的卡片按位置做渐变
  // 透明度。这里是视口遮罩近似，几何与取值的推导在 `leaderboardCardLayout.ts`「顶 / 底渐隐」一节；
  // 顶部：滚动量 > 0 就渐隐；底部：最后一张卡的下沿到达或越过视口下沿（`:471`）就渐隐，滚到底落进留白时关闭。 ----
  let scrollEl = $state<HTMLDivElement | null>(null)
  let scrollTopPx = $state(0)
  let viewportPx = $state(0)
  function syncScroll(): void {
    scrollTopPx = scrollEl?.scrollTop ?? 0
    viewportPx = scrollEl?.clientHeight ?? 0
  }
  const scrolled = $derived(scrollTopPx > 0)
  const bottomPad = $derived(bottomPaddingUnits(viewportPx / uPx, edgeUnits))
  const moreBelow = $derived(bottomFadeActive(scrollTopPx / uPx, viewportPx / uPx, sortedAll.length))
  $effect(() => {
    // 列表没了（切到占位 / 读取中）就复位：下一次出现的是一个新的滚动节点，从 0 开始。
    const el = scrollEl
    if (!el) {
      scrollTopPx = 0
      viewportPx = 0
      return
    }
    syncScroll()
    const observer = new ResizeObserver(syncScroll)
    observer.observe(el)
    return () => observer.disconnect()
  })
  $effect(() => {
    // 内容或顺序一变，卡片数量 / 滚动范围可能变（`scrollTop` 被夹回去时不保证有 scroll 事件），下一帧重读一次。
    void listKey
    queueMicrotask(syncScroll)
  })

  // ---- 44 E5：进场 swish。官方每次 `SetScores` 整块重放进场动画，对进场时顶边在视口之内的卡，各在自己的进场延迟（200 + 30 × 序号 ms，序号数的是全部卡）响一声（`:341-358`）；
  // 列表被换掉时尚未响的全部取消（`clearScores()` 取消 `scoreSfxDelegates`，`:384-408`）。内容或顺序变了（`listKey`）就是一次新的进场，面板卸载同理。
  const sounds = createSongSelectSounds(uiSounds)
  $effect(() => {
    void listKey
    const scroller = scrollEl
    if (!hasAny || !scroller) return
    const bottom = scroller.getBoundingClientRect().bottom
    const timers: ReturnType<typeof setTimeout>[] = []
    scroller.querySelectorAll<HTMLElement>('.lb-slot').forEach((slot, index) => {
      if (slot.getBoundingClientRect().top >= bottom) return
      timers.push(setTimeout(() => sounds.leaderboardSwish(), swishDelayMs(index)))
    })
    return () => timers.forEach((timer) => clearTimeout(timer))
  })

  // ---- 退场残影：官方 `clearScores()`（`BeatmapLeaderboardWedge.cs:384-408`）。列表被整块换掉（换排序、切 Selected Mods、
  // 删掉成绩、新成绩进来）或整块消失（变成「没有成绩」占位）时，视口内的旧卡 `MoveToX(-10, 120, Out)` + `FadeOut(120, Out)`，
  // 视口内的卡之间每张 +20 ms（`:395-402`；滚在下面时只从可见的那一张起算，所以只复制视口内的卡）。
  // 做法：在 DOM 被替换之前（`$effect.pre`）把视口内的 `.lb-slot` 复制进 `.lb-ghosts`，去掉所有 `data-testid` / `title` /
  // `role` / `tabindex`，所以既不会被「成绩卡」选择器数到，也不能点；动画跑完（或兜底定时器到点）就移除。 ----
  let ghostHost = $state<HTMLDivElement | null>(null)
  const ghostTimers = new Set<ReturnType<typeof setTimeout>>()
  let lastListKey = ''
  $effect.pre(() => {
    const key = hasAny ? listKey : ''
    if (lastListKey !== '' && key !== lastListKey) untrack(spawnExitGhosts)
    lastListKey = key
  })
  function spawnExitGhosts(): void {
    const host = ghostHost
    const scroller = scrollEl
    const wedge = wedgeEl
    if (!host || !scroller || !wedge) return
    // 位置用矩形而不是 offsetTop / offsetLeft：后者是取整的，副本会在换列表的那一帧相对旧卡错开最多半个像素。
    // 纵向不受斜切影响（斜切只改 x），所以包围盒的 top / bottom 就是布局位置；横向所有槽的局部 x 都是列表的左内边距。
    const wedgeRect = wedge.getBoundingClientRect()
    const scrollRect = scroller.getBoundingClientRect()
    host.style.top = `${scrollRect.top - wedgeRect.top}px`
    host.style.width = getComputedStyle(scroller).width
    host.style.height = `${scroller.clientHeight}px`
    let visibleIndex = 0
    for (const slot of scroller.querySelectorAll<HTMLElement>('.lb-slot')) {
      const slotRect = slot.getBoundingClientRect()
      if (slotRect.top >= scrollRect.bottom || slotRect.bottom <= scrollRect.top) continue
      const top = slotRect.top - scrollRect.top
      const ghost = slot.cloneNode(true) as HTMLElement
      for (const el of [ghost, ...ghost.querySelectorAll<HTMLElement>('*')]) {
        for (const name of ['data-testid', 'data-has-context-menu', 'data-score-id', 'title', 'role', 'tabindex', 'id']) el.removeAttribute(name)
      }
      ghost.classList.add('lb-ghost')
      ghost.setAttribute('aria-hidden', 'true')
      ghost.dataset.exiting = 'true'
      ghost.style.top = `${top}px`
      ghost.style.left = getComputedStyle(slot.parentElement!).paddingLeft
      ghost.style.width = getComputedStyle(slot).width
      ghost.style.setProperty('--lb-ghost-delay', `${exitDelayMs(visibleIndex)}ms`)
      host.append(ghost)
      const timer = setTimeout(() => {
        ghost.remove()
        ghostTimers.delete(timer)
      }, EXIT_DURATION_MS + exitDelayMs(visibleIndex) + 100)
      ghostTimers.add(timer)
      visibleIndex += 1
    }
  }
  $effect(() => () => {
    for (const timer of ghostTimers) clearTimeout(timer)
    ghostTimers.clear()
  })

  function rankDisplayFor(record: LeaderboardRecord): RankDisplay {
    const hasHiddenOrFlashlight = hasSilverRankMod(record.mods)
    // 本模块只保存通过（未失败）的一局（见 `App.svelte` `handleFinish` 的落库门槛），
    // `hasFailed` 恒为 false——不重新引入一个"失败但仍然是排行榜条目"的分支。
    return computeRankDisplay(record.rank, false, hasHiddenOrFlashlight)
  }

  function handleCardKeydown(event: KeyboardEvent, record: LeaderboardRecord): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onOpen(record)
    }
  }
</script>

{#snippet cardBody(record: LeaderboardRecord, index: number)}
  {@const rankDisplay = rankDisplayFor(record)}
  {@const position = record.online?.position ?? index + 1}
  {@const rankText = `#${formatRank(position)}`}
  <span class="lb-card-hover" aria-hidden="true"></span>
  <!-- 排名列（`BeatmapLeaderboardScore.cs:162-181` 的 `rankLabelStandalone`）：#名次，列表位置，不是在线排名。
       `>= 1000` 时工具提示给完整数字（官方 `RankLabel` 的 `TooltipText = $"#{rank:N0}"`，`:719-720`）。 -->
  <div class="lb-rank-col">
    <span class="lb-upright lb-rank" data-testid="score-position" data-len={rankText.length} title={position >= 1000 ? `#${position.toLocaleString('en-US')}` : undefined}>{rankText}</span>
  </div>
  <!-- 中间的暗底条（`:182-340` 的 `centreContent`）：日期、COMBO / ACCURACY。官方这里还有头像、国旗、
       战队旗、用户名，本地没有数据，整块省略。 -->
  <div class="lb-centre">
    {#if record.online}
      <!-- #50 D2：官方在线字段（`BeatmapLeaderboardScore.cs:203-260`）：头像（圆角方块）+ 用户名在上、日期在下。国旗、战队旗不做（没有国旗素材，战队不在授权范围）。 -->
      <span class="lb-avatar lb-upright" aria-hidden="true"><OsuAvatar url={record.online.avatarUrl} /></span>
    {/if}
    <div class="lb-meta lb-upright">
      {#if record.online}<span class="lb-username" data-testid="score-username">{record.online.username}</span>{/if}
      <span class="lb-date" data-testid="score-date">{formatShortRelativeTime(record.playedAt, now)}</span>
    </div>
    <div class="lb-stats lb-upright">
      <div class="lb-stat lb-stat-combo">
        <span class="lb-stat-name">{t(ScoresStrings.statCombo)}</span>
        <span class="lb-stat-value" class:is-perfect={maxCombo !== undefined && record.highestCombo === maxCombo} data-testid="score-combo"><FixedWidthText text={`${record.highestCombo}x`} exclude={NEVER_FIXED_WIDTH_X_SUFFIX} /></span>
      </div>
      <div class="lb-stat lb-stat-accuracy">
        <span class="lb-stat-name">{t(ScoresStrings.statAccuracy)}</span>
        <span class="lb-stat-value" class:is-perfect={record.accuracy === 1} data-testid="score-accuracy"><FixedWidthText text={formatAccuracy(record.accuracy)} /></span>
      </div>
    </div>
  </div>
  <!-- 右侧（`:341-462` 的 `rightContent`）：评级色渐变、35 宽的评级色列与评级字母、总分与 mods。 -->
  <div class="lb-right">
    <div class="lb-right-glow"></div>
    <div class="lb-grade">
      <!-- #198：「对齐 stable」的导入皮肤带 `ranking-{评级}-small` 时换成它（`SkinRankBadge`），没有就是本仓的评级字母。 -->
      <SkinRankBadge rank={adjustRankForSilverMods(record.rank, hasSilverRankMod(record.mods))} class="lb-grade-skin"
        ><span class="lb-upright lb-grade-letter" data-testid="score-rank" data-rank={scoreRankName(adjustRankForSilverMods(record.rank, hasSilverRankMod(record.mods)))}>{rankDisplay.text}</span></SkinRankBadge
      >
    </div>
    <div class="lb-score-box">
      <div class="lb-score-flow">
        <span class="lb-upright lb-score" data-testid="score-total"><FixedWidthText text={Math.round(record.totalScore).toLocaleString(numberLocale)} /></span>
        {#if record.mods.length > 0}
          <div class="lb-upright lb-mods">
            {#each record.mods as mod (mod)}
              <span class="lb-mod" data-testid="score-mod">{mod}</span>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/snippet}

{#snippet infoIcon()}
  <svg class="lb-empty-icon" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <rect x="11" y="6" width="2" height="8" rx="1" />
    <circle cx="12" cy="17.5" r="1.3" />
  </svg>
{/snippet}

{#if showSortControl && hasAny}
  <div class="lb-sort-row">
    <div class="lb-sort-label">
      <!-- 46i：官方是斜切下拉（`BeatmapDetailsArea.Header.cs:85` 的 `ShearedDropdown<LeaderboardSortMode>(SongSelectStrings.Sort)`），左侧标签块写「排序」。 -->
      <Dropdown variant="sheared" caption={t(ScoresStrings.sortCaption)} label={t(ScoresStrings.sortLabel)} testid="score-sort" unit="var(--ss-u, 1px)" value={sortMode} options={SCORE_SORT_OPTIONS} onchange={(mode) => (sortMode = mode)} />
    </div>
  </div>
{/if}

<div class="lb-wedge" data-testid="score-wedge" data-state={viewState} data-mode={mode} style={cssVars} tabindex="-1" bind:this={wedgeEl}>
  <!-- 退场的旧卡：官方 `clearScores()`（`BeatmapLeaderboardWedge.cs:384-408`）在列表被整块换掉时，让旧卡
       `MoveToX(-10, 120, Out)` + `FadeOut(120, Out)` 再 `Expire()`，新卡随后进场。这里把旧卡的 DOM 复制进
       这一层：不参与任何测试计数（无 `data-testid`、`aria-hidden`、带 `data-exiting`），也不接收指针事件。
       位置与滚动位置一起冻结，所以它只是"留在原处的残影"。 -->
        <div class="lb-ghosts" aria-hidden="true" bind:this={ghostHost}></div>
  {#if retrieving}
    <!-- Retrieving：官方没有占位（`BeatmapLeaderboardWedge.cs:536-537` 返回 null），只有 250 ms 之后的读取指示。 -->
    <div class="lb-retrieving" data-testid="score-retrieving" aria-busy="true">
      {#if showSpinner}
        <LoadingSpinner testid="score-loading" label={t(online ? ScoresStrings.onlineRetrieving : ScoresStrings.retrieving)} size={boxSizeCss('var(--u)')} />
      {/if}
    </div>
  {:else if onlinePlaceholder === 'notLoggedIn'}
    <!-- #50 D2：官方 `LoginPlaceholder`（`Online/Placeholders/LoginPlaceholder.cs`，`ClickablePlaceholder` + 锁图标）：点了打开登录浮层。 -->
    <button type="button" class="lb-empty lb-empty-action" data-testid="score-online-sign-in" data-online-state="notLoggedIn" onclick={onSignIn} use:hoverClickSounds={{ tag: 'leaderboard-sign-in' }}>
      <span class="lb-empty-line">
        <svg class="lb-empty-icon lb-icon-lock" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="5" y="10.5" width="14" height="10" rx="2" />
          <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
        </svg>
        <span>{t(ScoresStrings.onlineSignIn)}</span>
      </span>
      <span class="lb-empty-caption">{t(ScoresStrings.onlineSignInCaption)}</span>
    </button>
  {:else if onlinePlaceholder !== null}
    <!-- #50 D2：官方 `MessagePlaceholder` 的另外三态（`BeatmapLeaderboardWedge.cs:509-534`）：谱面不可用、要 supporter、取不到。 -->
    <div class="lb-empty" data-testid="score-online-state" data-online-state={onlinePlaceholder}>
      <div class="lb-empty-line">
        {@render infoIcon()}
        <span>{t(onlinePlaceholder === 'beatmapUnavailable' ? ScoresStrings.onlineBeatmapUnavailable : onlinePlaceholder === 'notSupporter' ? ScoresStrings.onlineNotSupporter : ScoresStrings.onlineUnavailable)}</span>
      </div>
      <div class="lb-empty-caption">{t(onlinePlaceholder === 'beatmapUnavailable' ? ScoresStrings.onlineBeatmapUnavailableCaption : onlinePlaceholder === 'notSupporter' ? ScoresStrings.onlineNotSupporterCaption : ScoresStrings.onlineUnavailableCaption)}</div>
    </div>
  {:else if !hasAny}
    <!-- NoScores：官方 `MessagePlaceholder`（`BeatmapLeaderboardWedge.cs:524-525`，图标 + 文字，居中）。 -->
    <div class="lb-empty" data-testid="score-empty">
      <div class="lb-empty-line">
        {@render infoIcon()}
        <span>{t(online ? ScoresStrings.onlineEmptyTitle : ScoresStrings.emptyTitle)}</span>
      </div>
      <div class="lb-empty-caption">{t(online ? ScoresStrings.onlineEmptyCaption : ScoresStrings.emptyCaption)}</div>
    </div>
  {:else}
    <div class="lb-scroll" class:is-scrolled={scrolled} class:has-more-below={moreBelow} data-testid="score-list" bind:this={scrollEl} onscroll={syncScroll} style:--lb-pad-bottom-eff={bottomPad}>
      <div class="lb-scores">
        {#key listKey}
          {#each sortedAll as record, index (record.id)}
            <!-- 命中区扩到卡缝里：官方 `ReceivePositionalInputAt` 把命中矩形上下各外扩 `SPACING / 2`
                 （`BeatmapLeaderboardScore.cs:122-129`）。本站的等价做法：外层 `.lb-slot` 上下各多出 `--lb-hit-slop`
                 （2 单位）的内边距、外侧用负外边距收回，所以排布与没有这一层时完全相同，而相邻两张的槽首尾相接。
                 点在卡本身上由卡自己的 `onclick` 处理；点在槽的内边距（卡缝）里，才由槽转给它的卡。 -->
            <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
            <div
              class="lb-slot"
              data-testid="score-slot"
              use:hoverClickSounds={{ tag: 'leaderboard-card' }}
              data-has-context-menu
              style:--lb-i={index}
              style:--lb-rank={`var(${rankDisplayFor(record).cssVar})`}
              oncontextmenu={(event) => openScoreMenu(event, record)}
              onclick={(event) => {
                if ((event.target as Element).closest('.lb-card')) return
                const card = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.lb-card')
                card?.focus()
                card?.click()
              }}
            >
              <div
                class="lb-card"
                class:is-own={record.online?.own === true}
                data-testid="score-row"
                data-score-id={record.id}
                role="button"
                tabindex="0"
                title={t(ScoresStrings.cardTitle, { date: formatAbsoluteDateTime(record.playedAt, prefer24HourTime()) })}
                onclick={() => onOpen(record)}
                onkeydown={(event) => handleCardKeydown(event, record)}
              >
                {@render cardBody(record, index)}
              </div>
            </div>
          {/each}
        {/key}
      </div>
    </div>
  {/if}
  {#if personalBest !== null}
    <!-- #50 D2：个人最好（官方 `BeatmapLeaderboardWedge.cs:132-180` 的 `personalBestDisplay`：楔形底部、斜切、圆角 10，标题 Caption1 半粗 + 一张成绩卡；
         出现 MoveToX(0)+FadeIn 600 ms OutQuint，`:363-366`）。标题有名次与总数时带上（`:377-380`）。 -->
    {@const pb = personalBest}
    <div class="lb-personal-best" data-testid="score-personal-best">
      <div class="lb-pb-title lb-upright">{pb.position !== null && pb.total !== null ? t(ScoresStrings.personalBestWithPosition, { position: pb.position.toLocaleString(numberLocale), total: pb.total.toLocaleString(numberLocale) }) : t(ScoresStrings.personalBest)}</div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="lb-slot lb-pb-slot" data-has-context-menu oncontextmenu={(event) => openScoreMenu(event, pb.record)} style:--lb-rank={`var(${rankDisplayFor(pb.record).cssVar})`}>
        <div
          class="lb-card is-own"
          data-testid="score-row"
          data-score-id={pb.record.id}
          role="button"
          tabindex="0"
          title={t(ScoresStrings.cardTitle, { date: formatAbsoluteDateTime(pb.record.playedAt, prefer24HourTime()) })}
          onclick={() => onOpen(pb.record)}
          onkeydown={(event) => handleCardKeydown(event, pb.record)}
          use:hoverClickSounds={{ tag: 'leaderboard-card' }}
        >
          {@render cardBody(pb.record, (pb.position ?? 1) - 1)}
        </div>
      </div>
    </div>
  {/if}
</div>

<!-- 43r：右键菜单。两个浮层都是 `position: fixed` 并挂到 `body` 下，与 `.lb-wedge` 的 transform / mask 互不相干。 -->
<ContextMenu open={menuOpen} x={menuPoint.x} y={menuPoint.y} items={menuItems} label={t(ScoresStrings.menuLabel)} unit={uPx} onSelect={onMenuSelect} onClose={() => (menuOpen = false)} anchor={menuTargetElement} />

<ConfirmDialog
  open={deleteTarget !== null}
  title={t(ScoresStrings.deleteTitle)}
  message={deleteTarget ? t(ScoresStrings.deleteMessage, { score: Math.round(deleteTarget.totalScore).toLocaleString(numberLocale), accuracy: formatAccuracy(deleteTarget.accuracy) }) : ''}
  confirmLabel={t(ScoresStrings.deleteConfirm)}
  dangerous
  onConfirm={() => {
    const record = deleteTarget
    deleteTarget = null
    if (record) onDeleteScore(record)
  }}
  onCancel={() => (deleteTarget = null)}
  returnFocus={returnFocusAfterDelete}
/>

<style>
  /* 尺寸单位：43d R3 起本组件跟随选歌页的两层缩放——`--ss-u`（`songSelectLayout.ts` 下发在 SongSelect 根节点上）。
   * 没有这个变量（组件单独使用）时 1 单位 = 1px。官方版式数字（`--lb-*`）由 `leaderboardCardLayout.ts` 的
   * `leaderboardCssVars()` 写在 `.lb-wedge` 的 style 上，这里只乘 `--u`，样式里没有第二份。
   *
   * 注意：`.lb-wedge` 及以内的 transform / mask / animation **不得**扩散到 `ConfirmDialog` 的祖先上。 */
  .lb-sort-row {
    display: flex;
    justify-content: flex-end;
    margin-bottom: var(--space-xs, 0.5rem);
  }

  .lb-sort-label {
    display: inline-flex;
    align-items: center;
  }

  /* ===== 楔形：官方 `BeatmapLeaderboardWedge`（`VisibilityContainer`，PopIn = FadeIn(300, OutQuint)，
   * `BeatmapLeaderboardWedge.cs:208-216`）。PopOut 不做：标签切走时这个节点直接卸载。 ===== */
  /* 面板本身可被程序聚焦（删掉一条成绩之后的落点，见 `returnFocusAfterDelete`），但它不是控件：不画环。 */
  .lb-wedge:focus {
    outline: none;
  }

  .lb-wedge {
    --u: var(--ss-u, 1px);
    --lb-shear: var(--shear-factor, 0.2);
    --lb-card-bg: color-mix(in srgb, var(--surface-4) 55%, transparent);
    --lb-slab-bg: color-mix(in srgb, var(--surface-3) 70%, transparent);
    --lb-perfect: hsl(88 70% 62%);
    position: relative;
    /* 官方楔形 `RelativeSizeAxes = Axes.Both`（`BeatmapLeaderboardWedge.cs:105,114`）：填满宿主剩下的高度，列表在里面滚动，
     * 不再自己定一个上限——上限会让详情列在成绩多时比视口还高（43p 返工，数字见 `43p-evidence/official-rules.md`）。 */
    display: flex;
    flex-direction: column;
    flex: 1 1 0;
    min-height: 0;
    animation: lb-wedge-in var(--lb-pop-ms) var(--ease-out-quint, ease-out) backwards;
  }

  @keyframes lb-wedge-in {
    from {
      opacity: 0;
    }
  }

  /* ===== 斜切滚动列表：官方 `OsuScrollContainer`（`:112-131`）——`Shear = OsuGame.SHEAR`（`:116`）、不显示滚动条
   * （`:115`）。斜切以左上角为原点：`x' = x - 0.2·y`（framework `DrawInfo.cs:46-49`），所以越靠下越向左，
   * 左内边距 80 就是用来抵消这段位移的。高度不再封顶：填满宿主剩余高度（官方 `RelativeSizeAxes.Both`），底部内边距按斜切位移反算（`bottomPaddingUnits`）。 ===== */
  .lb-scroll {
    flex: 1 1 0;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: none;
    transform: matrix(1, 0, calc(var(--lb-shear) * -1), 1, 0, 0);
    transform-origin: 0 0;
  }

  .lb-scroll::-webkit-scrollbar {
    display: none;
  }

  /* 顶 / 底渐隐（官方每帧给越过视口上 / 下沿的卡片做渐变透明度，`:455-503`）。几何与取值的推导见 `leaderboardCardLayout.ts`
   * 「顶 / 底渐隐」：顶部滚动过之后 50 单位渐隐到透明；底部最后一张卡的下沿到达视口下沿时，最后 25 单位渐隐到 0.75。
   * 遮罩只用纵向渐变，斜切对它没有影响。滚到顶且没有更多内容时两个类都不加，没有遮罩。 */
  .lb-scroll.is-scrolled {
    mask-image: linear-gradient(to bottom, transparent 0, #000 calc(var(--u) * var(--lb-fade-top-len)));
  }

  .lb-scroll.has-more-below {
    mask-image: linear-gradient(to bottom, #000 calc(100% - var(--u) * var(--lb-fade-bottom-len)), rgb(0 0 0 / var(--lb-fade-bottom-alpha)) 100%);
  }

  .lb-scroll.is-scrolled.has-more-below {
    mask-image: linear-gradient(
      to bottom,
      transparent 0,
      #000 calc(var(--u) * var(--lb-fade-top-len)),
      #000 calc(100% - var(--u) * var(--lb-fade-bottom-len)),
      rgb(0 0 0 / var(--lb-fade-bottom-alpha)) 100%
    );
  }

  /* `:121-129`：上 5、左 80、下 = 3 张卡高。下边距由面板按视口高度反算（`bottomPaddingUnits`，视口不高时恰是官方的 150），
   * 没有算出来时退回官方常数。`position: relative` 让槽的 `offsetTop` 以它为参照（退场残影要读）。 */
  .lb-scores {
    position: relative;
    padding: calc(var(--u) * var(--lb-pad-top)) 0 calc(var(--u) * var(--lb-pad-bottom-eff, var(--lb-pad-bottom))) calc(var(--u) * var(--lb-pad-left));
  }

  /* ===== 成绩卡：`BeatmapLeaderboardScore`——高 50（`:46,139`）、圆角 10（`:91,152`）、相邻间距 4（Wedge `:44,327`）。
   * 卡片自己不再斜切（Wedge `:331` `d.Shear = Vector2.Zero`）：它在斜切的列表里，所以渲染出来是平行四边形。 ===== */
  /* 槽：命中区（`BeatmapLeaderboardScore.cs:122-129`，上下各外扩 `SPACING / 2`）。上下各多出 `--lb-hit-slop` 的内边距，
   * 第一张的上外边距与最后一张的下外边距用负值收回，所以卡的排布（5 / 54·i / 底边距）与没有这一层时逐位相同。 */
  .lb-slot {
    position: relative;
    padding-block: calc(var(--u) * var(--lb-hit-slop));
    cursor: pointer;
  }

  .lb-slot:first-of-type {
    margin-top: calc(var(--u) * var(--lb-hit-slop) * -1);
  }

  .lb-slot:last-of-type {
    margin-bottom: calc(var(--u) * var(--lb-hit-slop) * -1);
  }

  .lb-card {
    position: relative;
    display: block;
    height: calc(var(--u) * var(--lb-card-h));
    border-radius: calc(var(--u) * var(--lb-radius));
    overflow: hidden;
    background: var(--lb-card-bg);
    cursor: inherit;
    /* 进场（Wedge `:335-339`）：先淡出并移到 x = -20，延迟 200 + 30·i 毫秒，再 300 ms OutQuint 淡入并回到 0。
     * 只写 `from`：落点由元素自己的样式决定，不被动画的终点值盖掉。 */
    animation: lb-card-in var(--lb-in-ms) var(--ease-out-quint, ease-out) backwards;
    animation-delay: calc(var(--lb-in-delay0) + var(--lb-in-step) * var(--lb-i, 0));
  }

  @keyframes lb-card-in {
    from {
      opacity: 0;
      translate: calc(var(--u) * var(--lb-in-dx)) 0;
    }
  }

  /* 46a：键盘焦点环改画在内容之上的一层伪元素里（`.lb-card` 自己的 `outline` 关掉）。
   * 原来的 `outline: 2px solid var(--accent); outline-offset: -2px` 画在卡片自己身上，而卡片里的子层（`.lb-centre` 的 70% 暗底、
   * `.lb-right` 的评级色列与总分底）都是绝对定位的，**绘制在父元素的轮廓之上**——于是环只在左侧排名列（没有底色）露得出来：
   * 沿上边与下边的 2px 环行取色，中段是 `#493562`（对卡片底 `#25252c` 只有 1.43:1），右侧斜边整条被评级色列的 `#97c639` 盖住，没有环
   * （读数 `.scratch/rebuild/lane-reports-2026-10-01/46-impeccable/46a/seg2-evidence/46a/checks2/ring-samples-card.txt`，截图 `.scratch/rebuild/lane-reports-2026-10-01/46-impeccable/46a/seg2-evidence/46a/results-fixed3/…/score-card-focus*.png`；不是双环，全局环没有叠上来）。
   * 伪元素 `z-index: 6` 压过悬停叠层（5）；环取全站焦点环令牌 `--focus-ring`，里侧再垫一条 2px 的暗带——评级色列的颜色随评级变（S 级黄、B 级绿……），
   * 单一色相的环总会撞上某个评级色，亮环加暗带的两色环在任何底上都有一边反差够（WCAG 1.4.11 非文字对比度 ≥ 3:1）。
   * `pointer-events: none`，不改命中；伪元素在卡片盒子里（`.lb-card` 的 `overflow: hidden` 不裁它：环占 0–2px、暗带占 2–4px，都在盒子内）。 */
  .lb-card:focus-visible {
    outline: none;
  }

  .lb-card:focus-visible::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 6;
    border-radius: inherit;
    pointer-events: none;
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
    box-shadow: inset 0 0 0 4px color-mix(in srgb, var(--surface-0) 70%, transparent);
  }

  /* 悬停：官方把前景/背景/总分底各自提亮 0.2，200 ms OutQuint（`:537-550`）。这里用一层白色叠加近似。 */
  .lb-card-hover {
    position: absolute;
    inset: 0;
    z-index: 5;
    background: #fff;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--lb-hover-ms) var(--ease-out-quint, ease-out);
  }

  .lb-slot:hover .lb-card-hover {
    opacity: 0.08;
  }

  /* 退场残影（官方 `clearScores()`，`BeatmapLeaderboardWedge.cs:384-408`）：与列表同一块斜切视口，叠在它的下面；
   * 每张旧卡 `MoveToX(-10, 120, Out)` + `FadeOut(120, Out)`，视口内逐张 +20 ms。残影由脚本克隆进来（不带任何 `data-testid`），
   * 所以选择器是 `:global`，且要压过 `.lb-slot` / `.lb-card` 的排布与进场动画。 */
  .lb-ghosts {
    position: absolute;
    left: 0;
    top: 0;
    overflow: hidden;
    pointer-events: none;
    transform: matrix(1, 0, calc(var(--lb-shear) * -1), 1, 0, 0);
    transform-origin: 0 0;
  }

  .lb-ghosts :global(.lb-ghost.lb-slot) {
    position: absolute;
    margin: 0;
    animation: lb-card-out var(--lb-out-ms) var(--ease-out-quad, ease-out) both;
    animation-delay: var(--lb-ghost-delay, 0ms);
  }

  .lb-ghosts :global(.lb-card) {
    animation: none;
  }

  @keyframes lb-card-out {
    to {
      opacity: 0;
      translate: calc(var(--u) * var(--lb-out-dx)) 0;
    }
  }

  /* 文字块反向斜切、保持直立（`BeatmapLeaderboardScore.cs:203-453` 的 `Shear = -OsuGame.SHEAR`）。 */
  .lb-upright {
    display: block;
    transform: matrix(1, 0, var(--lb-shear), 1, 0, 0);
    transform-origin: 0 0;
  }

  /* 排名列：`rank_label_width = 40`（`:89,164`），Heading2（18、半粗）居中（`:728`）。 */
  .lb-rank-col {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: calc(var(--u) * var(--lb-rank-w));
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .lb-rank {
    font-size: calc(var(--u) * 18);
    font-weight: var(--font-weight-semibold, 600);
    color: var(--text-primary);
    transform-origin: 50% 50%;
    white-space: nowrap;
  }

  /* 名次文字比 40 单位的排名列宽时，整体缩小字号让它落在列里，不被卡的圆角裁掉（`#1.2k` 实测约 50 单位宽，居中后左边
   * 的 `#` 会被裁掉一半，右边又被中间的暗底条盖住）。官方同样是 40 单位的列里放 Heading2（`Score.cs:89,727`），Torus 的
   * 字形窄，`#1.2k` 刚好溢出一点点；本站的回退字体更宽，所以按字符数分档缩：每档是「实测一档字符的最宽宽度 ÷ 18 单位」
   * 算出的字号，使文字宽 ≤ 38 单位（列宽 40 留 1 单位边）。≤ 3 个字符（`#1`…`#99`、`#1k`）仍是官方的 18 单位。
   * 字号档位最初按 Poppins 实测算出，换 Manrope 后复测（基础字族 600 字重、`tabular-nums`，em 宽：4 字符最宽 `#444` 2.79em、5 字符最宽 `#444k` 3.31em、6 字符 `#44.4k` 3.60em）：
   * 4 字符 13 单位（`#444` 约 36.2 单位），5 字符 10.5 单位（约 34.8 单位），6–8 字符 10 单位（约 36.0 单位），都在 38 以内，字号沿用。 */
  .lb-rank[data-len='4'] {
    font-size: calc(var(--u) * 13);
  }

  .lb-rank[data-len='5'] {
    font-size: calc(var(--u) * 10.5);
  }

  .lb-rank[data-len='6'],
  .lb-rank[data-len='7'],
  .lb-rank[data-len='8'] {
    font-size: calc(var(--u) * 10);
  }

  /* 中间暗底条：左让出排名列（`:563-567` 的 `Padding.Left = rankLabelStandalone.DrawWidth`），右让出右侧内容（170）。
   * 自己有圆角 10（`:188-190`），底色比卡片更深（Background5，α 0.4）。 */
  .lb-centre {
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(var(--u) * var(--lb-rank-w));
    right: calc(var(--u) * var(--lb-right-w));
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 10);
    padding: 0 calc(var(--u) * var(--lb-radius));
    border-radius: calc(var(--u) * var(--lb-radius));
    background: var(--lb-slab-bg);
    overflow: hidden;
  }

  /* 日期行 + 用户名行（`:261-308`）。用户名是在线字段，省略。 */
  .lb-meta {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: calc(var(--u) * 2);
  }

  .lb-date {
    font-size: calc(var(--u) * 14);
    font-weight: var(--font-weight-semibold, 600);
    color: var(--text-secondary);
    white-space: nowrap;
  }

  /* COMBO / ACCURACY（`:315-333`，`ScoreComponentLabel` `:662-709`）：标签 Caption2 半粗、值 Body，
   * 横排间距 20，右内边距 10（由 `.lb-centre` 的 padding 提供）；COMBO 最小宽 60、ACCURACY 55。 */
  .lb-stats {
    flex: 0 0 auto;
    display: flex;
    gap: calc(var(--u) * 20);
    transform-origin: 100% 50%;
  }

  .lb-stat {
    display: flex;
    flex-direction: column;
  }

  .lb-stat-combo {
    min-width: calc(var(--u) * 60);
  }

  .lb-stat-accuracy {
    min-width: calc(var(--u) * 55);
  }

  .lb-stat-name {
    font-size: calc(var(--u) * 12);
    font-weight: var(--font-weight-semibold, 600);
    color: var(--text-secondary);
    line-height: 1;
  }

  /* 46d 2b：统计数字是定宽的（LeaderboardScore.cs:399 的 fixedWidth），字距照官方 Spacing -1（:398）。 */
  .lb-stat-value {
    font-size: calc(var(--u) * 16);
    letter-spacing: calc(var(--u) * -1);
    color: var(--text-primary);
    line-height: 1;
    white-space: nowrap;
  }

  .lb-stat-value.is-perfect {
    color: var(--lb-perfect);
  }

  /* 四档（`:570-594`）：Regular 及以上横排；Compact 竖排并缩到 0.8；Minimal 不显示统计块。
   * Full 与 Regular 的区别只在排名列——本站没有头像，排名列始终显示，所以两档样式相同。 */
  .lb-wedge[data-mode='compact'] .lb-stats {
    flex-direction: column;
    gap: 0;
    scale: var(--lb-compact-scale);
  }

  /* Minimal：官方把统计块淡出并移出（`:591`），透明度为 0 的 drawable 不参与布局（`IsPresent` 为假），
   * 所以它让出的宽度归日期。这里直接 `display: none`——档位只在改变窗口大小时才变，没有过渡可看。 */
  .lb-wedge[data-mode='minimal'] .lb-stats {
    display: none;
  }

  /* 右侧内容：宽 170（Standardised，`:493`）。评级色渐变（`:354-363`）→ 35 宽的评级色列（`:364-371`）→
   * 总分底（`:403-459`：暗底渐变 + 评级色 α0.5 渐变）→ 总分与 mods（`:426-455`）。
   * 官方还有一层漂移的三角形动效（`TrianglesV2`，`:372-381`）：纯装饰，不做。 */
  .lb-right {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: calc(var(--u) * var(--lb-right-w));
  }

  .lb-right-glow {
    position: absolute;
    inset: 0 calc(var(--u) * var(--lb-grade-w)) 0 0;
    background: linear-gradient(90deg, transparent, var(--lb-rank));
  }

  .lb-grade {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: calc(var(--u) * var(--lb-grade-w));
    display: grid;
    place-items: center;
    background: var(--lb-rank);
  }

  /* #198：皮肤的小评级图：在评级列里等比放进 70% 高（本仓选的值）。 */
  .lb-grade :global(.lb-grade-skin) {
    width: 80%;
    height: 70%;
    /* 同 `.lb-upright`：抵掉卡片的斜切，图是直立的（子组件里的元素拿不到本文件的作用域类，所以在这里写全）。 */
    transform: matrix(1, 0, var(--lb-shear), 1, 0, 0);
    transform-origin: 50% 50%;
  }

  /* 评级字母：Numeric 14、字距 -2（`:393-401`）。 */
  .lb-grade-letter {
    font-family: var(--font-family-mono, monospace);
    font-size: calc(var(--u) * 14);
    font-weight: var(--font-weight-bold, 700);
    letter-spacing: calc(var(--u) * -2);
    color: hsl(260 30% 12%);
    transform-origin: 50% 50%;
  }

  .lb-score-box {
    position: absolute;
    inset: 0 calc(var(--u) * var(--lb-grade-w)) 0 0;
    border-radius: calc(var(--u) * var(--lb-radius));
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding: 0 calc(var(--u) * var(--lb-radius));
    background:
      linear-gradient(90deg, transparent, color-mix(in srgb, var(--lb-rank) 50%, transparent)),
      linear-gradient(90deg, transparent, var(--surface-3));
  }

  .lb-score-flow {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }

  /* 总分：Subtitle（28）、细体、等宽数字、字距 -1.5（`:441-445`）。 */
  .lb-score {
    font-size: calc(var(--u) * 28);
    font-weight: var(--font-weight-light, 300);
    letter-spacing: calc(var(--u) * -1.5);
    line-height: 1;
    color: var(--text-primary);
    white-space: nowrap;
    transform-origin: 100% 0;
  }

  /* mods：官方 `ModIcon`（缩放 0.3 ⇒ 24 宽、高裁到 18，间距 -10，上内边距 4，`:446-454,507-516`）。
   * 本站没有 mod 图标素材，用缩写文字块；官方的图标靠字形在 -10 的重叠下仍可辨认，文字块不行，
   * 所以只重叠 4。 */
  .lb-mods {
    display: flex;
    margin-top: calc(var(--u) * -2);
    padding-top: calc(var(--u) * 4);
    transform-origin: 100% 0;
  }

  .lb-mod {
    display: grid;
    place-items: center;
    width: calc(var(--u) * 24);
    height: calc(var(--u) * 18);
    border-radius: calc(var(--u) * 4);
    background: var(--surface-5);
    color: var(--text-primary);
    font-size: calc(var(--u) * 10);
    font-weight: var(--font-weight-bold, 700);
    box-shadow: 0 0 0 1px var(--surface-3);
  }

  .lb-mod + .lb-mod {
    margin-left: calc(var(--u) * -4);
  }

  /* ===== 占位（NoScores）：官方 `MessagePlaceholder`——图标 + 22 号字，居中；
   * ScaleTo(0.8) → ScaleTo(1, 900, OutQuint)，FadeInFromZero(300, OutQuint)（Wedge `:449-450`）。 ===== */
  .lb-empty {
    /* 43p 返工：同读取区——占位居中在整个（现在填满宿主剩余高度的）楔形里，而不是贴在顶部 160 单位的一条里。 */
    flex: 1 1 auto;
    min-height: calc(var(--u) * 160);
    padding: calc(var(--u) * 20);
    display: grid;
    align-content: center;
    justify-items: center;
    gap: calc(var(--u) * 6);
    text-align: center;
    color: var(--text-primary);
    animation:
      lb-placeholder-fade var(--lb-ph-fade-ms) var(--ease-out-quint, ease-out) backwards,
      lb-placeholder-scale var(--lb-ph-scale-ms) var(--ease-out-quint, ease-out) backwards;
  }

  @keyframes lb-placeholder-fade {
    from {
      opacity: 0;
    }
  }

  @keyframes lb-placeholder-scale {
    from {
      scale: var(--lb-ph-scale0);
    }
  }

  .lb-empty-line {
    display: flex;
    align-items: center;
    gap: calc(var(--u) * 10);
    font-size: calc(var(--u) * 22);
  }

  .lb-empty-icon {
    width: calc(var(--u) * 22);
    height: calc(var(--u) * 22);
    flex: none;
  }

  .lb-empty-icon circle:first-child {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
  }

  .lb-empty-icon rect,
  .lb-empty-icon circle:last-child {
    fill: currentColor;
  }

  .lb-empty-caption {
    font-size: calc(var(--u) * 14);
    color: var(--text-muted);
  }

  /* ===== 读取中：官方 `LoadingLayer`（Wedge `:187,426-437`）——250 ms 之后出现；盒子边长 =
   * clamp(min(宽, 高) × 0.25, 20, 80)（`LoadingLayer.cs:87`），圆角 = 边长 / 4（`LoadingSpinner.cs:164`），
   * 黑底 α0.7（`:73`）、白色圆环图标缩 0.6（`:91`）、3150 ms 转一圈（`:42`）；出现 = 500 ms OutQuint（`:26`）。 ===== */
  .lb-retrieving {
    /* 43p 返工：楔形现在填满宿主剩下的高度（不再是 160 单位的内容高），读取区跟着长满整个楔形，
     * 指示才仍然在**整个楔形**的正中（官方 `LoadingLayer` 是 `RelativeSizeAxes.Both` 铺满楔形，`Wedge.cs:187`）。
     * 盒子边长按官方 `LoadingLayer.cs:87` 的 `clamp(min(宽, 高) × 0.25, 20, 80)`：`cqmin` 是容器查询单位，
     * 需要读取区自己是尺寸容器；它的尺寸来自 flex 分配，不依赖内容，所以 `container-type: size` 安全。
     * 首轮把它写成固定 40 单位，是因为那时楔形恰好 160 高（160 × 0.25 = 40）。 */
    flex: 1 1 auto;
    container-type: size;
    min-height: calc(var(--u) * 160);
    display: grid;
    place-items: center;
  }

  /* ===== #50 D2：官方榜 ===== */
  /* 登录占位是可点的（官方 `ClickablePlaceholder`：悬停变亮）。按钮去掉默认外观，排版同 `.lb-empty`。 */
  .lb-empty-action {
    appearance: none;
    border: none;
    background: none;
    font: inherit;
    cursor: pointer;
    width: 100%;
    transition: color 200ms;
  }

  .lb-empty-action:hover .lb-empty-line {
    color: var(--accent-text);
  }

  .lb-empty-action:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -4px;
  }

  .lb-icon-lock rect {
    fill: currentColor;
  }

  .lb-icon-lock path {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
  }

  /* 头像：官方 `UpdateableAvatar`，与卡片同高减去上下各 5，圆角 5（`BeatmapLeaderboardScore.cs:214-226`）。 */
  .lb-avatar {
    flex: none;
    width: calc(var(--u) * (var(--lb-card-h) - 10));
    height: calc(var(--u) * (var(--lb-card-h) - 10));
    border-radius: calc(var(--u) * 5);
    overflow: hidden;
  }

  .lb-username {
    font-size: calc(var(--u) * 18);
    font-weight: var(--font-weight-semibold, 600);
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* 自己的成绩（官方 `Highlight`，卡片底色换亮一档）。 */
  .lb-card.is-own {
    --lb-card-bg: color-mix(in srgb, var(--accent) 24%, var(--surface-4));
  }

  /* 整栏斜切（官方 `personalBestDisplay.Shear = OsuGame.SHEAR`），与列表同一个矩阵：卡片与文字的反向斜切（`.lb-upright`）照列表里的样子落位。 */
  .lb-personal-best {
    flex: none;
    margin-top: calc(var(--u) * 6);
    /* 页脚的返回钮与按钮高出页脚条约 12 单位（1280×720 实测：返回钮上沿 665、页脚条 676）；底下留出这段，实心的个人最好卡不压到它们。 */
    margin-bottom: calc(var(--u) * 16);
    padding: calc(var(--u) * 5) calc(var(--u) * 10) calc(var(--u) * 6) calc(var(--u) * 40);
    border-radius: calc(var(--u) * 10);
    background: color-mix(in srgb, var(--surface-2) 80%, transparent);
    transform: matrix(1, 0, calc(var(--lb-shear) * -1), 1, 0, 0);
    transform-origin: 0 0;
    animation: lb-pb-in 600ms var(--ease-out-quint, ease-out) backwards;
  }

  @keyframes lb-pb-in {
    from {
      opacity: 0;
      translate: calc(var(--u) * -100) 0;
    }
  }

  .lb-pb-title {
    font-size: calc(var(--u) * 13);
    font-weight: var(--font-weight-semibold, 600);
    color: var(--text-secondary);
    margin-bottom: calc(var(--u) * 6);
  }

  .lb-pb-slot {
    padding: 0;
    margin: 0;
  }

  /* 16b：盒子本身（黑底 α0.7、圆角 = 边长 / 4、图标缩 0.6、3150 ms 自转、500 ms PopIn）搬到共享的
   * `src/shell/LoadingSpinner.svelte`，这里只留读取区。原来的 `lb-spinner-in` / `lb-spin` 两个 keyframes 随之删除，
   * 同一份动画规则（含分段旋转与 PopIn 的 50 ms 停顿）只在 `loadingSpinnerRules.ts` 里有一份。 */
</style>
