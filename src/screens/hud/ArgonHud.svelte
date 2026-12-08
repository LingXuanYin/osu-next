<script lang="ts">
  // 07b：产品 HUD 的官方 Argon 版（官方默认 HUD 清单 `ArgonSkin.cs:105-280`，`pinned-b11b274d`）。
  // 一件件照官方部件拆开，各自在 `screens/hud/` 下一个组件：两块斜切底板、血条（+ 血条线）、分数、准确率、连击、两份判定误差条、歌曲进度、按键计数器。
  // 游玩屏只管挂载与接线：把成绩快照与进度喂进来；不在这里放任何游玩逻辑。
  //
  // 坐标系：根节点是整个游玩区域，`--hud-u` = 一个官方单位的屏幕像素（参考画布 1024 × 768，取短边，`DrawSizePreservingFillContainer`，`hudLayout.ts` 头注释）。
  // 子件都用 `calc(var(--hud-u) * n)` 写官方的数；右、下锚点贴着真实的屏幕边（容器填满屏幕，不是 4:3 的盒子）。
  //
  // 判定误差条的线由这里喂：成绩快照的 `hitEvents` 是追加的序列（回退时缩短），逐个把新增的命中事件交给 `HitErrorMeterModel`；
  // 序列变短 = 回退（seek / 重算），清线、保留平均（官方 `Clear`，`BarHitErrorMeter.cs:489-494`）。
  // 血条的「失误」（命中判定但血量减少，`ArgonHealthDisplay.cs:141-145`）同样在这里从新增的事件里数出来；旧版血条的闪光读同一串事件里的成功命中数。
  //
  // 39i：旧版皮肤换件。`planHudSkin` 按皮肤链此刻能提供什么，逐件（血条、分数、准确率、连击、按键计数器）定用旧版位图件还是 Argon 内置件，
  // 皮肤的布局 JSON 给了位置就用它的；旧版件的素材在这里一次装好（`legacyHudKit.ts`），装好之前旧版那几件不画（不先闪一下 Argon），装不全的那一件回落内置件。
  // Argon 的两块底板与血条线是血条 / 分数 / 准确率这一组的衬底，组里有旧版件时不画（官方是整容器换，`LegacySkin.cs:426-470`）。
  //
  // 整套旧版布局（`HudSkinPlan.legacyLayout`，五件里至少一件取皮肤位图）：官方的旧版默认容器是一整套（`LegacySkin.cs:426-470`），不与 Argon 件混摆——
  //   · 歌曲进度：旧版圆圈（`LegacySongProgress`），TopRight / CentreRight，X = −准确率绘制盒宽 − 18、Y = 准确率盒上沿 + 盒高 / 2（`:436-444`）；Argon 的条不出现；
  //   · 误差条：一份（#10 A7、A15，官方 12df2e4 之后住在各玩法的旧版容器里）：osu / taiko / mania 是旧版横条、底部居中；catch 是彩色方块条、底部转 −90°、× 1.7；
  //     Argon 的左右两份不出现。误差条的种类与位置全由 `plan.hitErrors` 给（`hudSkinPlan.ts` 的 `defaultHitErrors`），内置外观下 catch 也是左右两份彩色方块条；
  //   · 排行榜：旧版位置（`legacyLeaderboardLayout`，经 `hudLayoutBus` 告诉游玩屏里的排行榜）。
  // 皮肤布局 JSON 里的 `Playfield.json`：`SkinLayoutLayer` 挂在 playfield 的矩形上（`HUDOverlay.cs:252-257`），本站已有的部件按条目的锚点、位置、缩放画。
  //
  // 48j：显隐分两层，照官方 `HUDOverlay`（`pinned-b11b274d`）：
  //   · 主件层（`hud-main`：排行榜（游玩屏经 `children` 传进来，主清单第一项）与上面这些 Argon / 旧版件）是 `hideTargets`（`:178-183`），
  //     `shown`（= 官方 `ShowHud`）变化时 300 ms OutQuint 淡入淡出（`FADE_DURATION` / `FADE_EASING`，`:37-39`、`:220`）。淡出走完之后 `visibility: hidden`：
  //     官方隐藏时 HUD 不收输入（`ShouldBeConsideredForInput`，`:41-50`），件本身照常更新（`AlwaysPresent`）；
  //   · 皮肤的游玩区层（`PlayfieldSkinLayer`）不在 `hideTargets` 里，不随 HUD 隐藏；只有 Cinema 把它 `Hide()`（`ModCinema.cs:40`，没有时长）：`playfieldLayerShown`。
  //     层次照 `HUDOverlay` 的子件顺序（`:118-176`）：主件层在下、游玩区层在上。
  import { onMount, untrack, type Snippet } from 'svelte'
  import { layoutBoxOf, playfieldFrameStyle } from './playfieldFrame.ts'
  import { resolveManiaSkinConfig } from '../../modes/mania/maniaSkinConfig.ts'
  import type { ModeRulesetScoreState } from '../../modes/types.ts'
  import type { KeyCounterStore } from '../../settings/keyCounterStore.ts'
  import KeyCounter from '../../settings/KeyCounter.svelte'
  import { getSetting, subscribeSetting } from '../../settings/store.ts'
  import { SETTINGS_SCHEMA, type KeyCounterStyle } from '../../settings/schema.ts'
  import { currentSkin, registerSkinSwapParticipant } from '../../skin/currentSkin.ts'
  import { layoutLegacyKitText } from '../../skin/legacyFontKit.ts'
  import type { HudFamily, HudRole, SerialisedDrawable } from '../../skin/layout/skinLayoutInfo.ts'
  import ArgonAccuracyCounter from './ArgonAccuracyCounter.svelte'
  import ArgonComboCounter from './ArgonComboCounter.svelte'
  import ArgonHealthDisplay from './ArgonHealthDisplay.svelte'
  import ArgonScoreCounter from './ArgonScoreCounter.svelte'
  import ArgonSongProgress from './ArgonSongProgress.svelte'
  import WatchProgress from '../../replay/WatchProgress.svelte'
  import { bottomRightLiftUnits } from './holdForMenuModel.ts'
  import HitErrorMeter from './HitErrorMeter.svelte'
  import ColourHitErrorMeter from './ColourHitErrorMeter.svelte'
  import LegacyBarHitErrorMeter from './LegacyBarHitErrorMeter.svelte'
  import FlowKeyCounter from './FlowKeyCounter.svelte'
  import { ColourMeterFeed, type ColourMeterEntry } from './colourHitErrorMeterModel.ts'
  import { LegacyBarFeed, legacyBarSpecs, type LegacyBarLine } from './legacyBarHitErrorMeterModel.ts'
  import { FLOW_KEY_COUNTER, flowKeyCounterSettings } from './flowKeyCounterModel.ts'
  import { HitErrorFeed, type MeterLine, type MeterWindow } from './hitErrorMeterModel.ts'
  import { hudLayoutState } from './hudLayoutBus.ts'
  import { PLACEMENTS, WEDGES, type HudMode, type Placement, type ScrollDirection } from './hudLayout.ts'
  import { defaultKeyCounterKind, hitErrorPlanOf, planHudSkin, RULESET_SHORT_NAMES, toPlacement, type HitErrorPlan } from './hudSkinPlan.ts'
  import LegacyAccuracyCounter from './legacy/LegacyAccuracyCounter.svelte'
  import LegacyComboCounter from './legacy/LegacyComboCounter.svelte'
  import LegacyHealthDisplay from './legacy/LegacyHealthDisplay.svelte'
  import LegacyScoreCounter from './legacy/LegacyScoreCounter.svelte'
  import LegacySongProgress from './legacy/LegacySongProgress.svelte'
  import ModDisplay from './ModDisplay.svelte'
  import { TOP_RIGHT_MARGIN, topRightGroupBottom, topRightGroupHeight, topRightGroupY, type DisplayMod } from './modDisplayModel.ts'
  import { legacySongProgressPlacement } from './legacyHudGeometry.ts'
  import { createHudSkinSwap, loadHudKitFor, NO_HUD_KIT, planNeedsLegacyKit } from './hudSkinSwap.ts'
  import type { LegacyHudKit } from './legacyHudKit.ts'
  import SkinLayoutLayer from './SkinLayoutLayer.svelte'
  import { phoneLayout } from '../../shell/phoneLayout.ts'

  interface ProgressProps {
    interactive: boolean
    progress: number
    audioProgress: number
    firstHitMs: number
    lastHitMs: number
    timeMs: number
    objects: readonly { startMs: number; endMs: number }[]
    onSeek: (timeMs: number) => void
  }
  interface Props {
    mode: HudMode
    score: ModeRulesetScoreState
    /** 本局的判定窗清单（`hitWindowsForMeter`）。 */
    meterWindows: readonly MeterWindow[]
    /** mania 的滚动方向（官方连击在上行滚动时换到底边）。 */
    scrollDirection: ScrollDirection
    keyCounterStore: KeyCounterStore
    keyCounterActionIds: readonly string[]
    /** 回放 / Autoplay：按键计数器一律显示（官方 `KeyCounterDisplay.AlwaysVisible = HasReplayLoaded`，122 D-01）。 */
    replayLoaded?: boolean
    songProgress: ProgressProps
    /** 官方 `ShowHud`：主件层显示与否（48j，见头注释）。 */
    shown: boolean
    /** 皮肤的游玩区层显示与否：只有 Cinema 关它（`ModCinema.cs:40`）。 */
    playfieldLayerShown: boolean
    /** 327：playfield 还在追音轨（落后超过 `CATCHING_UP_THRESHOLD_MS`）。追帧中判定只攒着、不建线，追上那一帧一次建成（见下面的 effect）。 */
    catchingUp?: boolean
    /** 327：观看中的每次 seek 与跳过前奏各加一。变了就清线与攒着的判定（官方 `GameplayClockContainer.OnSeek += Clear`，`HitErrorMeter.cs:45-46`）；平均不动。 */
    seekSerial?: number
    /** 主件层最前面的件（游玩屏的排行榜）。 */
    children?: Snippet
    /** 36：右上角 mod 显示要画的图标（已按官方 `AsOrdered` 排好）；空 = 不画。 */
    mods?: readonly DisplayMod[]
    /** 36：HUD 对玩家可见了（过了入场）：mod 显示的计时（强制展开 1200 ms、实况淡出 2000 ms）从这一刻起。预热副本传 false。 */
    revealed?: boolean
    /** 36：右上元素组（官方 `TopRightElements`）的绘制底边，官方单位、距 HUD 顶；回放设置的齿轮贴着它（`ReplaySettingsOverlay.cs:111`）。每次变化通知；预热副本不传。 */
    onTopRightBottom?: (units: number) => void
    /** 13hm：右下元素组（按住以暂停按钮）被抬高的官方单位（`holdForMenuModel.ts` 的 `bottomRightLiftUnits`）。 */
    onBottomRightLift?: (units: number) => void
    /** #158：游玩时钟暂停（官方 `GameplayClockContainer.IsPaused`）：Flow 按键计数器的条停住（`FlowKeyCounter.cs:147-153`）。 */
    paused?: boolean
  }
  let { mode, score, meterWindows, scrollDirection, keyCounterStore, keyCounterActionIds, replayLoaded = false, songProgress, shown, playfieldLayerShown, catchingUp = false, seekSerial = 0, children, mods = [], revealed = false, onTopRightBottom, onBottomRightLift, paused = false }: Props = $props()

  // 皮肤计划与旧版素材套件：挂载时按当前皮肤定一次；游玩中改「谱面皮肤」「谱面颜色」时（48u）作为两段式换层的参与方（order 1，在纹理桥之后）整份换掉：
  // prepare 按目标开关下的皮肤快照算好计划、装好素材（期间继续画旧的），commit 与纹理桥、渲染器在同一个同步段里换上，不先画一帧旧、不闪缺图（107，`hudSkinSwap.ts`）。
  // 其余的皮肤切换（换皮肤、导入）游玩中仍然挂起到离开游玩屏，不经这里。
  let plan = $state.raw(untrack(() => planHudSkin(currentSkin, mode)))
  let kit = $state<LegacyHudKit | null>(null)
  /** 每次换层提交加一：挂载时那次装素材还没回来就被换层越过的话，它迟到的结果不许盖掉换层给的新套件。 */
  let kitGeneration = 0

  onMount(() => {
    let alive = true
    const generation = kitGeneration
    if (!planNeedsLegacyKit(plan)) {
      kit = NO_HUD_KIT
    } else {
      void loadHudKitFor(currentSkin, plan).then((loaded) => {
        if (alive && generation === kitGeneration) kit = loaded
      })
    }
    const swap = createHudSkinSwap(untrack(() => mode))
    const unregister = registerSkinSwapParticipant(
      {
        prepare: (staged) => swap.prepare(staged),
        commit(staged) {
          const next = swap.take(staged)
          if (next === null || !alive) return
          kitGeneration++
          plan = next.plan
          kit = next.kit
        },
        abort: (staged) => swap.abort(staged),
      },
      1,
    )
    return () => {
      alive = false
      unregister()
    }
  })

  // 装好之后每件的最终族：计划说旧版、素材也装全了才用旧版；装之前计划里的旧版件先不画。
  const loaded = $derived(kit !== null)
  const legacyHealth = $derived(plan.health.family === 'legacy' ? (kit?.health ?? null) : null)
  const legacyScore = $derived(plan.score.family === 'legacy' ? (kit?.score ?? null) : null)
  const legacyAccuracy = $derived(plan.accuracy.family === 'legacy' ? (kit?.score ?? null) : null)
  const legacyCombo = $derived(plan.combo.family === 'legacy' ? (kit?.combo ?? null) : null)
  const legacyKeys = $derived(plan.keyCounter.family === 'legacy' ? (kit?.keys ?? null) : null)
  const arrived = (planned: boolean, legacy: unknown): 'legacy' | 'builtin' | 'waiting' => (!planned ? 'builtin' : legacy !== null ? 'legacy' : loaded ? 'builtin' : 'waiting')
  const healthFamily = $derived(arrived(plan.health.family === 'legacy', legacyHealth))
  const scoreFamily = $derived(arrived(plan.score.family === 'legacy', legacyScore))
  const accuracyFamily = $derived(arrived(plan.accuracy.family === 'legacy', legacyAccuracy))
  const comboFamily = $derived(arrived(plan.combo.family === 'legacy', legacyCombo))
  const keysFamily = $derived(arrived(plan.keyCounter.family === 'legacy', legacyKeys))
  /** 衬底只在三件都是内置外观时画（还在装的旧版件算旧版，免得先画后撤）。 */
  const showDecor = $derived(healthFamily === 'builtin' && scoreFamily === 'builtin' && accuracyFamily === 'builtin')

  // ---- 整套旧版布局：排行榜、歌曲进度的位置要别处的尺寸 ----
  /** 旧版连击那一行的高（官方 `combo.DrawHeight`，不含边距）；osu / taiko 的旧版排行榜位置要它。 */
  const comboHeight = $derived(legacyCombo === null || mode === 'mania' ? null : layoutLegacyKitText(legacyCombo, '0x', false).height)
  const comboPending = $derived(plan.combo.family === 'legacy' && comboFamily === 'waiting')
  // 同步写一次初值（排行榜与本组件同一帧挂载，不先画在 Argon 的位置再跳），素材装好之后由下面的 effect 更新。
  untrack(() => hudLayoutState.set({ mode, legacyLayout: plan.legacyLayout, rulesetProvided: plan.rulesetProvided, comboHeight: null, comboPending: plan.combo.family === 'legacy' }))
  $effect(() => {
    hudLayoutState.set({ mode, legacyLayout: plan.legacyLayout, rulesetProvided: plan.rulesetProvided, comboHeight, comboPending })
  })
  onMount(() => () => hudLayoutState.set(null))

  // 旧版歌曲进度的位置取准确率那一件的绘制盒（官方 `ScreenSpaceDrawQuad`：含缩放、不含边距；单位 = 官方单位）。
  // 量渲染出来的盒（旧版 / 内置两种准确率都是 `data-hud-quad="accuracy"`），而不是在这里重算一遍它的排版；量的是与根节点的比值，入场的缩放动画不影响。
  let rootEl: HTMLDivElement | undefined = $state()
  let accuracyQuad = $state<{ top: number; width: number; height: number } | null>(null)
  function measureAccuracy(): void {
    const root = rootEl
    const quad = root?.querySelector<HTMLElement>('[data-hud-quad="accuracy"]')
    if (!root || !quad) return
    const r = root.getBoundingClientRect()
    const q = quad.getBoundingClientRect()
    const u = Math.min(r.width / 1024, r.height / 768)
    if (u <= 0) return
    accuracyQuad = { top: (q.top - r.top) / u, width: q.width / u, height: q.height / u }
  }
  $effect(() => {
    void accuracyFamily
    void loaded
    const root = rootEl
    const quad = root?.querySelector('[data-hud-quad="accuracy"]')
    if (!root || !quad || !plan.legacyLayout) return
    const observer = new ResizeObserver(measureAccuracy)
    observer.observe(root)
    observer.observe(quad)
    // 268：同 `measurePlayfield`，不在挂载的任务里当场量，等 `observe` 之后的第一次通知（本帧布局之后、绘制之前）。
    return () => observer.disconnect()
  })
  // 36：右上元素组（官方 `TopRightElements`，`HUDOverlay.cs:260-273`）。官方把它摆在「最低的右上元素」的底边下面：主 HUD 里本站有的右上锚点的件只有准确率（已知差距：官方默认 Argon 在准确率下方还有 `ArgonPerformancePointsCounter`，`ArgonSkin.cs:203-208`、`:271`，本站没有 PP 计数器，所以这一组的 Y 比官方高，跟踪见 #55）
  // （分数 / 血条在左上，歌曲进度在下边，误差条在中线，按键计数器在右下；旧版血条被排除，`:302-303`）。量渲染出来的准确率盒的 AABB 底边（含缩放），
  // 与上面的 `measureAccuracy` 同一个办法：量与根节点的比值，入场缩放不影响。皮肤的游玩区层（`Playfield.json`）不参与（官方只扫 `mainComponents` 与 `rulesetComponents`，`:265-268`）。
  let topRightLowest = $state<number | null>(null)
  let hudHeightUnits = $state(768)
  function measureTopRight(): void {
    const root = rootEl
    if (!root) return
    const r = root.getBoundingClientRect()
    const u = Math.min(r.width / 1024, r.height / 768)
    if (u <= 0) return
    hudHeightUnits = r.height / u
    const quad = root.querySelector<HTMLElement>('[data-hud-quad="accuracy"]')
    // 官方只数 `Anchor` 含上边、且（右上锚点或横向相对尺寸）的件（`HUDOverlay.cs:299-318`）：默认的 Argon / 旧版位置都是右上；皮肤布局把它挪到别的锚点时不数，Y 回 0。
    const placement = plan.accuracy.placement
    const topRight = placement === null || (placement.anchor.y === 0 && placement.anchor.x === 1)
    topRightLowest = quad && topRight ? (quad.getBoundingClientRect().bottom - r.top) / u : null
  }
  $effect(() => {
    void accuracyFamily
    void loaded
    void plan
    const root = rootEl
    if (!root) return
    const observer = new ResizeObserver(measureTopRight)
    observer.observe(root)
    const quad = root.querySelector('[data-hud-quad="accuracy"]')
    if (quad) observer.observe(quad)
    return () => observer.disconnect()
  })
  const topRightGroupYUnits = $derived(topRightGroupY(topRightLowest, hudHeightUnits, topRightGroupHeight(mods.length)))
  const topRightBottomUnits = $derived(topRightGroupBottom(topRightGroupYUnits, mods.length))
  $effect(() => {
    onTopRightBottom?.(topRightBottomUnits)
  })
  // 按键计数器此刻显不显示（官方 `KeyCounterDisplay.UpdateVisibility`：回放或设置「始终显示按键计数器」，`KeyCounterDisplay.cs:70-80`；与 `KeyCounter.svelte` 同一个判据）。
  let keyCounterConfigShown = $state(getSetting(SETTINGS_SCHEMA.keyCounterEnabled))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.keyCounterEnabled, (v) => (keyCounterConfigShown = v)))
  // #158：默认位置上画经典还是 Flow 计数器（设置「按键计数器样式」；皮肤布局 JSON 写明了计数器时以皮肤为准，`defaultKeyCounterKind`）。
  // Flow 版的位置照官方默认按键计数器（`PLACEMENTS.keyCounter`，`ArgonSkin.cs:239-241`），设置取官方缺省（`FlowKeyCounterDisplay.cs:14-30`）。
  let keyCounterStyle = $state<KeyCounterStyle>(getSetting(SETTINGS_SCHEMA.keyCounterStyle))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.keyCounterStyle, (v) => (keyCounterStyle = v)))
  const defaultKeysKind = $derived(defaultKeyCounterKind(plan, keyCounterStyle))
  const defaultFlowSettings = flowKeyCounterSettings({})
  const bottomRightLift = $derived(
    defaultKeysKind === 'flow'
      ? bottomRightLiftUnits({ family: 'builtin', visible: true, placement: null, shown: replayLoaded || keyCounterConfigShown, height: FLOW_KEY_COUNTER.height })
      : bottomRightLiftUnits({ ...plan.keyCounter, shown: replayLoaded || keyCounterConfigShown }),
  )
  $effect(() => {
    onBottomRightLift?.(bottomRightLift)
  })

  /** 误差条的 testid 后缀：默认的两份是 left / right、旧版那一份是 legacy；布局 JSON 给的第 n 份是 json{n}。 */
  function meterSide(p: Placement, i: number): string {
    if (p === PLACEMENTS.hitErrorLeft) return 'left'
    if (p === PLACEMENTS.hitErrorRight) return 'right'
    if (p === PLACEMENTS.legacyBarHitError || p === PLACEMENTS.colourHitErrorLegacy) return 'legacy'
    return `json${i}`
  }

  /**
   * #170：旧版布局下另挂的可交互进度条（见 `legacyWatchProgress`）不压任何旧版 HUD 件，常态与悬停变高（10 → 35，`WatchProgress.svelte`）都一样：
   * 贴底边、只占底部居中旧版横条误差条右侧之外的那一段——左缘 = 屏幕正中 + 误差条半宽（`legacyBarSpecs` 的宽度，随判定窗变）+ 间隙 10，右缘、底缘各离屏幕边 10
   * （同 Argon 歌曲进度的底边距，`PLACEMENTS.songProgress`）。选右侧而不是左右两段：左下是旧版连击数（`OsuLegacySkinTransformer.cs:85-89`，宽度随连击数变），
   * 右下在旧版布局里没有件（按键计数器从右侧正中往上 64 处起往下排，`:71-73`；计分、HP 在上边）。也不放误差条下方：误差条贴着底边（BottomCentre，`OsuLegacySkinTransformer.cs:109-113`、`LegacySkin.cs:425-429`），下面没有空间。
   */
  const LEGACY_WATCH_PROGRESS_EDGE = 10
  const legacyWatchProgressStyle = $derived.by(() => {
    const legacyBar = plan.hitErrors.some((m) => m.kind === 'legacyBar' && m.placement === PLACEMENTS.legacyBarHitError)
    const half = legacyBar ? legacyBarSpecs(meterWindows).width / 2 : 0
    const e = LEGACY_WATCH_PROGRESS_EDGE
    return `left:calc(50% + var(--hud-u) * ${half + e});right:calc(var(--hud-u) * ${e});bottom:calc(var(--hud-u) * ${e})`
  })
  const progressPlacement = $derived(plan.songProgress.placement ?? (accuracyQuad === null ? null : legacySongProgressPlacement(accuracyQuad)))

  // `Playfield.json` 的外框：playfield 的矩形（官方 `SkinnableComponentScreenSpaceDrawQuad`，`HUDOverlay.cs:252-257`）。
  // osu：playfield 边框那 512 × 384（`OsuPlayfield.cs:51`）；其余玩法用整个游玩舞台（偏离，见规则表）。
  // 量布局坐标（`playfieldFrame.ts`）：根节点在 `.hud` 的入场 / 失败缩放下、舞台不缩，`getBoundingClientRect` 的比值是错的，ResizeObserver 又不会因变换重量（248）。
  let playfieldFrame = $state('')
  function measurePlayfield(): void {
    const root = rootEl
    const stage = document.querySelector<HTMLElement>('[data-testid="playfield-stage"]')
    if (!root || !stage) return
    const frame = playfieldFrameStyle(layoutBoxOf(root), { ...layoutBoxOf(stage), clientWidth: stage.clientWidth, clientHeight: stage.clientHeight }, untrack(() => mode) === 'osu')
    if (frame !== null) playfieldFrame = frame
  }
  // 268：挂载时不当场量。`offsetLeft` 在挂载的任务里读会把刚挂上的 HUD 整页同步布局一遍（预热副本 12–13 ms、真 HUD 18–25 ms）；
  // `observe` 之后第一次通知在本帧布局算完之后、绘制之前送达，在那里量布局已经是干净的，首帧画出来的外框照样是对的。
  onMount(() => {
    const observer = new ResizeObserver(measurePlayfield)
    if (rootEl) observer.observe(rootEl)
    const stage = document.querySelector('[data-testid="playfield-stage"]')
    if (stage) observer.observe(stage)
    return () => observer.disconnect()
  })

  // mania 的旧版连击：位置取皮肤 `[Mania]` 段的 `ComboPosition`、弹出副本着 `ColourBreak`（`ManiaLegacySkinTransformer.cs:105-110`、`LegacyManiaComboCounter.cs:73`）。列数 = 按键计数器的动作数。
  const maniaSkin = untrack(() => (mode === 'mania' ? resolveManiaSkinConfig(keyCounterActionIds.length) : null))
  const breakColour = maniaSkin?.customColours.ColourBreak

  // 误差条的数据流（`HitErrorFeed`，纯函数，见 `hitErrorMeterModel.ts`）。327：追帧中（`catchingUp`）新判定只攒进缓冲、平均逐条累加，
  // 追上的那一帧缓冲一次建成线；`seekSerial` 变了（观看中的 seek 或跳过前奏）清线与缓冲，平均不动。`catchingUp` 与 `seekSerial` 都在 effect 里直接读（不进 untrack），
  // 所以即使这一帧没有新判定，追上时的翻转也会让 effect 跑一次、把缓冲建成线。
  const feed = new HitErrorFeed(untrack(() => meterWindows))
  let lines = $state<MeterLine[]>([])
  let average = $state(0)
  let missCount = $state(0)
  let hitCount = $state(0)
  let revertCount = $state(0)
  let seenSeek = untrack(() => seekSerial)

  // #10 A7、A15：彩色方块条与旧版横条各有自己的数据流（收的判定、寿命、浮动平均都与竖条不同）。按需建：彩色方块条按块数各一份（同块数的几份共用），
  // 旧版横条一份；游玩中途（换皮肤）才建的从此刻的判定列表末尾起收，不补画之前的。
  const colourFeeds = new Map<number, ColourMeterFeed>()
  let colourEntries = $state<ReadonlyMap<number, readonly ColourMeterEntry[]>>(new Map())
  let legacyBarFeed: LegacyBarFeed | null = null
  let legacyLines = $state<readonly LegacyBarLine[]>([])
  let legacyFloating = $state(0)
  /** 主件层与 `Playfield.json` 里用得到的彩色方块条块数、要不要旧版横条。 */
  function neededFeeds(): { counts: Set<number>; legacyBar: boolean } {
    const counts = new Set<number>()
    let legacyBar = false
    for (const m of plan.hitErrors) {
      if (m.kind === 'colour' && m.colour) counts.add(m.colour.count)
      if (m.kind === 'legacyBar') legacyBar = true
    }
    for (const layer of currentSkin.legacyLayers()) {
      const list = layer.getLayout('Playfield')?.drawableInfo.get(RULESET_SHORT_NAMES[mode])
      if (list === undefined) continue
      for (const entry of list) {
        const m = hitErrorPlanOf(entry)
        if (m?.kind === 'colour' && m.colour) counts.add(m.colour.count)
        if (m?.kind === 'legacyBar') legacyBar = true
      }
      break
    }
    return { counts, legacyBar }
  }

  $effect(() => {
    const events = score.hitEvents
    const behind = catchingUp
    const seek = seekSerial
    void plan
    const now = performance.now()
    untrack(() => {
      let changed = false
      const needed = neededFeeds()
      for (const count of needed.counts) if (!colourFeeds.has(count)) colourFeeds.set(count, new ColourMeterFeed(count, events.length))
      if (needed.legacyBar && legacyBarFeed === null) legacyBarFeed = new LegacyBarFeed(meterWindows, events.length)
      if (seek !== seenSeek) {
        feed.clear()
        for (const f of colourFeeds.values()) f.clear()
        legacyBarFeed?.clear()
        seenSeek = seek
        changed = true
      }
      let colourChanged = false
      for (const f of colourFeeds.values()) if (f.feed(events, now)) colourChanged = true
      if (colourChanged || changed) colourEntries = new Map([...colourFeeds].map(([count, f]) => [count, [...f.entries]]))
      if (legacyBarFeed !== null && (legacyBarFeed.feed(events, now) || changed)) {
        legacyLines = [...legacyBarFeed.lines]
        legacyFloating = legacyBarFeed.floatingError
      }
      if (feed.feed(events, now, behind)) changed = true
      if (missCount !== feed.misses) missCount = feed.misses
      if (hitCount !== feed.hits) hitCount = feed.hits
      if (revertCount !== feed.reverts) revertCount = feed.reverts
      if (changed) {
        lines = [...feed.meter.lines]
        average = feed.meter.average
      }
    })
  })
</script>

{#snippet legacyWatchProgress()}
  <!-- #170：旧版歌曲进度（官方 `LegacySongProgress`）不接输入（`LegacySongProgress.cs:19-20`），官方在旧版皮肤下观看时没有可拖的进度条。
       本站在观看、Autoplay、电台自动在手（`songProgress.interactive`）时另挂一条可交互的进度条（`WatchProgress`），贴底边、在旧版横条误差条右侧
       （位置与理由见 `legacyWatchProgressStyle`），不压任何旧版 HUD 件；旧版圆圈照旧在。有意偏离官方，见 #170：不挂的话玩家在旧版皮肤下没法点拖快进。 -->
  {#if songProgress.interactive}
    <div class="legacy-watch-progress" data-testid="hud-legacy-watch-progress" style={legacyWatchProgressStyle}>
      <WatchProgress interactive progress={songProgress.progress} audioProgress={songProgress.audioProgress} firstHitMs={songProgress.firstHitMs} lastHitMs={songProgress.lastHitMs} onSeek={songProgress.onSeek} />
    </div>
  {/if}
{/snippet}

{#snippet playfieldRole(entry: SerialisedDrawable, component: { role: HudRole; family: HudFamily })}
  {@const placement = toPlacement(entry)}
  {#if component.role === 'score'}
    {#if component.family === 'legacy' && kit?.score}
      <LegacyScoreCounter value={score.totalScore} kit={kit.score} {placement} />
    {:else}
      <ArgonScoreCounter value={score.totalScore} {placement} />
    {/if}
  {:else if component.role === 'accuracy'}
    {#if component.family === 'legacy' && kit?.score}
      <LegacyAccuracyCounter value={score.accuracy} kit={kit.score} {placement} />
    {:else}
      <ArgonAccuracyCounter value={score.accuracy} {placement} />
    {/if}
  {:else if component.role === 'combo'}
    {#if component.family === 'legacy' && kit?.combo}
      <LegacyComboCounter value={score.combo} kit={kit.combo} kind={mode === 'mania' ? 'mania' : 'default'} {scrollDirection} {placement} />
    {:else}
      <ArgonComboCounter value={score.combo} {mode} {scrollDirection} {placement} />
    {/if}
  {:else if component.role === 'health'}
    {#if component.family === 'legacy' && kit?.health}
      <LegacyHealthDisplay health={score.health} kit={kit.health} {hitCount} {placement} />
    {:else}
      <ArgonHealthDisplay health={score.health} {missCount} {hitCount} reverts={revertCount} {placement} showLine={false} />
    {/if}
  {:else if component.role === 'keyCounter'}
    <KeyCounter store={keyCounterStore} actionIds={keyCounterActionIds} alwaysVisible={replayLoaded} {placement} legacy={component.family === 'legacy' ? (kit?.keys ?? undefined) : undefined} />
  {:else if component.role === 'songProgress'}
    {#if component.family === 'legacy'}
      <LegacySongProgress {placement} timeMs={songProgress.timeMs} firstHitMs={songProgress.firstHitMs} lastHitMs={songProgress.lastHitMs} judged={score.judgedCount} total={score.totalCount} />
      {@render legacyWatchProgress()}
    {:else}
      <ArgonSongProgress {...songProgress} judged={score.judgedCount} total={score.totalCount} {placement} />
    {/if}
  {:else if component.role === 'hitError'}
    {@const meter = hitErrorPlanOf(entry)}
    {#if meter}
      {@render hitErrorMeter(meter, 'playfield')}
    {/if}
  {:else if component.role === 'flowKeyCounter'}
    <FlowKeyCounter store={keyCounterStore} actionIds={keyCounterActionIds} alwaysVisible={replayLoaded} {placement} settings={flowKeyCounterSettings(entry.settings)} {paused} />
  {/if}
{/snippet}

<!-- #10 A7、A15：一份误差条，按种类画（竖条 / 彩色方块条 / 旧版横条）。 -->
{#snippet hitErrorMeter(meter: HitErrorPlan, side: string)}
  {#if meter.kind === 'colour' && meter.colour}
    <ColourHitErrorMeter {side} entries={colourEntries.get(meter.colour.count) ?? []} settings={meter.colour} placement={meter.placement} />
  {:else if meter.kind === 'legacyBar'}
    <LegacyBarHitErrorMeter {side} windows={meterWindows} lines={legacyLines} floatingError={legacyFloating} placement={meter.placement} />
  {:else}
    <HitErrorMeter {side} placement={meter.placement} windows={meterWindows} {lines} {average} />
  {/if}
{/snippet}

<!-- 343：标记声明整棵子树都不能被点到。回放观看时进度条可交互（自己能被点），这时不标，hoverWatch 对这个根退回逐条判断。 -->
<div class="hud-root" data-testid="hud-root" data-hit-inert={songProgress.interactive ? undefined : ''} data-mode={mode} data-layout={plan.legacyLayout ? 'legacy' : 'argon'} data-phone-layout={$phoneLayout ?? undefined} bind:this={rootEl}>
  <div class="hud-main" class:hud-main-hidden={!shown} data-testid="hud-main" data-shown={shown}>
    {@render children?.()}
    {#if showDecor}
      {#each WEDGES as wedge, i (i)}
        <div
          class="wedge"
          data-testid="hud-wedge"
          style:left={`calc(var(--hud-u) * ${wedge.x})`}
          style:top={`calc(var(--hud-u) * ${wedge.y})`}
          style:width={`calc(var(--hud-u) * ${wedge.width})`}
          style:height={`calc(var(--hud-u) * ${wedge.height})`}
          style:transform={`matrix(1, 0, ${-wedge.shear}, 1, 0, 0)`}
        ></div>
      {/each}
    {/if}
    {#if healthFamily === 'builtin'}
      <ArgonHealthDisplay health={score.health} {missCount} {hitCount} reverts={revertCount} placement={plan.health.placement} showLine={showDecor} />
    {/if}
    {#if scoreFamily === 'builtin'}
      <ArgonScoreCounter value={score.totalScore} placement={plan.score.placement} />
    {:else if legacyScore}
      <LegacyScoreCounter value={score.totalScore} kit={legacyScore} placement={plan.score.placement} />
    {/if}
    {#if accuracyFamily === 'builtin'}
      <ArgonAccuracyCounter value={score.accuracy} placement={plan.accuracy.placement} />
    {:else if legacyAccuracy}
      <LegacyAccuracyCounter value={score.accuracy} kit={legacyAccuracy} placement={plan.accuracy.placement} />
    {/if}
    {#if plan.combo.visible}
      {#if comboFamily === 'builtin'}
        <ArgonComboCounter value={score.combo} {mode} {scrollDirection} placement={plan.combo.placement} />
      {:else if legacyCombo}
        <LegacyComboCounter
          value={score.combo}
          kit={legacyCombo}
          kind={mode === 'mania' ? 'mania' : 'default'}
          {scrollDirection}
          placement={plan.combo.placement}
          maniaComboPosition={maniaSkin?.comboPosition}
          breakColour={breakColour === undefined ? undefined : { r: breakColour.r, g: breakColour.g, b: breakColour.b }}
        />
      {/if}
    {/if}
    {#each plan.hitErrors as meter, i (i)}
      {@render hitErrorMeter(meter, meterSide(meter.placement, i))}
    {/each}
    {#each plan.flowKeyCounters as flow, i (i)}
      <FlowKeyCounter store={keyCounterStore} actionIds={keyCounterActionIds} alwaysVisible={replayLoaded} placement={flow.placement} settings={flow.settings} {paused} index={i} />
    {/each}
    {#if defaultKeysKind === 'flow'}
      <FlowKeyCounter store={keyCounterStore} actionIds={keyCounterActionIds} alwaysVisible={replayLoaded} placement={PLACEMENTS.keyCounter} settings={defaultFlowSettings} {paused} index="default" />
    {:else if keysFamily === 'builtin'}
      <KeyCounter store={keyCounterStore} actionIds={keyCounterActionIds} alwaysVisible={replayLoaded} placement={plan.keyCounter.placement} />
    {:else if legacyKeys}
      <KeyCounter store={keyCounterStore} actionIds={keyCounterActionIds} alwaysVisible={replayLoaded} placement={plan.keyCounter.placement} legacy={legacyKeys} />
    {/if}
    {#if plan.songProgress.family === 'legacy'}
      {#if progressPlacement}
        <LegacySongProgress placement={progressPlacement} timeMs={songProgress.timeMs} firstHitMs={songProgress.firstHitMs} lastHitMs={songProgress.lastHitMs} judged={score.judgedCount} total={score.totalCount} />
      {/if}
      {@render legacyWatchProgress()}
    {:else}
      <ArgonSongProgress {...songProgress} judged={score.judgedCount} total={score.totalCount} placement={plan.songProgress.placement} />
    {/if}
    <!-- 官方旧版血条在旧版容器里最前（"to match stable, health bars are in front of everything else"，`LegacySkin.cs:466-468`）：主件层的最后。 -->
    {#if legacyHealth}
      <LegacyHealthDisplay health={score.health} kit={legacyHealth} {hitCount} placement={plan.health.placement} />
    {/if}
    <!-- 36：右上元素组里的 mod 显示（官方 `TopRightElements` ⊃ `ModDisplay`，`HUDOverlay.cs:137-152`），随主件层一起显隐（`hideTargets`，`:178`）。 -->
    <ModDisplay {mods} top={topRightGroupYUnits + TOP_RIGHT_MARGIN} {replayLoaded} {revealed} />
  </div>
  <div class="hud-playfield-layer" class:hud-playfield-layer-hidden={!playfieldLayerShown} data-testid="hud-playfield-layer" data-shown={playfieldLayerShown}>
    <SkinLayoutLayer container="Playfield" ruleset={RULESET_SHORT_NAMES[mode]} frame={playfieldFrame} role={playfieldRole} />
  </div>
</div>

<style>
  .legacy-watch-progress {
    position: absolute;
  }

  .hud-root {
    position: absolute;
    inset: 0;
    container-type: size;
    /* 一个官方单位的屏幕像素（同排行榜的 `--gl-u`）。 */
    --hud-u: min(calc(100cqw / 1024), calc(100cqh / 768));
    /* #192：读数文字（分数、准确率、连击的数码管字形与小标签）用的单位。平时就是 `--hud-u`；手机竖屏下 `--hud-u` 按 1024 宽算只剩 0.38 px，
     * 数字只有 8–9 px 高，这里给它一个下限，件的位置仍按 `--hud-u`（锚点、边距照官方），只是字变大、从各自的原点往外长。 */
    --hud-text-u: var(--hud-u);
    /* 小标签（「准确率」「连击」）与歌曲进度时间的最小字号、连击整块上抬的距离：平时为 0（不起作用）。 */
    --hud-label-min: 0px;
    --hud-time-min: 0px;
    --hud-combo-lift: 0px;
    pointer-events: none;
    color: #fff;
    font-family: var(--font-family-base);
  }

  /* #192 手机竖屏的读数下限：数码管字形 26 单位高 → 至少 16 px；标签至少 10 px；歌曲进度的时间至少 13 px。
   * 连击（左下，原点在左下角）整块上抬 16 px，越过歌曲进度左端那一行时间：竖屏的单位小，时间文字按官方的分辨率字号公式算出来比单位大一截，原位会压在连击上。 */
  .hud-root[data-phone-layout='portrait'] {
    --hud-text-u: max(var(--hud-u), 0.62px);
    --hud-label-min: 10px;
    --hud-time-min: 13px;
    --hud-combo-lift: 16px;
  }

  /* 48j：主件层与游玩区层都铺满根节点（子件的位置、`Playfield.json` 外框的百分比都相对根节点，套这一层不改它们）。 */
  .hud-main,
  .hud-playfield-layer {
    position: absolute;
    inset: 0;
  }

  /* 主件层的显隐：`FadeTo(…, 300, OutQuint)`（`HUDOverlay.cs:220`）；隐藏时淡出走完再 `visibility: hidden`，显示时立即可见、再淡入。 */
  .hud-main {
    opacity: 1;
    transition:
      opacity 300ms var(--ease-out-quint),
      visibility 0s linear 0s;
  }

  .hud-main-hidden {
    opacity: 0;
    visibility: hidden;
    transition:
      opacity 300ms var(--ease-out-quint),
      visibility 0s linear 300ms;
  }

  /* Cinema 的 `PlayfieldSkinLayer.Hide()`：没有时长。 */
  .hud-playfield-layer-hidden {
    visibility: hidden;
  }

  /* 斜切底板（`ArgonWedgePiece.cs`）：圆角 10、竖向渐变（强调色透明度 0 → 0.25）、斜切 0.8（`:36-45`）；强调色取 HUD 的 `--hud-accent`（不抄官方蓝 #66CCFF）。 */
  .wedge {
    position: absolute;
    transform-origin: 0 0;
    border-radius: calc(var(--hud-u) * 10);
    background: linear-gradient(to bottom, color-mix(in srgb, var(--hud-accent) 0%, transparent), color-mix(in srgb, var(--hud-accent) 25%, transparent));
  }
</style>
