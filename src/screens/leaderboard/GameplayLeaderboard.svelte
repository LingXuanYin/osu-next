<script lang="ts">
  // 游玩内实时排行榜（官方 `DrawableGameplayLeaderboard`，Argon 的 HUD 清单第一项）：跟自己的历史成绩实时较劲。
  //
  // 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`；leader 2026-09-13 核实，票 40）：
  //
  //   | 事实 | 出处 |
  //   | --- | --- |
  //   | Argon 的 HUD 清单里**有**排行榜：`MainHUDComponents`（ruleset 非空分支）的 `Children` 第一项就是 `new DrawableGameplayLeaderboard()`，布局回调里定位到 `Position = (36, 115)`。票面原先说的「Argon 硬编码 HUD 清单不含排行榜」不成立，设置默认开与 Argon 布局之间没有需要调和的矛盾 | `osu.Game/Skinning/ArgonSkin.cs:109-139` |
  //   | 设置 `OsuSetting.GameplayLeaderboard` 默认 true，在设置页 Gameplay → HUD；它是 `CreateTrackedSettings()` 里会弹设置变更提示的 7 项之一 | `OsuConfigManager.cs:155`、`:270`；`Overlays/Settings/Sections/Gameplay/HUDSettings.cs:47` |
  //   | 可见性 = `player.Configuration.ShowLeaderboard != false && (设置值 \|\| AlwaysShown)`，`FadeTo(…, 100, OutQuint)` | `osu.Game/Screens/Play/HUD/DrawableGameplayLeaderboard.cs:118` |
  //   | 展开 = `!CollapseDuringGameplay \|\| 不在 Playing 态 \|\| 按住显示 HUD`；`CollapseDuringGameplay` 是组件级设置、默认 true（所以游玩中默认折叠成窄条，暂停、休息、回放、按住 Ctrl 时展开） | 同上 `:34`、`:119` |
  //   | 尺寸 `Width = 260 + SHEAR_WIDTH + ELASTIC_WIDTH_LENIENCE`、`Height = 300`；行间距 2.5；重排动画 `LayoutDuration = 450, OutQuint` | 同上 `:52-78` |
  //   | 数据源（单人）：`SoloGameplayLeaderboardProvider` 取 `LeaderboardManager.Scores`（= 选歌页当前那份排行榜）按总分排序，外加本局一条 `tracked: true`、`TotalScoreTiebreaker = long.MaxValue`（平分时本局排在已有成绩之后）；`ComboDisplayMode.Highest`；**每 1000 ms 重排一次** | `osu.Game/Screens/Play/Leaderboards/SoloGameplayLeaderboardProvider.cs` |
  //   | 名次：排行榜不是 partial 时名次 = 排序下标 + 1（本项目只有本机成绩，恒不 partial，partial 那一支不移植） | 同上 `sort()` |
  //   | `SoloPlayer`、`ReplayPlayer`、`SoloSpectatorPlayer` 都挂同一个 provider——**看回放时也显示** | `SoloPlayer.cs:23`、`ReplayPlayer.cs:38` |
  //
  // 本仓的对应：
  //   · 数据：`scores/gameplayLeaderboardHistory.ts` 现读选歌页那份清单；`gameplayLeaderboardModel.ts` 排序、名次、每秒重排（纯模型，单测）；
  //     `gameplayLeaderboardLayout.ts` 显隐、展开、尺寸与滚动（纯函数，单测）。
  //   · 无历史成绩（空态）：官方没有专门的空态——列表里只有本局一条，名次 1（第一名的颜色）。本组件照办，不另加文字。
  //   · 官方每行的头像、用户名来自在线账号，本地没有：头像位留着官方的占位块（`ScoreAvatar` 的 `placeholder`），名字栏历史成绩写游玩时间
  //     （与选歌页成绩卡同一个短相对时间），本局写「你」（回放横幅同款）或 Autoplay。好友、退出（联机）两种配色不移植。
  //   · 官方行内文字的顶 / 底渐隐是逐行改透明度，这里用视口遮罩近似；滚动量并进每行的位置、与重排共用 450 ms OutQuint，近似官方逐帧跟随本局那一行的滚动。
  //   · 展开 / 折叠时 `scoreComponents` 的淡入淡出照官方（500 ms / 200 ms OutQuint，CSS 过渡）。
  //   · 48j：行的位置（450 ms OutQuint）、面板位移与左层宽（500 ms OutElastic）、右层宽（500 ms OutQuint）不用 CSS 过渡，按官方 transform 的语义逐帧取值
  //     （`leaderboardMotion.ts`，为什么见那里的头注释），值是官方单位、写成 `calc(var(--gl-u) * 值)`：视口缩放下一帧就是新单位下的终值，不重新走过渡。
  //     行内文字按右层此刻的宽度逐帧显隐（< 150 隐藏准确率与连击、< 50 隐藏名字与分数，`DrawableGameplayLeaderboardScore.cs:383-406`），
  //     隐藏的那段不占位（官方 Alpha 0 的格子不计入自动列宽，osu-framework `GridContainer.cs:316-317`）。
  //   · 颜色：三个角色（第一名、本局、其余）的底色是本仓自选，不抄官方色值；透明度梯度（左层 0.2 → 0.5、右层 0.1 → 0.3、描边 0.2 → 1）照官方。
  //   · 尺寸：官方的 HUD 在 `DrawSizePreservingFillContainer`（参考画布 1024 × 768）里，按短边等比缩放、贴屏幕边。`--gl-u` = 一个官方单位的屏幕像素。
  import { onMount, untrack } from 'svelte'
  import type { StoredScoreRecord } from '../../scores/types.ts'
  import { createGameplayLeaderboard, type LeaderboardRow, type TrackedScore } from './gameplayLeaderboardModel.ts'
  import { leaderboardExpanded, leaderboardGeometry, leaderboardScroll, leaderboardVisible, panelGeometry, rowAppearance, rowTopUnits } from './gameplayLeaderboardLayout.ts'
  import { getSetting, subscribeSetting } from '../../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
  import { formatAccuracy, formatRank } from '../../scoring/formatUtils.ts'
  import { formatShortRelativeTime } from '../../scores/scoreTimeLabel.ts'
  import { currentLanguage } from '../../i18n/index.ts'
  import { htmlLangOf } from '../../i18n/languages.ts'
  import { motionRunning, motionValue, moveTo, rowTextVisibility, still, type Motion } from './leaderboardMotion.ts'
  import { hudLayoutState, type HudLayoutState } from '../hud/hudLayoutBus.ts'
  import { argonLeaderboardLayout, placementStyle } from '../hud/hudLayout.ts'
  import { get } from 'svelte/store'
  import { legacyLeaderboardLayout } from '../hud/legacyHudGeometry.ts'
  import type { LocalUserPlayingState } from '../localPlayingState.ts'

  interface Props {
    /** 选歌页那份排行榜（`loadLeaderboardHistory`）；换了就整表重建。 */
    history: readonly StoredScoreRecord[]
    /** 本局此刻的成绩；还没有（装配中）为 null。 */
    score: TrackedScore | null
    /** 本局那一行的名字栏。 */
    trackedLabel: string
    playingState: LocalUserPlayingState
    holdingForHud: boolean
    /** 官方组件级设置 `CollapseDuringGameplay`，默认 true；本项目没有皮肤编辑器，不给界面。 */
    collapseDuringGameplay?: boolean
  }
  let { history, score, trackedLabel, playingState, holdingForHud, collapseDuringGameplay = true }: Props = $props()

  const g = leaderboardGeometry()
  const REFRESH_MS = 100

  const board = createGameplayLeaderboard(performance.now())
  let view = $state.raw<readonly LeaderboardRow[]>([])
  let lastRows: readonly LeaderboardRow[] = board.rows()
  let latest: TrackedScore = { totalScore: 0, accuracy: 1, highestCombo: 0 }
  /** 相对时间只在挂载时取一次：一局之内「3 天前」不会变成别的。 */
  const mountedAt = Date.now()

  function refresh(): void {
    lastRows = board.rows()
    view = lastRows.map((row) => ({ ...row }))
  }

  $effect(() => {
    board.setHistory(
      history.map((h) => ({ id: h.id, totalScore: h.totalScore, accuracy: h.accuracy, highestCombo: h.highestCombo, playedAt: h.playedAt })),
      performance.now(),
    )
    refresh()
  })

  $effect(() => {
    if (score) latest = { totalScore: score.totalScore, accuracy: score.accuracy, highestCombo: score.highestCombo }
    board.update(latest, performance.now())
    refresh()
  })

  // 每秒一次的重排由时间驱动，而不是由分数变化驱动：最后一次得分之后分数不再变，名次也要在下一个整秒落定。
  onMount(() => {
    const id = setInterval(() => {
      board.update(latest, performance.now())
      if (board.rows() !== lastRows) refresh()
    }, REFRESH_MS)
    return () => clearInterval(id)
  })

  let settingOn = $state(getSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.gameplayLeaderboardEnabled, (v) => (settingOn = v)))

  const visible = $derived(leaderboardVisible({ settingOn, alwaysShown: false }))
  const expanded = $derived(leaderboardExpanded({ collapseDuringGameplay, playingState, holdingForHud }))
  // 39i：主 HUD 换成旧版容器时，排行榜跟着换位置（旧版容器里的排行榜，`LegacySkin.cs:409-414` 与各玩法变换器）；HUD 把这份决定放在 `hudLayoutBus`。
  // osu / taiko 的位置要连击那件的高，旧版连击的素材装好之前先不画（`comboPending`），免得先画在 Argon 的位置再跳。
  // 初值同步取（`ArgonHud` 在渲染本组件之前已经写好）：不先按 osu 的位置与高度画一帧，再换到 taiko 的（高度一变，滚动量会走 450 ms 的过渡）。
  let layoutState = $state<HudLayoutState | null>(get(hudLayoutState))
  $effect(() => hudLayoutState.subscribe((v) => (layoutState = v)))
  const legacyFrame = $derived(layoutState !== null && layoutState.legacyLayout && !layoutState.comboPending ? legacyLeaderboardLayout({ mode: layoutState.mode, rulesetProvided: layoutState.rulesetProvided, comboHeight: layoutState.comboHeight }) : null)
  const awaitingCombo = $derived(layoutState !== null && layoutState.legacyLayout && layoutState.comboPending)
  /** 47x：默认 Argon 的位置与高度按玩法取（taiko 在左下 (36, −140)、高 140；其余左上 (36, 115)、高 300，`hudLayout.ts` 的 `argonLeaderboardLayout`）。
   *  旧版容器给了位置就用它的（高没给时是组件缺省的 300：官方旧版容器里的是新建的排行榜，不经 Argon 的变换器）。 */
  const argonFrame = $derived(argonLeaderboardLayout(layoutState?.mode ?? 'osu'))
  const frameHeight = $derived(legacyFrame ? (legacyFrame.height ?? g.height) : argonFrame.height)
  const frameStyle = $derived(placementStyle((legacyFrame ?? argonFrame).placement))

  const scroll = $derived(leaderboardScroll({ rowCount: view.length, trackedIndex: view.findIndex((row) => row.tracked), height: frameHeight }))

  // ---- 48j：行内动画逐帧取值（`leaderboardMotion.ts`）。目标变了就从此刻的值起步重新过渡；有过渡在走时每帧取一次值，走完停下。 ----
  /** 官方 `LayoutDuration` / `LayoutEasing`（`DrawableGameplayLeaderboard.cs:74-75`）、`panel_transition_duration`（`DrawableGameplayLeaderboardScore.cs:51`）。 */
  const LAYOUT_MS = 450
  const PANEL_MS = 500
  interface RowMotion {
    top: Motion
    x: Motion
    left: Motion
  }
  interface RowFrame {
    top: number
    x: number
    left: number
  }
  const rightWidthOf = (isExpanded: boolean): number => panelGeometry({ expanded: isExpanded, extended: false }).rightWidth
  const rowMotions = new Map<string, RowMotion>()
  // 新挂上的组件不从别处滑进来：右层宽从此刻的展开状态起（官方 `LoadComplete` 末尾 `FinishTransforms(true)`，`:321`）。
  let rightMotion: Motion = still(untrack(() => rightWidthOf(expanded)))
  let rendered = $state.raw<{ rows: ReadonlyMap<string, RowFrame>; right: number }>({ rows: new Map(), right: rightMotion.to })
  let raf = 0

  function sampleMotions(nowMs: number): boolean {
    const rows = new Map<string, RowFrame>()
    let running = motionRunning(rightMotion, nowMs)
    for (const [id, m] of rowMotions) {
      rows.set(id, { top: motionValue(m.top, nowMs), x: motionValue(m.x, nowMs), left: motionValue(m.left, nowMs) })
      running ||= motionRunning(m.top, nowMs) || motionRunning(m.x, nowMs) || motionRunning(m.left, nowMs)
    }
    rendered = { rows, right: motionValue(rightMotion, nowMs) }
    return running
  }

  function animationFrame(): void {
    raf = 0
    if (sampleMotions(performance.now())) raf = requestAnimationFrame(animationFrame)
  }

  // 目标：每行的位置（行号 × 行距 − 滚动量）、面板位移与左层宽（是否加宽），右层宽（是否展开）。`$effect.pre`：同一次更新里先定好动画、再画 DOM。
  $effect.pre(() => {
    const targets = view.map((row, index) => {
      const panel = panelGeometry({ expanded, extended: rowAppearance({ position: row.position, tracked: row.tracked }).extended })
      return { id: row.id, top: rowTopUnits(index) - scroll.scrollY, x: panel.x, left: panel.leftWidth }
    })
    const rightTarget = rightWidthOf(expanded)
    untrack(() => {
      const nowMs = performance.now()
      const live = new Set<string>()
      for (const target of targets) {
        live.add(target.id)
        const m = rowMotions.get(target.id)
        rowMotions.set(
          target.id,
          m
            ? { top: moveTo(m.top, target.top, nowMs, LAYOUT_MS, 'outQuint'), x: moveTo(m.x, target.x, nowMs, PANEL_MS, 'outElastic'), left: moveTo(m.left, target.left, nowMs, PANEL_MS, 'outElastic') }
            : { top: still(target.top), x: still(target.x), left: still(target.left) },
        )
      }
      for (const id of [...rowMotions.keys()]) if (!live.has(id)) rowMotions.delete(id)
      rightMotion = moveTo(rightMotion, rightTarget, nowMs, PANEL_MS, 'outQuint')
      if (sampleMotions(nowMs) && raf === 0) raf = requestAnimationFrame(animationFrame)
    })
  })
  onMount(() => () => {
    cancelAnimationFrame(raf)
    raf = 0
  })
  const text = $derived(rowTextVisibility(rendered.right))

  const u = (n: number): string => `calc(var(--gl-u) * ${n})`
  const fadeMask = $derived(
    scroll.fadeTop || scroll.fadeBottom
      ? `linear-gradient(to bottom, ${scroll.fadeTop ? 'transparent 0' : '#000 0'}, #000 ${u(g.rowHeight)}, #000 calc(100% - ${u(g.rowHeight)}), ${scroll.fadeBottom ? 'transparent 100%' : '#000 100%'})`
      : 'none',
  )

  // 33 段 B：千分位跟界面语言走（不带区域的 `toLocaleString()` 会跟系统区域走）。
  const numberLocale = $derived(htmlLangOf(currentLanguage()))

  function nameOf(row: LeaderboardRow): string {
    return row.tracked ? trackedLabel : formatShortRelativeTime(row.playedAt ?? 0, mountedAt)
  }
</script>

<div class="gl-root">
  <div
    class="gl"
    data-testid="gameplay-leaderboard"
    data-visible={visible}
    data-expanded={expanded}
    data-row-count={view.length}
    data-layout={legacyFrame ? 'legacy' : 'argon'}
    style={frameStyle}
    style:visibility={awaitingCombo ? 'hidden' : undefined}
    style:width={u(g.width)}
    style:height={u(frameHeight)}
  >
    <div class="gl-viewport" style:mask-image={fadeMask} data-fade-top={scroll.fadeTop} data-fade-bottom={scroll.fadeBottom}>
      <div class="gl-flow" class:gl-flow-hidden={!visible} style:left={u(g.flowX)} style:width={u(g.width)} data-testid="gameplay-leaderboard-flow">
        {#each view as row, index (row.id)}
          {@const look = rowAppearance({ position: row.position, tracked: row.tracked })}
          {@const panel = panelGeometry({ expanded, extended: look.extended })}
          {@const at = rendered.rows.get(row.id) ?? { top: rowTopUnits(index) - scroll.scrollY, x: panel.x, left: panel.leftWidth }}
          <div
            class="gl-row"
            data-testid="gameplay-leaderboard-row"
            data-row-id={row.id}
            data-tracked={row.tracked}
            data-position={row.position}
            data-role={look.role}
            data-extended={look.extended}
            style:top={u(at.top)}
            style:width={u(g.width)}
            style:height={u(g.rowHeight)}
          >
            <div class="gl-panel" style:left={u(at.x)} style:width={u(at.left + rendered.right)}>
              <div class="gl-left" style:width={u(at.left)}>
                <div class="gl-pos-box" style:width={u(g.avatarSize * 1.5)} style:padding-right={u(g.avatarSize / 2 - (g.avatarSize * g.shear) / 2)}>
                  <span class="gl-upright gl-pos" data-testid="gameplay-leaderboard-position">#{formatRank(row.position)}</span>
                </div>
              </div>
              <div class="gl-right" style:left={u(at.left)} style:width={u(rendered.right)}>
                <div class="gl-body" class:gl-body-hidden={!expanded} style:padding-left={u(g.avatarSize / 2 + 4)} style:padding-right={u(20)} style:padding-top={u(5)} style:padding-bottom={u(5)} style:transition={`opacity ${expanded ? 500 : 200}ms var(--ease-out-quint)`}>
                  <div class="gl-line gl-line-top">
                    <span class="gl-name" class:gl-text-off={!text.usernameAndScore} data-testid="gameplay-leaderboard-name">{nameOf(row)}</span>
                    <span class="gl-small" class:gl-text-off={!text.accuracyAndCombo} data-testid="gameplay-leaderboard-accuracy">{formatAccuracy(row.accuracy)}</span>
                  </div>
                  <div class="gl-line gl-line-bottom">
                    <span class="gl-score" class:gl-text-off={!text.usernameAndScore} data-testid="gameplay-leaderboard-score">{Math.round(row.totalScore).toLocaleString(numberLocale)}</span>
                    <span class="gl-small" class:gl-text-off={!text.accuracyAndCombo} data-testid="gameplay-leaderboard-combo">{row.combo}x</span>
                  </div>
                </div>
              </div>
              <div class="gl-avatar" style:left={u(at.left - g.avatarSize / 2)} style:width={u(g.avatarSize)} style:height={u(g.avatarSize)} aria-hidden="true"></div>
              <span class="gl-ring" aria-hidden="true"></span>
            </div>
          </div>
        {/each}
      </div>
    </div>
  </div>
</div>

<style>
  .gl-root {
    position: absolute;
    inset: 0;
    pointer-events: none;
    container-type: size;
    /* 一个官方单位的屏幕像素：参考画布 1024 × 768，取短边的缩放（`DrawSizePreservingFillContainer`，Minimum 策略）。 */
    --gl-u: min(calc(100cqw / 1024), calc(100cqh / 768));
    /* 旧版容器的位置用 HUD 的 placementStyle（读 --hud-u）：同一个量。 */
    --hud-u: var(--gl-u);
  }

  .gl {
    position: absolute;
  }

  .gl-viewport {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }

  /* 滚动：本局那一行居中（`DrawableGameplayLeaderboard.cs:164-169`）。官方每帧按本局那一行此刻（动画中）的位置取滚动目标；
     这里把滚动量直接并进每一行的位置，让滚动与重排共用同一条 450 ms OutQuint，本局那一行在动画途中也始终落在视口里。
     显示时不写 `visibility`（继承）：HUD 主件层隐藏时（48j，`ArgonHud` 的 `hud-main`）这里跟着隐藏，不会被自己的 `visible` 顶回来。 */
  .gl-flow {
    position: absolute;
    top: 0;
    opacity: 1;
    transition:
      opacity 100ms var(--ease-out-quint),
      visibility 0s linear 0s;
  }

  /* 设置关闭：淡出 100 ms 之后不再占读屏与命中（`Flow.FadeTo(0, 100, OutQuint)`）。 */
  .gl-flow-hidden {
    opacity: 0;
    visibility: hidden;
    transition:
      opacity 100ms var(--ease-out-quint),
      visibility 0s linear 100ms;
  }

  /* 行：斜切以自己的左上角为原点（官方 `Shear = OsuGame.SHEAR`，正的 X 切变把下边推向左）；行位置的变化（450 ms OutQuint）逐帧写在 `top` 上，见脚本。 */
  .gl-row {
    position: absolute;
    left: 0;
    transform: matrix(1, 0, calc(var(--shear-factor) * -1), 1, 0, 0);
    transform-origin: 0 0;
    font-family: var(--font-family-base);
    color: var(--text-primary);
  }

  .gl-row[data-role='first'] {
    --gl-base: hsl(100 58% 56%);
  }

  .gl-row[data-role='tracked'] {
    --gl-base: var(--warning);
  }

  .gl-row[data-role='default'] {
    --gl-base: hsl(205 34% 40%);
  }

  .gl-panel {
    position: absolute;
    top: 0;
    height: 100%;
    border-radius: calc(var(--gl-u) * 10);
    overflow: hidden;
  }

  .gl-left,
  .gl-right {
    position: absolute;
    top: 0;
    height: 100%;
  }

  .gl-left {
    left: 0;
    background: linear-gradient(to bottom, color-mix(in srgb, var(--gl-base) 20%, transparent), color-mix(in srgb, var(--gl-base) 50%, transparent));
  }

  .gl-right {
    background: linear-gradient(to bottom, color-mix(in srgb, var(--gl-base) 10%, transparent), color-mix(in srgb, var(--gl-base) 30%, transparent));
  }

  /* 描边 2 单位、渐变 0.2 → 1，盖在内容上面（`BorderThickness = 2` + `Masking`），头像在它之上。 */
  .gl-ring {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    padding: calc(var(--gl-u) * 2);
    background: linear-gradient(to bottom, color-mix(in srgb, var(--gl-base) 20%, transparent), var(--gl-base));
    mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    mask-composite: exclude;
  }

  /* 名次文字所在的容器：右贴左层，右内边距的算法照官方（`avatar_size / 2 − SHEAR_WIDTH / 2`）。 */
  .gl-pos-box {
    position: absolute;
    top: 0;
    right: 0;
    height: 100%;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* 文字块反向斜切、保持直立（`Shear = -OsuGame.SHEAR`）；名次文字绕自己的中心切，其余绕行的左上角。 */
  .gl-upright {
    display: inline-block;
    transform: matrix(1, 0, var(--shear-factor), 1, 0, 0);
  }

  .gl-pos {
    font-size: calc(var(--gl-u) * 14);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
    white-space: nowrap;
  }

  .gl-body {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    transform: matrix(1, 0, var(--shear-factor), 1, 0, 0);
    transform-origin: 0 0;
    opacity: 1;
  }

  .gl-body-hidden {
    opacity: 0;
  }

  /* 每行文字盒子的底边对齐、行高 = 字号（官方两层 Grid 的子项都锚在 BottomLeft / BottomRight，`DrawableGameplayLeaderboardScore.cs:243-288`；
     14 + 16 比内容区 28 高 2 单位，官方也是上下两行轻微相叠）。 */
  .gl-line {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: calc(var(--gl-u) * 8);
    min-width: 0;
  }

  .gl-name,
  .gl-score {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    /* #136：纵向让出 `--glyph-bleed`（定义处有原因），版面高度与位置不变。 */
    padding-block: var(--glyph-bleed);
    margin-block: calc(var(--glyph-bleed) * -1);
  }

  .gl-name {
    font-size: calc(var(--gl-u) * 14);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
  }

  .gl-score {
    font-size: calc(var(--gl-u) * 16);
    font-weight: var(--font-weight-regular);
    line-height: 1;
  }

  .gl-small {
    flex: none;
    font-size: calc(var(--gl-u) * 12);
    font-weight: var(--font-weight-semibold);
    line-height: 1;
    white-space: nowrap;
  }

  /* 48j：右层此刻太窄时这段文字不显示、也不占位（`DrawableGameplayLeaderboardScore.cs:398-406` 的 Alpha 0；osu-framework `GridContainer.cs:316-317` 不计入列宽）。 */
  .gl-text-off {
    display: none;
  }

  /* 头像位：官方在头像还没加载（本地没有头像数据，永远是这个状态）时显示的占位块（`ScoreAvatar` 的 `placeholder`，Gray 0.1）。 */
  .gl-avatar {
    position: absolute;
    top: 0;
    box-sizing: border-box;
    padding: calc(var(--gl-u) * 1.3);
  }

  .gl-avatar::before {
    content: '';
    display: block;
    width: 100%;
    height: 100%;
    border-radius: calc(var(--gl-u) * 10);
    background: var(--gray-900);
  }
</style>
