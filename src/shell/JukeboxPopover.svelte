<script lang="ts">
  // 38 号票：点唱机浮层——工具栏的 Q26 核心裁定（"从工具栏唤出一个音乐控制浮层"）。
  // 播放/暂停/上一首/下一首/播放列表/洗牌，全部只是 `src/shell/jukebox.ts` 单例状态的一个
  // 渲染视图——不持有任何播放状态本身，切换到主菜单/选歌页的内嵌面板会看到同一份状态
  // （draft `12-shell-navigation.md` §2.3）。
  //
  // **核实方证伪 #1 修复**：`design/` 下没有点唱机浮层的稿子——**无稿，照官方结构**：
  // 布局形状照 `osu.Game/Overlays/NowPlayingOverlay.cs`（当前曲目 + 上一首/播放暂停/下一首
  // 传送带 + 可展开播放列表，`playButton`/`playlistButton`/`PlaylistOverlay` 那一组），
  // 令牌取自 `design/_tokens.css`，不逐像素复刻，播放逻辑本体是 `jukebox.ts`（对应
  // `MusicController`），本组件只是它的渲染视图。
  import { onMount, untrack } from 'svelte'
  import Icon from './Icon.svelte'
  import Marquee from './Marquee.svelte'
  import { jukebox, type JukeboxSnapshot } from './jukebox.ts'
  import { nowPlayingActions } from '../channel/hooks.ts'
  // 44 段 E：官方 `NowPlayingOverlay` 是 `OsuFocusedOverlayContainer`——浮层基类在可见状态变化时播缺省的弹出 / 收起样本，声像 `SFX_STEREO_STRENGTH × 0.75`
  // （`NowPlayingOverlay.cs:62`，`OsuFocusedOverlayContainer.cs:46-51,138-151`）；传送带上的按钮是 `MusicIconButton : IconButton : OsuAnimatedButton`，缺省悬停加点击、样本集 button
  // （`NowPlayingOverlay.cs:436`、`OsuAnimatedButton.cs:51`），禁用时悬停不响、点击响禁用样本。弹出 / 收起样本跟着 `open` 变化播（118 起浮层有收起动画，卸载晚于收起）。
  import { hoverClickSounds } from '../audio/ui/uiSoundActions.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'
  import { SFX_STEREO_STRENGTH } from '../audio/ui/uiSoundRules.ts'

  const POP_PAN = SFX_STEREO_STRENGTH * 0.75
  import { metadataText, t } from '../i18n/index.ts'
  import { ShellStrings } from '../i18n/strings/shell.ts'
  import { setProp, tweenTo } from './overlayMotion.ts'
  import { markKeyConsumedByOverlay } from './overlayGate.ts'
  import { followToolbarTop } from './toolbarFollow.ts'
  // #192：触屏上没有 Esc：播放器上方加一条带 44 px × 的顶栏（`OverlayHeader`）；点浮层外面收起由 `Toolbar.svelte` 的外部点击处理（手机上同样生效）。
  import { phoneLayout, touchTargets } from './phoneLayout.ts'
  import OverlayHeader from './mobile/OverlayHeader.svelte'
  import { linearEase, outCubic, outElastic, outElasticHalf, outQuint } from '../design/officialEasing.ts'
  import { BACKGROUND_SLIDE_MS, PLAYER_WIDTH, RUBBER_BAND_RECOVER_MS, backgroundSlide, rubberBand, type TrackChangeDirection } from './jukeboxOverlayMotion.ts'
  import { SeekGate, classifyDragStart, keyboardSeekStep, progressFill, seekProportion } from './jukeboxProgress.ts'

  interface Props {
    /** 118 A-07：开着（官方 `State.Value == Visible`）。关掉之后收起动画走完才从 DOM 撤掉，收起期间 `inert`。 */
    open: boolean
    onClose: () => void
    /** 浮层根元素，给 `Toolbar.svelte` 判断「点在浮层里还是外面」与 Tab 圈。 */
    element?: HTMLDivElement | null
  }
  let { open, onClose, element = $bindable(null) }: Props = $props()

  let snapshot = $state<JukeboxSnapshot>(jukebox.getSnapshot())

  /** 官方 `OsuFocusedOverlayContainer.OnPressed`：`GlobalAction.Back` → `Hide()`。只在开着时处理（收起动画期间不再收键）。 */
  function handleWindowKeydown(e: KeyboardEvent): void {
    if (!open || e.key !== 'Escape') return
    e.preventDefault()
    markKeyConsumedByOverlay(e) // 257：暂停时点唱机也能开，这下 Esc 只收浮层，游玩屏不再当返回键处理
    onClose()
  }

  onMount(() => {
    const unsub = jukebox.subscribe((next) => {
      snapshot = next
    })
    return unsub
  })

  // 44 段 E：浮层基类在可见状态真的变了时播弹出 / 收起样本（`OsuFocusedOverlayContainer.cs:126-152`），声像 `SFX_STEREO_STRENGTH × 0.75`（`NowPlayingOverlay.cs:62`）。
  let wasOpen = false
  $effect(() => {
    const o = open
    untrack(() => {
      if (o === wasOpen) return
      wasOpen = o
      uiSounds.play(o ? { sample: 'overlayPopIn', pan: POP_PAN, tag: 'jukebox-pop-in' } : { sample: 'overlayPopOut', pan: POP_PAN, tag: 'jukebox-pop-out' })
    })
  })

  // ---- 118 A-07：进出场（`NowPlayingOverlay.cs:289-301`）----------------------------------------------------------------
  // PopIn：整块 `FadeIn(500, OutQuint)`，播放器（官方 `dragContainer`，以自身中心为原点）`ScaleTo(1, 500, OutElasticHalf)`；
  // PopOut：`FadeOut(500, OutQuint)` + `ScaleTo(0.9, 500, OutQuint)`。都从当前值起（中途反向时接着走）。
  // 与官方的一处不同：官方 `dragContainer` 初始缩放是 1，所以一次会话里**第一次**打开只有淡入、没有弹性（之后每次都从收起留下的 0.9 起）。
  // 本仓每次打开都从 0.9 起——玩家每次看到的都是同一个动画，那一次例外只是官方初始值的副作用。
  let present = $state(false)
  let innerEl: HTMLDivElement | null = $state(null)
  let poseOpen = false

  $effect(() => {
    const o = open
    const root = element
    const inner = innerEl
    untrack(() => {
      if (o && !present) {
        present = true
        // 播放列表自己有一份状态（官方 `PlaylistOverlay` 是浮层的子件，浮层收起再弹出它还留着）：重新挂上时按它的状态直接摆好。
        playlistPresent = playlistOpen
        return
      }
      if (!root || !inner) return
      if (o && !poseOpen) {
        poseOpen = true
        void tweenTo(root, 'opacity', '1', 500, outQuint)
        void tweenTo(inner, 'scale', '1', 500, outElasticHalf)
      } else if (!o && poseOpen) {
        poseOpen = false
        void Promise.all([tweenTo(root, 'opacity', '0', 500, outQuint), tweenTo(inner, 'scale', '0.9', 500, outQuint)]).then((done) => {
          if (done.every(Boolean) && !open) {
            present = false
            element = null
            innerEl = null
          }
        })
      }
    })
  })

  // 跟着工具栏让位（官方 `overlayOffsetContainer` 的顶部内边距 = 工具栏的位置 + 高，每帧写，`OsuGame.cs:1720-1723`；工具栏收起时浮层贴到离视口顶边 10 个单位）。
  // 170：不起自己的 500 ms `top` 补间，跟 `App.svelte` 每帧写的工具栏显示比例（`toolbarFollow.ts`），曲线就是工具栏自己的 MoveToY（`Toolbar.cs:287-298`）。
  $effect(() => {
    const root = element
    if (!root) return
    // #192：触屏手机的工具栏是 `安全区 + max(工具栏高, 44px)`（`Toolbar.svelte`），多让出这一截。
    const extra = $phoneLayout !== null && $touchTargets ? 'calc(var(--s1) * 10 + var(--safe-top) + max(0px, 44px - var(--toolbar-height)))' : 'calc(var(--s1) * 10)'
    return followToolbarTop(root, extra)
  })

  const currentTrack = $derived(snapshot.currentIndex >= 0 ? snapshot.queue[snapshot.currentIndex] : null)

  /** 38g（DEBTS D169、D178）：官方 `NowPlayingOverlay.updateEnabledStates()`（`NowPlayingOverlay.cs:414-426`）：
   *  `beatmapDisabled`（选中被锁）与 `trackControlDisabled`（不允许控制音轨）**任何一个**成立，就收起播放列表
   *  （`:419-420` `playlist?.Hide()`）并禁用上一首、下一首、列表按钮（`:422-424`）；播放 / 暂停只看
   *  `trackControlDisabled`（`:425`）。随机按钮不在这个函数里，不受影响。
   *
   *  本站的队列常驻、没有「列表」开关，所以「收起列表」落成不渲染队列区；官方「列表还在、整排禁用」这个状态不存在，
   *  不做。这三个布尔都读快照、不持有状态，锁的真身在 `jukebox.ts`（`App.svelte` 在游玩与结算期间置值）。 */
  const navigationDisabled = $derived(snapshot.selectionLocked || !snapshot.trackControlAllowed)
  /** #17 PR-1：挂着结算页的音轨时进度条禁用（它没有 seek 入口）。 */
  const seekDisabled = $derived(!snapshot.seekable)
  const playPauseDisabled = $derived(!currentTrack || !snapshot.trackControlAllowed)
  /** 播放 / 暂停钮显示「暂停」：在播，或开播请求在飞（`startPending`：加载中、`play()` 还没兑现），或试听让位中且放回时会接着播（`resumesAfterPreview`）。
   *  只看 `playing` 时这两段显示成静态「播放」，用户会反复乱点；`jukebox.togglePlayPause()` 的分流与这里是同一份判据——显示什么，点下去就做什么
   *  （偏离官方：官方这一段只有一帧，见 `jukebox.ts` 的 `#pendingLoad` 注释）。 */
  const showsPause = $derived(snapshot.playing || snapshot.startPending || snapshot.resumesAfterPreview)

  // ---- 132：播放列表开关（`NowPlayingOverlay.cs:195-202`、`:250-271`；`PlaylistOverlay.cs`）------------------------------------
  // 官方的列表默认收着，点右下角的列表钮才展开：PopIn = 高度 0 → min(父高 − 30 − 130, 510)（`:307`、`PLAYLIST_HEIGHT`）600 ms OutQuint + FadeIn 600 OutQuint；
  // PopOut = 高度 → 0 600 OutQuint + FadeOut 600（缺省缓动 = 线性）。开着时列表钮 FadeColour 黄色 200 OutQuint（`:261`）。
  // 选中被锁或不允许控制音轨时收起并禁用列表钮（`updateEnabledStates`，`:414-426`）。列表内容 = 本地已导入曲目的点唱机队列。
  /** 高度的终值：官方 `min(Parent.DrawHeight - margin * 3 - player_height, 510)`；再多扣一个工具栏高，免得工具栏在时列表底沿落到窗口外（官方在那种窗口里会被裁掉最后几行）。 */
  const PLAYLIST_HEIGHT_CSS = 'min(calc(100dvh - var(--toolbar-height) - var(--s1) * 160), calc(var(--s1) * 510))'
  const PLAYLIST_TRANSITION_MS = 600
  let playlistOpen = $state(false)
  let playlistPresent = $state(false)
  let playlistEl: HTMLDivElement | null = $state(null)
  let playlistPosedOpen = false
  /** 本次展开是玩家点出来的（要播动画），不是浮层重新挂上时按已有状态直接摆好。 */
  let playlistAnimate = false

  function togglePlaylist(): void {
    if (navigationDisabled) return
    if (playlistOpen) {
      playlistOpen = false
      return
    }
    playlistAnimate = true
    playlistOpen = true
    playlistPresent = true
  }

  // 官方 `playlist?.Hide()`：锁住时收起。
  $effect(() => {
    if (navigationDisabled && playlistOpen) playlistOpen = false
  })

  $effect(() => {
    const o = playlistOpen
    const el = playlistEl
    untrack(() => {
      if (!el) {
        playlistPosedOpen = false
        return
      }
      if (o && !playlistPosedOpen) {
        playlistPosedOpen = true
        if (playlistAnimate) {
          playlistAnimate = false
          void tweenTo(el, 'height', PLAYLIST_HEIGHT_CSS, PLAYLIST_TRANSITION_MS, outQuint)
          void tweenTo(el, 'opacity', '1', PLAYLIST_TRANSITION_MS, outQuint)
        } else {
          setProp(el, 'height', PLAYLIST_HEIGHT_CSS)
          setProp(el, 'opacity', '1')
        }
      } else if (!o && playlistPosedOpen) {
        playlistPosedOpen = false
        void Promise.all([tweenTo(el, 'height', '0px', PLAYLIST_TRANSITION_MS, outQuint), tweenTo(el, 'opacity', '0', PLAYLIST_TRANSITION_MS, linearEase)]).then((done) => {
          if (done.every(Boolean) && !playlistOpen) playlistPresent = false
        })
      }
    })
  })

  // ---- 132：进度条（`NowPlayingOverlay.cs:205-214`、`:227-248`、`:321-349`、`:525-545`）-------------------------------------------
  // 条高 5，指针停在上面长到 10（500 ms OutQuint）；黄色填充 = 当前位置 / 总长，底 = 暗橙 50%；点击 / 拖动 / 键盘左右都能 seek。
  // 拖动期间位置读数跟着指针走（官方 `Seeking` 时 `Update()` 不覆盖），松手提交；seek 节流与去重在 `jukeboxProgress.ts`。
  const gate = new SeekGate()
  let barEl: HTMLDivElement | null = $state(null)
  let fillEl: HTMLDivElement | null = $state(null)
  let barHovered = false
  let seeking = false
  /** 拖动 / 点击中的目标位置（毫秒）。 */
  let seekValueMs = 0
  /** 按下之后还没判定成拖动的点击候选：按下点与指针 id。 */
  let press: { id: number; x: number; y: number; dragging: boolean } | null = null

  /** 进度读数的毫秒：拖动中取指针给的值，否则取播放位置。 */
  function shownMs(): number {
    return seeking ? seekValueMs : jukebox.currentTimeMs()
  }

  function pointerValueMs(e: PointerEvent): number {
    const rect = barEl!.getBoundingClientRect()
    return seekProportion(e.clientX - rect.left, rect.width) * jukebox.currentLengthMs()
  }

  /** 官方 `ProgressBar.OnUserChange`：进入 `Seeking`，`onSeek` 过节流才真的 seek。 */
  function userChange(ms: number): void {
    seeking = true
    seekValueMs = ms
    if (gate.onSeek(ms, performance.now(), snapshot.playing)) jukebox.seekTo(ms)
    paintFill()
  }

  /** 官方 `ProgressBar.Commit`：退出 `Seeking`，`onCommit` 在值和最后一次 seek 目标不同时补一次。 */
  function commit(): void {
    if (!seeking) return
    seeking = false
    if (gate.onCommit(seekValueMs)) jukebox.seekTo(seekValueMs)
  }

  function paintFill(): void {
    if (!fillEl) return
    const length = jukebox.currentLengthMs()
    fillEl.style.transform = `scaleX(${progressFill(shownMs(), length, length > 0)})`
  }

  function onBarPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || seekDisabled || jukebox.currentLengthMs() <= 0) return
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: false }
    barEl?.setPointerCapture(e.pointerId)
    barEl?.focus({ preventScroll: true })
  }

  function onBarPointerMove(e: PointerEvent): void {
    if (!press || e.pointerId !== press.id) return
    if (!press.dragging) {
      const decision = classifyDragStart(e.clientX - press.x, e.clientY - press.y)
      if (decision === 'pending') return
      if (decision === 'abandon') {
        press = null
        return
      }
      press.dragging = true
    }
    userChange(pointerValueMs(e))
  }

  function onBarPointerUp(e: PointerEvent): void {
    if (!press || e.pointerId !== press.id) return
    const wasDrag = press.dragging
    press = null
    barEl?.releasePointerCapture(e.pointerId)
    // 没拖起来的按下抬起是一次点击：官方 `SliderBar.OnClick` 先 `handleMouseInput` 再 `Commit()`。
    if (!wasDrag) userChange(pointerValueMs(e))
    commit()
  }

  function onBarPointerCancel(e: PointerEvent): void {
    if (!press || e.pointerId !== press.id) return
    const wasDrag = press.dragging
    press = null
    if (wasDrag) commit()
  }

  function setBarHeight(hovered: boolean): void {
    barHovered = hovered
    if (barEl) void tweenTo(barEl, 'height', hovered ? 'calc(var(--s1) * 10)' : 'calc(var(--s1) * 5)', 500, outQuint)
  }

  /** 官方 `SliderBar.OnKeyDown`：指针停在条上或它有焦点时，左右键各挪 `总长 / 20`；`HoverableProgressBar.HandleNonPositionalInput => IsHovered`。 */
  function handleBarKeydown(e: KeyboardEvent): void {
    if (!open || !barEl || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
    if (!barHovered && document.activeElement !== barEl) return
    const length = jukebox.currentLengthMs()
    if (!(length > 0) || seekDisabled) return
    e.preventDefault()
    e.stopPropagation()
    const step = keyboardSeekStep(length)
    const next = Math.min(length, Math.max(0, shownMs() + (e.key === 'ArrowRight' ? step : -step)))
    userChange(next)
  }

  function handleBarKeyup(e: KeyboardEvent): void {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') commit()
  }

  // ---- 148：播放器背景（`NowPlayingOverlay.cs:357-425` `trackChanged`、`:460-499` `Background`）-------------------------------------------------
  // 背景是当前谱面的背景图，铺满播放器（cover，居中），整体亮度 150/255、底部 55 高再叠一条 50% 黑。换曲时：Next——新背景从右（+400）滑进来、旧的滑到 −400，Prev 反向，
  // 都是 500 ms OutCubic，滑完旧的移除；方向 None（点选、第一次出现）不滑，直接换。换曲过快时丢弃过期的加载（官方 `backgroundLoadCancellation`）。
  // 没有背景图（或取失败）时保持纯色底：官方此时用资源包里的默认背景 `Backgrounds/bg2`，那是 `osu-resources` 的素材，不能抄（已知偏离）。blob URL 在层移除 / 浮层撤掉时撤销。
  interface BgLayer {
    key: number
    url: string
    role: 'current' | 'in' | 'out'
    /** 进场起点（像素，`in` 层用）。 */
    fromPx: number
    /** 退场终点（像素，变成 `out` 时写入）。 */
    outToPx: number
  }
  let bgLayers = $state<BgLayer[]>([])
  let bgSeq = 0
  let bgKey = 0
  let bgTrackId: string | null = null

  function revokeLayer(layer: BgLayer): void {
    URL.revokeObjectURL(layer.url)
  }

  function clearBackgrounds(): void {
    for (const layer of bgLayers) revokeLayer(layer)
    bgLayers = []
  }

  function removeBackground(key: number): void {
    const layer = bgLayers.find((l) => l.key === key)
    if (!layer) return
    revokeLayer(layer)
    bgLayers = bgLayers.filter((l) => l.key !== key)
  }

  function addBackground(url: string, direction: TrackChangeDirection): void {
    const slide = backgroundSlide(direction)
    const key = ++bgKey
    if (!slide) {
      clearBackgrounds()
      bgLayers = [{ key, url, role: 'current', fromPx: 0, outToPx: 0 }]
      return
    }
    const unit = overlayUnit()
    bgLayers = [
      ...bgLayers.map((l): BgLayer => ({ ...l, role: 'out', outToPx: slide.outgoing.to * unit })),
      { key, url, role: 'in', fromPx: slide.incoming.from * unit, outToPx: 0 },
    ]
  }

  async function loadBackgroundFor(track: JukeboxSnapshot['queue'][number] | null | undefined, direction: TrackChangeDirection): Promise<void> {
    const seq = ++bgSeq
    if (!track?.loadBackground) {
      clearBackgrounds()
      return
    }
    let blob: Blob | null = null
    try {
      blob = await track.loadBackground()
    } catch {
      blob = null
    }
    if (seq !== bgSeq || !present) return
    if (!blob) {
      clearBackgrounds()
      return
    }
    addBackground(URL.createObjectURL(blob), direction)
  }

  $effect(() => {
    const track = currentTrack
    const direction = snapshot.trackChangeDirection
    const isPresent = present
    untrack(() => {
      if (!isPresent) {
        bgSeq++
        clearBackgrounds()
        bgTrackId = null
        return
      }
      const id = track?.id ?? null
      if (id === bgTrackId) return
      const first = bgTrackId === null
      bgTrackId = id
      void loadBackgroundFor(track, first ? 'none' : direction)
    })
  })

  /** 背景层的滑动（官方 `MoveToX(0, 500, OutCubic)`）：新层从起点滑到 0；被换下的旧层滑到退场终点后移除。 */
  function bgLayer(node: HTMLElement, layer: BgLayer): { update: (next: BgLayer) => void } {
    let role = layer.role
    if (layer.role === 'in') {
      setProp(node, 'translate', `${layer.fromPx.toFixed(2)}px 0px`)
      void tweenTo(node, 'translate', '0px 0px', BACKGROUND_SLIDE_MS, outCubic)
    }
    return {
      update(next) {
        if (next.role !== 'out' || role === 'out') return
        role = 'out'
        void tweenTo(node, 'translate', `${next.outToPx.toFixed(2)}px 0px`, BACKGROUND_SLIDE_MS, outCubic).then((done) => {
          if (done) removeBackground(next.key)
        })
      },
    }
  }

  // ---- 148：播放列表行的跑马灯只在悬停 / 聚焦那一行滚动（`PlaylistItem.OnHover` / `OnHoverLost`）。
  let hoveredRow = $state<string | null>(null)
  let focusedRow = $state<string | null>(null)

  // ---- 148：整体拖动（`NowPlayingOverlay.cs:501-523` `DragContainer`）------------------------------------------------------------------
  // 在播放器上按住拖动（进度条自己的拖动优先，不算），整个浮层（播放器 + 播放列表）跟着位移向量走，长度缩成 L^0.7（橡皮筋，`rubberBand`）；
  // 松手 800 ms OutElastic 回原位。位移在浮层的本地坐标里（官方单位），所以先除以 s1 再放回去。拖动起点用框架的 `ClickDragDistance` = 10 像素，
  // 没拖起来的按下抬起仍是普通点击；拖起来之后抬起不触发点击（官方拖动消费了这次点击）。
  const DRAG_START_DISTANCE_PX = 10
  let drag: { id: number; x: number; y: number; dragging: boolean } | null = null
  let suppressClick = false

  /** 一个官方单位的像素数（浮层宽 400 单位）。 */
  function overlayUnit(): number {
    return (element?.offsetWidth ?? PLAYER_WIDTH) / PLAYER_WIDTH
  }

  function onPlayerPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || !open) return
    if ((e.target as Element).closest('.np-progress')) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: false }
  }

  function onDragMove(e: PointerEvent): void {
    if (!drag || e.pointerId !== drag.id || !innerEl) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (!drag.dragging) {
      if (Math.hypot(dx, dy) < DRAG_START_DISTANCE_PX) return
      drag.dragging = true
      innerEl.setPointerCapture(e.pointerId)
    }
    const unit = overlayUnit()
    const v = rubberBand(dx / unit, dy / unit)
    setProp(innerEl, 'translate', `${(v.x * unit).toFixed(2)}px ${(v.y * unit).toFixed(2)}px`)
  }

  function endDrag(e: PointerEvent): void {
    if (!drag || e.pointerId !== drag.id) return
    const wasDragging = drag.dragging
    drag = null
    if (!wasDragging || !innerEl) return
    if (innerEl.hasPointerCapture(e.pointerId)) innerEl.releasePointerCapture(e.pointerId)
    suppressClick = true
    setTimeout(() => (suppressClick = false), 0)
    void tweenTo(innerEl, 'translate', '0px 0px', RUBBER_BAND_RECOVER_MS, outElastic)
  }

  /** 拖起来之后抬起的那一下不算点击（捕获阶段拦掉，不让到按钮）。 */
  function onDragClickCapture(e: MouseEvent): void {
    if (!suppressClick) return
    e.stopPropagation()
    e.preventDefault()
  }

  // 每帧刷新填充（官方 `Update()`）。只在浮层挂着时跑。
  $effect(() => {
    if (!present) return
    let raf = 0
    let lastSecond = -1
    const frame = (): void => {
      paintFill()
      if (barEl) {
        const second = Math.floor(shownMs() / 1000)
        if (second !== lastSecond) {
          lastSecond = second
          barEl.setAttribute('aria-valuenow', String(second))
          barEl.setAttribute('aria-valuemax', String(Math.round(jukebox.currentLengthMs() / 1000)))
        }
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  })
</script>

<svelte:window onkeydown={handleWindowKeydown} onkeydowncapture={handleBarKeydown} onkeyup={handleBarKeyup} />

{#if present}
  <!-- 118 A-07：屏幕右上的独立浮层（官方 `OsuGame.cs:1240-1244` Anchor / Origin 都是 TopRight，`Margin = 10`，`NowPlayingOverlay.cs:79-83`），宽 400；
       上面是 130 高的播放器（`:97-216`），队列是它下面隔 10 的另一块（官方 `playlistContainer.Y = player_height + margin`，`:217-221`）。
       起始姿态（收起态）写在内联样式里，挂上后由 PopIn 从这里走到位。 -->
  <div class="jukebox-popover" data-testid="jukebox-popover" data-open={open} bind:this={element} inert={!open} style="opacity: 0">
    <!-- 148：`.np-drag` 就是官方的 `dragContainer`：缩放（进出场）与平移（拖动）是两条独立的属性（`scale` / `translate`），互不覆盖。 -->
    <div
      class="np-drag"
      bind:this={innerEl}
      style="scale: 0.9"
      data-testid="jukebox-drag"
      onpointermove={onDragMove}
      onpointerup={endDrag}
      onpointercancel={endDrag}
      onclickcapture={onDragClickCapture}
      role="presentation"
    >
      {#if $touchTargets}
        <div class="np-header">
          <OverlayHeader title={t(ShellStrings.toolbarJukebox)} onclose={onClose} safeTop={false} testid="now-playing" />
        </div>
      {/if}
      <div class="np-player" onpointerdown={onPlayerPointerDown} role="presentation">
        <!-- 148：播放器背景（官方 `Background`，`:460-499`）：当前谱面的背景图，换曲时左右滑动；没有背景图时不画，露出纯色底。 -->
        {#each bgLayers as layer (layer.key)}
          <div class="np-bg" data-testid="jukebox-bg-layer" data-slide={layer.role} use:bgLayer={layer}>
            <img src={layer.url} alt="" draggable="false" />
          </div>
        {/each}
        <div class="now-playing">
          {#if currentTrack}
            <!-- 148：标题、艺术家是跑马灯（官方 `MarqueeContainer`，`:112-143`）：放不下时以 50 单位 / 秒循环滚动，每圈先停 1000 ms；放得下居中。 -->
            <div class="track-title">
              <Marquee initialDelayMs={1000} contentKey={metadataText(currentTrack.title, currentTrack.titleUnicode)}>
                {#snippet children(filler)}<span data-testid={filler ? undefined : 'jukebox-current-title'}>{metadataText(currentTrack.title, currentTrack.titleUnicode)}</span>{/snippet}
              </Marquee>
            </div>
            <div class="track-artist">
              <Marquee initialDelayMs={1000} contentKey={currentTrack.artist ? metadataText(currentTrack.artist, currentTrack.artistUnicode) : ''}>
                {#snippet children(filler)}<span data-testid={filler ? undefined : 'jukebox-current-artist'}>{currentTrack.artist ? metadataText(currentTrack.artist, currentTrack.artistUnicode) : ''}</span>{/snippet}
              </Marquee>
            </div>
          {:else}
            <p class="track-title track-empty" data-testid="jukebox-empty">{t(ShellStrings.jukeboxNothingToPlay)}</p>
          {/if}
        </div>

        <!-- 底部 55 高的一条（`:144-204`）：中间是上一首 / 播放暂停 / 下一首，左边是随机。 -->
        <div class="transport">
          {#if snapshot.radio}
            <!-- #87 漫游电台：队列是漫游台的流（只进不退、不洗牌），随机钮的位置换成电台标记；在播的那张还在下载时显示缓冲进度。
                 有意偏离官方，见 #87：官方的队列永远是整座库（`MusicController.cs:459-464`）。 -->
            <span class="radio-tag" class:is-buffering={snapshot.radioBuffering !== null} data-testid="jukebox-radio" role="status">
              {#if snapshot.radioBuffering === null}
                {t(ShellStrings.jukeboxRadio)}
              {:else if snapshot.radioBuffering.progress === null}
                {t(ShellStrings.jukeboxBufferingUnknown)}
              {:else}
                {t(ShellStrings.jukeboxBuffering, { percent: Math.round(snapshot.radioBuffering.progress * 100) })}
              {/if}
            </span>
          {:else}
            <button
              type="button"
              class="shuffle"
              class:is-active={snapshot.shuffled}
              onclick={() => jukebox.toggleShuffle()}
              aria-pressed={snapshot.shuffled}
              use:hoverClickSounds={{ set: 'button', tag: 'jukebox-shuffle' }}
              data-testid="jukebox-shuffle"
            >
              {t(ShellStrings.jukeboxShuffle)}
            </button>
          {/if}
          <div class="transport-centre">
            <button
              type="button"
              onclick={() => jukebox.prev()}
              disabled={snapshot.queue.length === 0 || navigationDisabled}
              use:hoverClickSounds={{ set: 'button', enabled: !(snapshot.queue.length === 0 || navigationDisabled), tag: 'jukebox-prev' }}
              data-testid="jukebox-prev"
            >
              {t(ShellStrings.jukeboxPrevious)}
            </button>
            <button
              type="button"
              class="play-pause"
              onclick={() => jukebox.togglePlayPause()}
              disabled={playPauseDisabled}
              use:hoverClickSounds={{ set: 'button', enabled: !playPauseDisabled, tag: 'jukebox-play-pause' }}
              data-testid="jukebox-play-pause"
            >
              {showsPause ? t(ShellStrings.jukeboxPause) : t(ShellStrings.jukeboxPlay)}
            </button>
            <button
              type="button"
              onclick={() => jukebox.next()}
              disabled={snapshot.queue.length === 0 || navigationDisabled}
              use:hoverClickSounds={{ set: 'button', enabled: !(snapshot.queue.length === 0 || navigationDisabled), tag: 'jukebox-next' }}
              data-testid="jukebox-next"
            >
              {t(ShellStrings.jukeboxNext)}
            </button>
          </div>
          <!-- 渠道扩展点（src/channel/hooks.ts）：只有渠道注册了动作才出现，在列表钮左边。 -->
          {#each $nowPlayingActions as action (action.id)}
            <button type="button" class="channel-action" onclick={() => currentTrack && action.run({ setId: currentTrack.id, title: currentTrack.title })} disabled={!currentTrack} aria-label={action.label} title={action.label} data-testid={`jukebox-${action.id}`}><Icon name="asterisk" /></button>
          {/each}
          <!-- 官方列表钮在右侧 27.5 处（`:195-202`）；开着时变黄（`:261`）。 -->
          <button
            type="button"
            class="playlist-toggle"
            class:is-active={playlistOpen}
            onclick={togglePlaylist}
            disabled={navigationDisabled}
            aria-pressed={playlistOpen}
            aria-label={t(ShellStrings.jukeboxPlaylist)}
            title={t(ShellStrings.jukeboxPlaylist)}
            use:hoverClickSounds={{ set: 'button', enabled: !navigationDisabled, tag: 'jukebox-playlist' }}
            data-testid="jukebox-playlist-toggle"
          >
            <Icon name="bars" />
          </button>
        </div>

        <!-- 进度条：贴在播放器底边，高 5、悬停 10（`:205-214`、`:525-545`）。键盘左右键只在指针停在条上或条有焦点时生效。 -->
        <div
          class="np-progress"
          class:np-progress-disabled={seekDisabled}
          bind:this={barEl}
          role="slider"
          tabindex={seekDisabled ? -1 : 0}
          aria-disabled={seekDisabled}
          aria-label={t(ShellStrings.jukeboxSeek)}
          aria-valuemin="0"
          aria-valuemax="0"
          aria-valuenow="0"
          data-testid="jukebox-progress"
          onpointerdown={onBarPointerDown}
          onpointermove={onBarPointerMove}
          onpointerup={onBarPointerUp}
          onpointercancel={onBarPointerCancel}
          onpointerenter={() => setBarHeight(true)}
          onpointerleave={() => setBarHeight(false)}
        >
          <div class="np-progress-fill" bind:this={fillEl} data-testid="jukebox-progress-fill"></div>
        </div>
      </div>

      {#if playlistPresent}
        <!-- 132：播放列表（官方 `PlaylistOverlay`，`:217-221`）。默认收着，列表钮开合；38g：锁定时收起（`updateEnabledStates` 的 `playlist?.Hide()`）。
             起始姿态（高 0、透明）写在内联样式里，由开合动画从这里走到位。 -->
        <div class="np-playlist" bind:this={playlistEl} data-testid="jukebox-playlist" data-open={playlistOpen} style="height: 0px; opacity: 0">
          {#if snapshot.queue.length > 0}
            <ul class="queue" data-testid="jukebox-queue">
              {#each snapshot.queue as track, i (track.id)}
                <li>
                  <!-- 官方 `PlaylistItem`（`PlaylistItem.cs:23-103`）：标题 + 两个空格 + 艺术家（14 粗体、灰 #999）；选中的那一首文字渐变到黄色（100 ms）。 -->
                  <!-- 148：行内文字是跑马灯，只在指针停在行上（含键盘聚焦）时滚动，`InitialMoveDelay = 0`（`PlaylistItem.cs:45-53`、`:116-125`）；平时放不下用省略号收尾。 -->
                  <button
                    type="button"
                    class="queue-item"
                    class:is-current={i === snapshot.currentIndex}
                    onclick={() => jukebox.play(track.id)}
                    onpointerenter={() => (hoveredRow = track.id)}
                    onpointerleave={() => (hoveredRow = hoveredRow === track.id ? null : hoveredRow)}
                    onfocus={() => (focusedRow = track.id)}
                    onblur={() => (focusedRow = focusedRow === track.id ? null : focusedRow)}
                    data-testid="jukebox-queue-item"
                  >
                    <Marquee align="start" initialDelayMs={0} contentKey={metadataText(track.title, track.titleUnicode) + ' / ' + (track.artist ? metadataText(track.artist, track.artistUnicode) : '')} allowScrolling={hoveredRow === track.id || focusedRow === track.id}>
                      {#snippet children(filler)}<span class="queue-title" data-testid={filler ? undefined : 'jukebox-queue-item-title'}>{metadataText(track.title, track.titleUnicode)}</span>{#if track.artist}<span class="queue-artist">{metadataText(track.artist, track.artistUnicode)}</span>{/if}{/snippet}
                    </Marquee>
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="queue-empty">{t(ShellStrings.jukeboxQueueEmpty)}</p>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* 118 A-07：屏幕右上（`OsuGame.cs:1240-1244`），外边距 10、宽 400（`NowPlayingOverlay.cs:38-43`、`:79-83`），尺寸进外层单位 s1（浮层在 `ScalingContainer(Everything)` 里）。
   * 顶边让开工具栏：`top` 由脚本按工具栏显隐写（见上面「跟着工具栏让位」）。 */
  .jukebox-popover {
    position: fixed;
    top: calc(var(--toolbar-height) + var(--s1) * 10);
    right: calc(var(--s1) * 10);
    z-index: 55;
    width: calc(var(--s1) * 400);
    color: var(--text-primary);
    font-family: var(--font-family-base);
  }

  /* #192：触屏的顶栏（标题 + 44 px ×），与播放器同底色、直角。 */
  .np-header {
    background: var(--surface-3);
    border: 1px solid var(--border-default);
    box-shadow: var(--shadow-lg);
  }

  /* 官方 `dragContainer`：以中心为原点缩放（`Anchor = Origin = Centre`，`:90-96`）。 */
  .np-drag {
    display: flex;
    flex-direction: column;
    gap: calc(var(--s1) * 10);
    transform-origin: 50% 50%;
  }

  /* 播放器 130 高、圆角 5、阴影（`:97-108`）。 */
  .np-player {
    position: relative;
    height: calc(var(--s1) * 130);
    border-radius: calc(var(--s1) * 5);
    overflow: hidden;
    background: var(--surface-3);
    user-select: none;
    border: 1px solid var(--border-default);
    box-shadow:
      var(--shadow-inset-highlight),
      var(--shadow-lg);
  }

  /* 148：背景层（官方 `Background`，`NowPlayingOverlay.cs:460-499`）：图填满（cover、居中），整体乘 Gray(150) = 150/255 的亮度（等价于叠 41.2% 黑），
   * 底部 55 高再叠 50% 黑（`bottom_black_area_height`）。层本身在最底，后面的文字与按钮（都是绝对定位）压在它上面。 */
  .np-bg {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .np-bg img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center;
  }
  .np-bg::before,
  .np-bg::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
  }
  .np-bg::before {
    top: 0;
    bottom: 0;
    background: rgb(0 0 0 / 0.412);
  }
  .np-bg::after {
    bottom: 0;
    height: calc(var(--s1) * 55);
    background: rgb(0 0 0 / 0.5);
  }

  /* 播放列表面板：圆角 5、灰 3（#333）底、阴影（`PlaylistOverlay.cs:50-66`）。高度与透明度由脚本的开合动画推进，初值在内联样式里。 */
  .np-playlist {
    box-sizing: border-box;
    overflow: hidden;
    border-radius: calc(var(--s1) * 5);
    background: #333;
    box-shadow: var(--shadow-lg);
  }

  /* 标题：底边在 40 处，25、斜体；艺术家：顶边在 45 处，15、粗斜体；两行都左右各留 15 的内边距、居中（`:112-143`）。 */
  .now-playing {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    /* 148：左右各 15 的内边距由跑马灯自己带（官方 `MarqueeContainer` 的 `Padding`，只参与「溢出与否」的判断，不裁内容）。 */
    text-align: center;
  }

  .track-title {
    box-sizing: border-box;
    /* #136：文字贴底，字形盒下缘超出 40 的框；框往下加高 `--glyph-bleed`、内边距垫回、负外边距收回，文字位置与占位不变。 */
    height: calc(var(--s1) * 40 + var(--glyph-bleed));
    margin: 0 0 calc(var(--glyph-bleed) * -1);
    padding-bottom: var(--glyph-bleed);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    font-size: calc(var(--s1) * 25);
    font-style: italic;
    line-height: 1.15;
    overflow: hidden;
    white-space: nowrap;
  }

  .track-artist {
    margin: calc(var(--s1) * 5) 0 0;
    font-size: calc(var(--s1) * 15);
    font-weight: 700;
    font-style: italic;
    color: var(--text-secondary);
    overflow: hidden;
    white-space: nowrap;
  }

  .track-title.track-empty {
    padding-inline: calc(var(--s1) * 15);
    color: var(--text-muted);
  }

  /* 底部 55 高、扣掉进度条的 10（`:144-151`）；中间一组按钮间距 5，随机钮在左侧 27.5 处（`:187-194`）。 */
  .transport {
    position: absolute;
    left: 0;
    right: 0;
    bottom: calc(var(--s1) * 10);
    height: calc(var(--s1) * 45);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .transport-centre {
    display: flex;
    align-items: center;
    gap: calc(var(--s1) * 5);
  }

  .transport button {
    appearance: none;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    background: var(--surface-4);
    color: var(--text-primary);
    font-family: var(--font-family-base);
    font-size: calc(var(--s1) * 12);
    padding: calc(var(--s1) * 4) calc(var(--s1) * 8);
    cursor: pointer;
    transition: background var(--duration-fast) var(--ease-out-quint);
  }

  .transport button:hover:not(:disabled) {
    background: var(--surface-5);
  }

  .transport button:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* 播放钮比两边大 1.4 倍（`:169-177`）。 */
  .transport .play-pause {
    font-size: calc(var(--s1) * 14);
    padding: calc(var(--s1) * 6) calc(var(--s1) * 14);
    background: var(--accent);
    color: var(--gray-950);
    font-weight: 600;
  }

  .transport .play-pause:hover:not(:disabled) {
    background: var(--accent-strong);
  }

  .transport .shuffle {
    position: absolute;
    left: calc(var(--s1) * 10);
  }

  /* #87 电台标记：占随机钮的位置，不是按钮（无边框、无底色），强调色一条竖线标出「这是漫游台的流」。 */
  .transport .radio-tag {
    position: absolute;
    left: calc(var(--s1) * 10);
    padding-left: calc(var(--s1) * 7);
    border-left: calc(var(--s1) * 2) solid var(--accent);
    color: var(--text-secondary);
    font-family: var(--font-family-base);
    font-size: calc(var(--s1) * 12);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .transport .radio-tag.is-buffering {
    color: var(--accent-subtle);
  }

  .shuffle.is-active {
    border-color: var(--accent);
    color: var(--accent-subtle);
  }

  /* 列表钮在右侧，与随机钮左右对称；开着时变黄，200 ms OutQuint（`NowPlayingOverlay.cs:261`，缓动取 `--ease-out-quint`）。 */
  .transport .channel-action {
    position: absolute;
    right: calc(var(--s1) * 48);
  }

  .transport .playlist-toggle {
    position: absolute;
    right: calc(var(--s1) * 10);
    transition:
      background var(--duration-fast) var(--ease-out-quint),
      color 200ms var(--ease-out-quint);
  }

  .transport .playlist-toggle.is-active {
    color: #fc2;
  }

  /* 列表区：上下留 10、右留 10（`PlaylistOverlay.cs:59-63`，右边给滚动条）；每行高 20（`Playlist.cs:25`、`PlaylistItem.cs:36`）。 */
  .queue {
    box-sizing: border-box;
    list-style: none;
    margin: 0;
    height: 100%;
    padding: calc(var(--s1) * 10) calc(var(--s1) * 10) calc(var(--s1) * 10) 0;
    overflow-y: auto;
    /* 修复轮 10：滚到头不把滚动链交给外层（浮层外的滚轮由 Toolbar 吞，这里截断链式滚动）。 */
    overscroll-behavior: contain;
    /* 滚动条走全站细条（`src/app.css`「全站细滚动条」，#136）：不写 scrollbar-width / scrollbar-color，写了 Chromium 就不认全站的 ::-webkit-scrollbar。 */
  }

  /* 官方 `PlaylistItem`：整行可点，左右各留 15，没有悬停底色（悬停只让过长的文字滚动）；选中项文字 100 ms 渐变到黄色（`:77-91`）。
   * 艺术家的灰 #999 与整行黄色相乘（官方 `FadeColour` 作用在整个容器上），选中时落成 #997a14。 */
  .queue-item {
    display: block;
    box-sizing: border-box;
    width: 100%;
    height: calc(var(--s1) * 20);
    text-align: left;
    appearance: none;
    border: none;
    background: transparent;
    color: #fff;
    font-family: var(--font-family-base);
    font-size: calc(var(--s1) * 16);
    line-height: calc(var(--s1) * 20);
    /* 左右各 15 的内边距由行内的跑马灯自己带（148）；平时放不下的文字它用省略号收尾，悬停 / 聚焦时滚动。 */
    padding: 0;
    cursor: pointer;
    overflow: hidden;
    white-space: nowrap;
    transition: color 100ms linear;
  }

  .queue-artist {
    margin-left: 0.6em;
    font-size: calc(var(--s1) * 14);
    font-weight: 700;
    color: #999;
    transition: color 100ms linear;
  }

  .queue-item.is-current {
    color: #fc2;
  }

  .queue-item.is-current .queue-artist {
    color: #997a14;
  }

  .queue-item:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .queue-empty {
    margin: 0;
    padding: calc(var(--s1) * 10) calc(var(--s1) * 15);
    font-size: calc(var(--s1) * 13);
    color: var(--text-muted);
  }

  /* 进度条：贴在播放器底边，高 5、悬停长到 10（高度由脚本推进）；底 = 官方 `YellowDarker`（#cc6600）50% 不透明，填充 = `Yellow`（#ffcc22）
   * （`NowPlayingOverlay.cs:205-214`，`OsuColour.cs:331`、`:333`）。填充用 scaleX 推进（原点在左），每帧只动合成层。 */
  .np-progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: calc(var(--s1) * 5);
    background: rgba(204, 102, 0, 0.5);
    cursor: pointer;
    touch-action: none;
    outline: none;
  }

  /* 结算页的歌没有 seek 入口：进度条只显示位置，不接指针。 */
  .np-progress-disabled {
    cursor: default;
    pointer-events: none;
  }

  .np-progress:focus-visible {
    box-shadow: inset 0 0 0 2px var(--accent);
  }

  .np-progress-fill {
    width: 100%;
    height: 100%;
    background: #fc2;
    transform: scaleX(0);
    transform-origin: 0 50%;
  }
</style>
