<script lang="ts">
  // Results ("ranking") screen — 每局结束后的高光时刻。
  //
  // 消费 ScoreState（modes/shared/Ruleset.ts，与模式无关）加上刚打完的谱面，并提供"保存成绩"
  // 动作（写入 storage/db.ts 的 StoredScore）。本组件不知道一局是怎么结束的（pass/fail），也不
  // 知道怎么回到选歌页 —— 那些由集成层通过 onRetry/onBack 回调接上。
  //
  // ---- 2026-07-20 视觉重做：从"文档式卡片列"改成"填满视口的结算演出" -------------------------
  // 上一版是一列 720px 宽、自然高度的居中卡片，在 1600×900 下左右各留约 27% 的死区，底部操作栏
  // 还被 overflow:hidden 裁掉（真的截图看过才发现）。而且它引用的 `var(--panel)` 在新版 app.css
  // 里已经不存在，所有面板底色实际解析为透明 —— 这是"看起来一片死黑"的直接原因。
  //
  // 现在的构图：整屏 grid（顶部谱面条 / 中部主舞台 / 底部操作条），主舞台再左右分栏 ——
  // 左边是巨大的斜切评级牌（视觉重心），右边是分数 + 三项统计 + 判定明细。这套"评级独占一侧、
  // 数据独占另一侧"的非对称构图是本项目自己的版面选择，借用的是 osu!lazer 的斜切平行四边形
  // *构图技巧*（docs/SPEC.md §0 第 2 条明确允许），没有使用官方任何图标/字体/贴图/精确色值。
  // 配色全部来自 app.css 的蓝色体系 token，评级字母按档位取语义色（SS/S 暖金、A 薄荷、B 电光蓝、
  // C 青、D 玫红），不是官方那套色。
  //
  // ---- 关于"数字动效"的一个刻意取舍 ---------------------------------------------------------
  // 分数/准确率/pp/判定数都做了"逐字符揭示 + 强调弹跳"的入场演出，但**没有做数值从 0 递增的
  // 滚动**。原因是 tests/ui-features.spec.ts、tests/gameplay-judgement*.spec.ts、tests/hitsound.spec.ts
  // 会在 .rank-block/.rank-letter 一可见就立刻读 .score-value / .stat-value / .j-count 的文本并
  // 断言（含"两次播放分数必须完全相同"）。递增动画会让这些读取拿到中间值，测试必然不稳定。
  // 所以 DOM 里的文本自始至终就是最终值，动的只是表现层（透明度/位移/模糊/缩放）。
  //
  // ---- 保留的测试钩子（改版面可以，这些不能动） ---------------------------------------------
  // .rank-block / .rank-letter / .score-value / .stat-grid > .stat > .stat-value（顺序必须是
  // 准确率、最大连击、pp）/ ul.judgements > li（li 文本需含 Great/Ok/Miss/Perfect 等标签）>
  // .j-count / 按钮文案 Save score、Saved、Back、Retry。
  //
  // ---- 背景封面 -----------------------------------------------------------------------------
  // 本组件没有被传入 archive，但它有 beatmapSetId，所以直接自己从 IndexedDB 读回 .osz 取背景图
  // （用户自己导入的图，不是随包附带的官方素材），模糊+压暗作底。取不到就退回纯几何背景，不
  // 放任何占位假图。

  import { onDestroy, onMount } from 'svelte'
  import type { Beatmap, BeatmapArchive } from '../beatmap/types'
  import type { JudgementResult, ScoreState } from '../modes/shared/Ruleset'
  import { scores, library, type StoredScore } from '../storage/db'
  import { loadOsz, getArchiveFile } from '../beatmap/osz'
  import { computeRank, RANK_LABEL, MODE_JUDGEMENTS, JUDGEMENT_LABEL, type Rank } from './resultsRank'
  import { getPerformanceCalculator } from '../difficulty/registry'
  import { calculateDifficulty } from '../difficulty/workerClient'
  import type { DifficultyAttributes } from '../difficulty/types'
  import { toScoreInput } from '../difficulty/scoreInput'
  import { clockRateForMods } from '../difficulty/applyMods'
  import { AVAILABLE_MODS } from '../difficulty/modSelection.svelte'
  import { beatSync } from './beatSync.svelte'
  import { previewPlayer } from '../audio/previewPlayer.svelte'
  import {
    buildDistributionBins,
    computeAverageHitError,
    computeUnstableRate,
    CENTRE_BIN_INDEX,
    TIMING_DISTRIBUTION_BINS,
  } from './hitErrorStats'

  interface Props {
    scoreState: ScoreState
    beatmap: Beatmap
    /** Owning beatmapset's storage id — see storage/db.ts StoredBeatmapSet. */
    beatmapSetId: string
    /** Archive-relative .osu filename of the difficulty that was played. */
    difficultyFilename: string
    /** Mods this play ran with (App.svelte's frozen session.mods). Drives the mods badge row plus
     *  the rate-adjusted star/pp/BPM/length below. `[]` for a nomod play or a replay watch. */
    mods?: string[]
    /** Id of a previously-saved replay (replay/ module), if one was recorded for this play. */
    replayId?: string | null
    /** Defaults to "now" — pass through the actual play-end timestamp if the caller has one. */
    playedAt?: number
    /** True when this Results screen is showing the outcome of *watching* a replay (see
     *  GameplayScreen.svelte's replay-mode scope note), not a fresh play — hides "Save score"
     *  (watching never produces a new replay to save, and re-saving the original play's score
     *  again here would just create a misleading duplicate history entry). */
    isReplayWatch?: boolean
    onRetry?: () => void
    onBack?: () => void
    onWatchReplay?: (replayId: string, beatmap: Beatmap, archive: BeatmapArchive, beatmapSetId: string, difficultyFilename: string) => void
  }

  let {
    scoreState,
    beatmap,
    beatmapSetId,
    difficultyFilename,
    mods = [],
    replayId = null,
    playedAt,
    isReplayWatch = false,
    onRetry,
    onBack,
    onWatchReplay,
  }: Props = $props()

  type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
  let saveStatus = $state<SaveStatus>('idle')
  let saveError = $state<string | null>(null)

  // 结算页的键盘可达性：挂载即把焦点放到底部操作条的第一个按钮（Back，若无则 Retry/Save），
  // 纯键盘用户不必先 Tab 穿过整屏演出。Esc = 返回，与其它屏一致。
  let actionbarEl: HTMLElement | undefined = $state()
  onMount(() => {
    actionbarEl?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
  })
  function onResultsKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && onBack && !e.defaultPrevented) {
      e.preventDefault()
      onBack()
    }
  }

  const rank = $derived<Rank>(computeRank(beatmap.general.mode, scoreState.accuracy, scoreState.hitCounts))

  /** 评级下方的一句中文评语 —— 让结算页有"演出"的语气，而不是一张数据表。 */
  const RANK_CAPTION: Record<Rank, string> = {
    X: '完美演出',
    S: '出色发挥',
    A: '相当稳',
    B: '还不错',
    C: '勉强过关',
    D: '再来一次',
  }

  const judgementRows = $derived(
    MODE_JUDGEMENTS[beatmap.general.mode].map((key) => ({
      key,
      label: JUDGEMENT_LABEL[key],
      count: scoreState.hitCounts[key] ?? 0,
    })),
  )

  const judgementPeak = $derived(Math.max(1, ...judgementRows.map((r) => r.count)))
  const judgementTotal = $derived(judgementRows.reduce((a, r) => a + r.count, 0))

  // ---- 判定分布 + Unstable Rate（PARITY #19）------------------------------------------------
  // 只消费 ScoreState.hitEvents（模式无关）—— 各 ruleset 在记录时已经把"参与统计的判定子集"里
  // 物件类型那一半过滤好了（见 hitErrorStats.ts 头部注释），这三个纯函数只需要再排掉 Miss
  // （对照官方 AffectsUnstableRate 的 IsHit() 那一半）。catch 模式 hitEvents 恒为空数组
  // （CatchHitObject.CreateHitWindows() => HitWindows.Empty），而官方结算页 catch 也确实没有这块
  // 面板（CatchRuleset.CreateStatisticsForScore 只返回 PerformanceBreakdownChart 一项）——下面
  // 显式排除 catch 不是我们自己的取舍，是照抄官方的"没有"；unstableRate === null 时同样隐藏
  // （没有可统计样本，两个条件在实践中总是一起成立，双重保险不会互相矛盾）。
  // Rate-change mods only (DT/NC ×1.5, HT/DC ×0.75) — this play's real clock-rate multiplier.
  // Declared up here (rather than alongside modsForDifficulty below) because computeUnstableRate
  // needs it immediately: official CalculateUnstableRate divides every offset by `e.GameplayRate`
  // before accumulating mean/variance (osu.Game/Rulesets/Scoring/HitEventExtensions.cs), so a
  // DT/NC (x1.5) or HT/DC (x0.75) play must un-scale by that same factor here or the displayed UR
  // is off by exactly that multiplier. `computeAverageHitError` deliberately doesn't take a rate
  // (official's CalculateAverageHitError has no such division either).
  const rateMultiplier = $derived(clockRateForMods(mods))
  const unstableRate = $derived(computeUnstableRate(scoreState.hitEvents, rateMultiplier))
  const avgHitError = $derived(computeAverageHitError(scoreState.hitEvents))
  const distribution = $derived(buildDistributionBins(scoreState.hitEvents))
  const showHitError = $derived(beatmap.general.mode !== 'catch' && unstableRate !== null)
  const distributionTiers = $derived(MODE_JUDGEMENTS[beatmap.general.mode].filter((k) => k !== 'miss'))
  const maxOffsetMs = $derived(distribution.binSize * TIMING_DISTRIBUTION_BINS)

  function formatUr(value: number | null): string {
    return value === null ? '—' : value.toFixed(2)
  }

  /** 中文语气对齐站内既有文案（早/晚方向 + 两位小数是照抄官方 AverageHitError.DisplayValue 的
   *  `offset<0 ? "N2 ms early" : "N2 ms late"`，字符串本身不受 parity 约束）。 */
  function formatHitError(value: number | null): string {
    if (value === null) return '—'
    return value < 0 ? `提前 ${Math.abs(value).toFixed(2)}ms` : `落后 ${Math.abs(value).toFixed(2)}ms`
  }

  function binTotal(bin: Partial<Record<JudgementResult, number>>): number {
    let total = 0
    for (const key in bin) total += bin[key as JudgementResult] ?? 0
    return total
  }

  // The mods this play ran with, as {acronym, name} for the badge row — filtered to the acronyms the
  // panel actually offers, in that canonical order, so an unknown/legacy string never renders a
  // blank chip. `[]` (nomod / replay watch) simply renders nothing.
  const modBadges = $derived(AVAILABLE_MODS.filter((m) => mods.includes(m.acronym)))

  // Mods for the difficulty calculator (rateMultiplier is declared above, alongside unstableRate).
  // The `beatmap` prop is already the *modded* map — App.svelte baked HR/EZ's CS/AR/OD/HP into its
  // difficulty section before play (applyMods.ts).
  // The difficulty calculator's own resolveMods() re-applies HR/EZ to whatever difficulty it's
  // handed, so passing HR/EZ here on top of the already-baked map would double-scale them. It does
  // NOT bake clock rate or the flag-style mods into the map, though, so EVERY mod except HR/EZ must
  // still be passed through — the clock rate (DT/HT), and the flags the calculator reads (FL's
  // flashlight-active, HD, TD): without them the star/pp silently ignore those mods. So we forward the
  // full set minus HR/EZ. Mirrors what App feeds gameplay: HR/EZ in the map, everything else resolved
  // by the calculator.
  const modsForDifficulty = $derived(mods.filter((m) => m !== 'HR' && m !== 'EZ'))

  // Difficulty attributes computed once and reused for both the pp and star-rating displays
  // ('current' version, matching SongSelect's default — it's the one that tracks the live official
  // client's algorithm, so the star/pp here read as they do in real osu! rather than the frozen
  // 'classic' baseline; see SongSelect's own comment). Wrapped defensively: a difficulty/performance
  // calculator throwing on some edge-case beatmap shouldn't ever break the results screen, just "—".
  //
  // 2026-07 main-thread-freeze fix: `DifficultyCalculator.calculate()` is async now
  // (difficulty/chunkYield.ts) — a `$derived.by` can't await, so this is a `$state` written from an
  // `$effect` instead. `beatmap`/`modsForDifficulty` are read at the top of the effect (establishing
  // the reactive dependency) even though in practice this screen's beatmap is fixed for its whole
  // lifetime (one completed play = one Results instance) — the `cancelled` guard just protects
  // against the it's-actually-still-mounted-but-props-changed edge case rather than assuming that
  // can never happen. Until the first calculation resolves, `difficultyAttributes` stays `null` and
  // starRating/pp render as the existing "—" placeholder (formatStarRating/formatPp below already
  // handle `null` — no new UI state needed).
  //
  // 2026-07 worker-offload follow-up: `beatmap` here is `App.svelte`'s `session.beatmap`, itself
  // nested inside `session = $state<GameplaySession | null>(null)` — so it arrives as a Svelte
  // reactivity Proxy, deeply, all the way down. The structured-clone algorithm `postMessage` uses to
  // hand data to `worker.ts` (see `workerClient.ts`) explicitly cannot clone a Proxy (MDN: "Proxy
  // objects" are unsupported by structured clone) and throws `DataCloneError` synchronously inside
  // the returned promise — caught by the `.catch()` below same as any other calculator failure, but
  // silently, every single time, for every real play: real-machine verification confirmed pp/star
  // rating on this screen were permanently stuck at the "—" placeholder after the worker-offload
  // change, for exactly this reason. `$state.snapshot()` (same tool `Settings.svelte` already uses
  // before handing keymap state to IndexedDB — see its own comment) strips the reactivity Proxy into
  // a plain, structured-clone-safe deep copy before it ever reaches `postMessage`.
  let difficultyAttributes = $state<DifficultyAttributes | null>(null)
  $effect(() => {
    const bm = $state.snapshot(beatmap)
    const modsSnapshot = modsForDifficulty
    let cancelled = false
    calculateDifficulty(bm, bm.general.mode, 'current', modsSnapshot).then((attrs) => {
      if (!cancelled) difficultyAttributes = attrs
    }).catch((err) => {
      console.warn('difficulty calculation failed:', err)
      if (!cancelled) difficultyAttributes = null
    })
    return () => { cancelled = true }
  })

  const starRating = $derived(difficultyAttributes?.starRating ?? null)

  const pp = $derived.by((): number | null => {
    if (!difficultyAttributes) return null
    try {
      // pp reads the FULL mod set (HD/RX/NF/SO multipliers etc. — the performance calculator only
      // *reads* these for its own coefficients, it doesn't re-scale the difficulty attributes, so
      // there's no double-application the way there would be for the star calculator above).
      const scoreInput = toScoreInput(beatmap.general.mode, scoreState, mods)
      return getPerformanceCalculator(beatmap.general.mode, 'current').calculate(difficultyAttributes, scoreInput)
    } catch (err) {
      console.warn('pp calculation failed:', err)
      return null
    }
  })

  function formatPp(value: number | null): string {
    return value === null || !Number.isFinite(value) ? '—' : value.toFixed(2)
  }

  function formatStarRating(value: number | null): string {
    return value === null || !Number.isFinite(value) ? '—' : value.toFixed(2)
  }

  /** 主 BPM：取谱面里第一条红线的节拍长度换算，按变速 mod 缩放（DT ×1.5 / HT ×0.75）。谱面可能
   *  变速，这里只报主速度，够用了。 */
  const mapBpm = $derived.by(() => {
    const red = beatmap.timingPoints.find((p) => p.uninherited && p.beatLength > 0)
    return red ? Math.round((60000 / red.beatLength) * rateMultiplier) : '—'
  })

  /** 谱面时长：最后一个物件的时间除以变速倍率（DT 缩短、HT 拉长），近似即可。 */
  const mapLength = $derived.by(() => {
    const objects = beatmap.hitObjects
    if (objects.length === 0) return '—'
    const endMs = objects.reduce((max, o) => Math.max(max, 'endTime' in o ? o.endTime : o.time), 0)
    const total = Math.round(endMs / rateMultiplier / 1000)
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
  })

  /** "距下一档还差多少准确率" —— 结算页除了陈述结果，还应该给一个再来一局的理由。
   *  档位阈值与 resultsRank.ts 的 cutoffs 保持一致（catch 有自己更严的一套）。 */
  const nextRank = $derived.by((): { label: string; gap: string } | null => {
    const isCatch = beatmap.general.mode === 'catch'
    const ladder: Array<[Rank, number]> = isCatch
      ? [['C', 0.85], ['B', 0.9], ['A', 0.94], ['S', 0.98], ['X', 1]]
      : [['C', 0.7], ['B', 0.8], ['A', 0.9], ['S', 0.95], ['X', 1]]
    const acc = scoreState.accuracy
    for (const [target, min] of ladder) {
      if (acc < min) return { label: RANK_LABEL[target], gap: ((min - acc) * 100).toFixed(2) + '%' }
    }
    return null
  })

  const playedAtLabel = $derived(
    new Date(playedAt ?? Date.now()).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }),
  )

  function formatScore(value: number): string {
    return Math.round(value).toLocaleString('en-US')
  }

  function formatAccuracy(value: number): string {
    return (value * 100).toFixed(2) + '%'
  }

  /** 逐字符揭示用。注意模板里 span 之间不能有任何空白，否则 .score-value 的 innerText
   *  会混进空格/换行，破坏 tests/gameplay-judgement*.spec.ts 的 Number(text.replace(/,/g,'')) 解析。 */
  const scoreChars = $derived(formatScore(scoreState.score).split(''))

  // --- 节拍同步 -------------------------------------------------------------------------------
  // 进入本屏时点唱机一定是停着的：上一屏是 gameplay，而 App.svelte 的跨屏策略会在进入
  // gameplay 时 stop() 掉预览音轨（避免和游戏内音频叠音）。所以这里主动把它接回来 ——
  // 官方结算页同样是带着曲子的。有音乐 -> 评级牌/光晕/底部操作条跟着拍子呼吸；没音乐
  // （比如"查看回放"重新看完一局回到本屏，点唱机里没有 current）-> 退回 CSS 静息呼吸，界面不会
  // 彻底定住。
  $effect(() => beatSync.attach())

  $effect(() => {
    if (previewPlayer.current && !previewPlayer.isPlaying) previewPlayer.resume()
  })

  onDestroy(() => {
    // 必须 stop() 而不是 pause()：Retry 会直接从这里跳回 gameplay（中间不经过 SongSelect），
    // 留着预览音轨在放会和游戏内音频叠在一起。stop() 也让回到 SongSelect 时它能重新起播。
    previewPlayer.stop()
  })

  const reduceMotion =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false

  const pulse = $derived(reduceMotion ? 0 : beatSync.pulse)
  const kiai = $derived(beatSync.kiai ? 1 : 0)

  // --- 谱面封面（模糊压暗后作背景）------------------------------------------------------------
  let coverUrl = $state<string | null>(null)

  $effect(() => {
    const setId = beatmapSetId
    const file = beatmap.backgroundFile
    if (!file) return
    let url: string | null = null
    let cancelled = false
    void (async () => {
      try {
        const stored = await library.get(setId)
        if (!stored || cancelled) return
        const archive = await loadOsz(stored.data)
        if (cancelled) return
        const bytes = getArchiveFile(archive, file)
        if (!bytes || cancelled) return
        url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
        coverUrl = url
      } catch (err) {
        // 背景图纯装饰，取不到就用几何底，不该影响结算页任何功能。
        console.warn('results: background image unavailable', err)
      }
    })()
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
      coverUrl = null
    }
  })

  function makeScoreId(): string {
    const rand = Math.random().toString(36).slice(2, 10)
    return `${beatmapSetId}:${difficultyFilename}:${playedAt ?? Date.now()}:${rand}`
  }

  let watchReplayError = $state<string | null>(null)

  async function watchReplay() {
    if (!replayId || !onWatchReplay) return
    watchReplayError = null
    try {
      const stored = await library.get(beatmapSetId)
      if (!stored) {
        watchReplayError = '找不到对应的谱面，可能已被删除'
        return
      }
      const archive = await loadOsz(stored.data)
      onWatchReplay(replayId, beatmap, archive, beatmapSetId, difficultyFilename)
    } catch (err) {
      watchReplayError = `加载谱面失败：${err instanceof Error ? err.message : String(err)}`
    }
  }

  async function saveScore(): Promise<void> {
    if (saveStatus === 'saving' || saveStatus === 'saved') return
    saveStatus = 'saving'
    saveError = null

    const entry: StoredScore = {
      id: makeScoreId(),
      beatmapSetId,
      difficultyFilename,
      mode: beatmap.general.mode,
      score: Math.round(scoreState.score),
      accuracy: scoreState.accuracy,
      maxCombo: scoreState.maxCombo,
      playedAt: playedAt ?? Date.now(),
      replayId,
    }

    try {
      await scores.put(entry)
      saveStatus = 'saved'
    } catch (err) {
      saveStatus = 'error'
      saveError = String(err)
    }
  }
</script>

<svelte:window onkeydown={onResultsKeydown} />

<div
  class="results rank-{rank}"
  class:idle={!beatSync.active}
  class:high={rank === 'X' || rank === 'S'}
  style={`--pulse:${pulse};--kiai:${kiai}`}
>
  <!-- 背景层：模糊封面 + 压暗 + 斜切光束 + 评级色辉光。纯装饰。 -->
  <div class="bg" aria-hidden="true">
    {#if coverUrl}
      <div class="bg-cover" style={`background-image:url(${coverUrl})`}></div>
    {/if}
    <div class="bg-scrim"></div>
    <div class="bg-wedge"></div>
    <div class="bg-rankglow"></div>
    <div class="bg-beam beam-1"></div>
    <div class="bg-vignette"></div>
  </div>

  <!-- 顶部：谱面身份条 -->
  <header class="topbar rise-in" style="--i:0">
    <div class="tb-tags">
      <span class="chip mode shear"><span class="unshear">{beatmap.general.mode}</span></span>
      {#if isReplayWatch}<span class="chip replay shear"><span class="unshear">回放</span></span>{/if}
      <!-- Mods this play ran with — one chip per acronym, so the results screen states outright what
           the score was set under (a scoreboard that hides its mods is misleading). Empty for nomod. -->
      {#each modBadges as m (m.acronym)}
        <span class="chip mod shear" title={m.name}><span class="unshear">{m.acronym}</span></span>
      {/each}
    </div>
    <div class="tb-main">
      <h1 class="title">{beatmap.metadata.title}</h1>
      <p class="sub">
        <span>{beatmap.metadata.artist}</span>
        <span class="slash">/</span>
        <span class="version">{beatmap.metadata.version}</span>
        <span class="slash">/</span>
        <span class="mapper">谱师 {beatmap.metadata.creator}</span>
      </p>
    </div>
    <span class="played num">{playedAtLabel}</span>
    <span class="chip star shear"><span class="unshear num">★ {formatStarRating(starRating)}</span></span>
  </header>

  <main class="stage">
    <!-- 左：评级牌（整屏视觉重心） -->
    <section class="rank-stage rise-in" style="--i:1">
      <span class="stage-cap">评级</span>
      <div class="plate-wrap">
        <div class="halo" aria-hidden="true"></div>
        <div class="rays" aria-hidden="true"></div>
        <div class="rank-block shear">
          <span class="rank-letter unshear">{RANK_LABEL[rank]}</span>
        </div>
        <!-- HealthProcessor.HasFailed carried through onComplete(scoreState, ...) unchanged
             (App.svelte just stores+forwards the whole object). A separate badge, not a
             replacement for the rank letter itself — computeRank()/RANK_LABEL are untouched, and
             so is the .rank-block/.rank-letter test hook noted in this file's header comment. -->
        {#if scoreState.hasFailed}
          <span class="fail-badge shear" aria-label="本局已失败"><span class="unshear">FAILED</span></span>
        {/if}
      </div>
      <p class="rank-caption">{RANK_CAPTION[rank]}</p>
      <div class="acc-arc" aria-hidden="true">
        <span class="acc-arc-fill" style={`--frac:${scoreState.accuracy}`}></span>
      </div>
      <p class="next-rank">
        {#if nextRank}
          距 <b>{nextRank.label}</b> 还差 <b class="num">{nextRank.gap}</b>
        {:else}
          已是最高评级
        {/if}
      </p>

      <!-- 谱面参数：真实数据填充左栏下半部，顺带给结算页补上"这局打的是什么谱"的信息。
           刻意不用 .stat/.stat-value 这两个类名 —— 它们是测试钩子，
           tests/*.spec.ts 会 allInnerTexts() 全部 .stat-value 并按顺序取前两个。 -->
      <dl class="mapstats">
        <div class="ms-item"><dt class="ms-label">BPM</dt><dd class="ms-value num">{mapBpm}</dd></div>
        <div class="ms-item"><dt class="ms-label">物件</dt><dd class="ms-value num">{beatmap.hitObjects.length}</dd></div>
        <div class="ms-item"><dt class="ms-label">时长</dt><dd class="ms-value num">{mapLength}</dd></div>
        <div class="ms-item"><dt class="ms-label">CS</dt><dd class="ms-value num">{beatmap.difficulty.circleSize}</dd></div>
        <div class="ms-item"><dt class="ms-label">AR</dt><dd class="ms-value num">{beatmap.difficulty.approachRate}</dd></div>
        <div class="ms-item"><dt class="ms-label">OD</dt><dd class="ms-value num">{beatmap.difficulty.overallDifficulty}</dd></div>
      </dl>
    </section>

    <!-- 右：分数 / 统计 / 判定明细 -->
    <section class="readout">
      <div class="score-block rise-in" style="--i:2">
        <span class="score-cap">总分</span>
        <span class="score-value num"
          >{#each scoreChars as ch, i}<span class="sd" class:sep={ch === ','} style={`--d:${i}`}>{ch}</span>{/each}</span
        >
      </div>

      <div class="stat-grid rise-in" style="--i:3">
        <div class="stat primary shear">
          <span class="unshear stat-inner">
            <span class="stat-value num">{formatAccuracy(scoreState.accuracy)}</span>
            <span class="stat-label">准确率</span>
          </span>
        </div>
        <div class="stat shear">
          <span class="unshear stat-inner">
            <span class="stat-value num">{scoreState.maxCombo}x</span>
            <span class="stat-label">最大连击</span>
          </span>
        </div>
        <div class="stat shear">
          <span class="unshear stat-inner">
            <span class="stat-value num">{formatPp(pp)}</span>
            <span class="stat-label">pp</span>
          </span>
        </div>
      </div>

      <div class="judge-panel rise-in" style="--i:4">
        <div class="judge-head">
          <span class="judge-title">判定明细</span>
          <span class="judge-total num">共 {judgementTotal} 次判定</span>
        </div>
        <ul class="judgements">
          {#each judgementRows as row, i (row.key)}
            <li class="j-row j-{row.key}" style={`--frac:${row.count / judgementPeak};--i:${i}`}>
              <span class="j-label shear"><span class="unshear">{row.label}</span></span>
              <span class="j-bar"><span class="j-bar-fill"></span></span>
              <span class="j-count num">{row.count}</span>
              <span class="j-share num">{judgementTotal === 0 ? '0' : Math.round((row.count / judgementTotal) * 100)}%</span>
            </li>
          {/each}
        </ul>
      </div>

      {#if showHitError}
        <section class="hiterror-panel rise-in" style="--i:4.5">
          <div class="he-head">
            <span class="he-title">判定分布</span>
            <div class="he-metrics">
              <span class="he-metric">
                <span class="he-metric-value num">{formatUr(unstableRate)}</span>
                <span class="he-metric-label">UR</span>
              </span>
              <span class="he-metric">
                <span class="he-metric-value num">{formatHitError(avgHitError)}</span>
                <span class="he-metric-label">平均偏差</span>
              </span>
            </div>
          </div>
          <div class="he-bars" aria-hidden="true">
            {#each distribution.bins as bin, i (i)}
              <div class="he-bin" class:centre={i === CENTRE_BIN_INDEX}>
                {#if binTotal(bin) === 0}
                  <span class="he-floor"></span>
                {:else}
                  {#each distributionTiers as tier (tier)}
                    {#if bin[tier]}
                      <span class="he-seg j-{tier}" style={`--h:${(bin[tier] ?? 0) / (distribution.maxCount || 1)}`}></span>
                    {/if}
                  {/each}
                {/if}
              </div>
            {/each}
          </div>
          <div class="he-axis" aria-hidden="true">
            <span class="he-axis-lbl">-{maxOffsetMs}ms</span>
            <span class="he-axis-lbl centre">0</span>
            <span class="he-axis-lbl">+{maxOffsetMs}ms</span>
          </div>
        </section>
      {/if}

      {#if saveStatus === 'error'}
        <p class="err">保存失败：{saveError}</p>
      {/if}
      {#if watchReplayError}
        <p class="err">{watchReplayError}</p>
      {/if}
    </section>
  </main>

  <!-- 底部操作条 -->
  <footer class="actionbar rise-in" style="--i:5" bind:this={actionbarEl}>
    <div class="bar-pulse" aria-hidden="true"></div>
    {#if onBack}
      <button class="act back" onclick={onBack}>
        <span class="ico" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="13" height="13"><path d="M10 2 4 8l6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" /></svg>
        </span>
        Back
      </button>
    {/if}
    <div class="spacer"></div>
    {#if !isReplayWatch}
      {#if replayId && onWatchReplay}
        <button class="act" onclick={() => watchReplay()}>查看回放</button>
      {/if}
      {#if onRetry}
        <button class="act retry" onclick={onRetry}>
          <span class="ico" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="13" height="13"><path d="M13 8a5 5 0 1 1-1.6-3.6M13 1.5V5H9.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" /></svg>
          </span>
          Retry
        </button>
      {/if}
      <button
        class="act save shear"
        class:done={saveStatus === 'saved'}
        onclick={saveScore}
        disabled={saveStatus === 'saving' || saveStatus === 'saved'}
      >
        <span class="unshear act-inner">
          <span class="ico" aria-hidden="true">
            {#if saveStatus === 'saved'}
              <svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" /></svg>
            {:else}
              <svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2v8m0 0 3.2-3.2M8 10 4.8 6.8M2.5 13.5h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" /></svg>
            {/if}
          </span>
          {#if saveStatus === 'saving'}Saving…{:else if saveStatus === 'saved'}Saved{:else}Save score{/if}
        </span>
      </button>
    {/if}
  </footer>
</div>

<style>
  /* =========================================================================================
   * 整屏栅格：顶部谱面条 / 中部主舞台 / 底部操作条。三行都实体化，不留自然高度造成的底部空洞。
   * ========================================================================================= */
  .results {
    position: relative;
    isolation: isolate;
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    overflow: hidden;

    /* 每个评级的主色，全部取自 app.css 的语义 token（不是官方色值）。 */
    --rank-colour: var(--accent);
  }
  .results.rank-X { --rank-colour: color-mix(in srgb, var(--amber) 72%, white); }
  .results.rank-S { --rank-colour: var(--amber); }
  .results.rank-A { --rank-colour: var(--mint); }
  .results.rank-B { --rank-colour: var(--accent); }
  .results.rank-C { --rank-colour: var(--cyan); }
  .results.rank-D { --rank-colour: var(--rose); }

  /* 节拍强度：有音乐时用 beatSync.pulse，kiai 段加倍；没音乐时 .idle 走 CSS 静息呼吸。 */
  .results { --beat: calc(var(--pulse, 0) * (1 + var(--kiai, 0) * 0.7)); }

  /* ---- 背景层 ---------------------------------------------------------------------------- */
  .bg { position: absolute; inset: 0; z-index: 0; overflow: hidden; pointer-events: none; }

  .bg-cover {
    position: absolute;
    inset: -6%;
    background-size: cover;
    background-position: center;
    filter: blur(46px) saturate(0.45) brightness(0.42);
    opacity: 0.46;
    transform: scale(1.06);
    animation: coverIn 1.4s var(--ease-out) both;
  }
  /* 封面是用户自己导入的图，色相完全不可控（截图里一张偏绿的封面就把整屏的蓝色体系拽歪了）。
     用 mix-blend-mode:color 铺一层主色，只替换色相/饱和度、保留亮度起伏 —— 背景仍有实体的
     明暗层次，但永远不会和全站蓝色体系打架。 */
  .bg-cover::after {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--accent-deep);
    mix-blend-mode: color;
    opacity: 0.72;
  }
  @keyframes coverIn {
    from { opacity: 0; transform: scale(1.16); }
    to   { opacity: 0.55; transform: scale(1.06); }
  }

  /* 扁平化（P1 去渐变）：原来是两层斜向/纵向的暗化渐变，现在换成一层均匀压暗的纱。封面依旧被压到
     足以读清前景文字的亮度，但屏幕上不再有一块"从左上往右下越来越亮"的过渡带。 */
  .bg-scrim {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, var(--bg-deep) 78%, transparent);
  }

  /* 评级色的重心落在左侧评级牌后面。扁平化后不再用 radial-gradient 画一团光，而是一块纯评级色的
     圆形色块 + blur —— blur 属于"发光"手法（同 box-shadow glow），填充本身是纯色。 */
  .bg-rankglow {
    position: absolute;
    /* 尺寸/alpha 比渐变版收得更紧：实心圆到边缘才开始 blur，直接沿用原来的 46vw/0.13 会在左半屏
       糊出一团比原来更重的色云（第 3 轮截图实测），所以缩到 32vw 并压低 alpha。 */
    width: 32vw;
    height: 32vw;
    left: 8%;
    top: 50%;
    transform: translateY(-50%) scale(calc(1 + var(--beat) * 0.06));
    border-radius: 50%;
    background: var(--rank-colour);
    opacity: calc(0.06 + var(--beat) * 0.05);
    filter: blur(80px);
    transition: opacity 90ms linear, transform 90ms linear;
  }

  /* 斜切主楔形：把画面切成"评级区 / 数据区"两块，是这一屏最主要的构图装置，也是全站签名几何
     语言（app.css --shear）在背景上的落地。上一轮用三条散光束，截图看下来只是一团分不清意图的
     脏色块，改成一整块有明确边界的楔形后画面立刻有了方向。 */
  .bg-wedge {
    position: absolute;
    top: -12%;
    bottom: -12%;
    left: -8%;
    width: 44%;
    transform: skewX(var(--shear));
    /* 扁平化：楔形本身改成一块纯 surface 色块。构图装置的作用来自"它有明确的斜切边界"，不来自
       内部的明暗过渡 —— 去掉四段 color-stop 之后边界反而更清楚。 */
    background: color-mix(in srgb, var(--surface-1) 72%, transparent);
  }
  /* 楔形右缘：扁平化后回到一条描边。第一轮试过 3px 纯评级色实线，截图里立刻复现了注释里记载的
     "横贯全屏的红划痕"问题（评级色饱和度太高，一条满高实线读起来像渲染瑕疵），所以改成中性的
     1px 白色系 hairline —— 分界靠楔形本身的纯色色阶 + 这条细边，颜色情绪交给一层同评级色的
     glow（box-shadow，不是渐变填充）去带。 */
  .bg-wedge::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    right: -1px;
    width: 1px;
    background: var(--line-strong);
    box-shadow: 0 0 26px color-mix(in srgb, var(--rank-colour) 30%, transparent);
    opacity: calc(0.5 + var(--beat) * 0.4);
    transition: opacity 90ms linear;
  }
  .results.idle .bg-wedge::after { animation: restEdge 3.4s var(--ease-in-out) infinite; }
  @keyframes restEdge { 0%, 100% { opacity: 0.14; } 50% { opacity: 0.34; } }

  .bg-beam {
    position: absolute;
    top: -25%;
    height: 150%;
    left: 78%;
    width: 240px;
    transform: skewX(var(--shear));
    /* 扁平化：纯色斜切光柱（原本是纵向 transparent->cyan->transparent 渐变）。 */
    background: color-mix(in srgb, var(--cyan) 6%, transparent);
    opacity: 0.5;
  }

  /* 扁平化：原来是一圈 radial-gradient 暗角。暗角是典型的"用渐变堆纵深"，直接删掉填充，改成一圈
     内描边把画面收边 —— 边界感保留，画面中心不再被一层渐渐变暗的圆环压住。 */
  .bg-vignette {
    position: absolute;
    inset: 0;
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--line);
  }

  /* =========================================================================================
   * 顶部谱面条
   * ========================================================================================= */
  .topbar {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--s5);
    padding: var(--s4) var(--s7);
    /* 扁平化：纯色条（原本从左到右淡出）。 */
    background: color-mix(in srgb, var(--surface-1) 82%, transparent);
    border-bottom: 1px solid var(--line);
  }
  /* 顶部一条跟着拍子亮起来的强调线 —— 全屏最上缘的节奏指示。 */
  .topbar::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    /* 扁平化：一条纯评级色的实线（原本是 rank->accent->transparent 三段渐变）。 */
    background: var(--rank-colour);
    opacity: calc(0.35 + var(--beat) * 0.65);
    transition: opacity 90ms linear;
  }

  .tb-tags { display: flex; gap: var(--s2); flex-shrink: 0; }

  .chip {
    display: inline-block;
    padding: 4px 12px;
    font-size: 0.66rem;
    font-weight: 800;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    border-radius: var(--r1);
    background: var(--surface-3);
    color: var(--text-soft);
    border: 1px solid var(--line-strong);
  }
  .chip.mode { background: var(--accent-deep); color: var(--text); border-color: transparent; }
  .chip.replay { background: color-mix(in srgb, var(--violet) 22%, var(--surface-2)); color: var(--violet); border-color: color-mix(in srgb, var(--violet) 45%, transparent); }
  .chip.mod { padding: 4px 9px; background: color-mix(in srgb, var(--amber, #ffb454) 16%, var(--surface-1)); color: var(--amber, #ffb454); border-color: color-mix(in srgb, var(--amber, #ffb454) 42%, transparent); letter-spacing: 0.06em; }
  .played { flex-shrink: 0; font-size: 0.76rem; color: var(--faint); letter-spacing: 0.04em; }
  .chip.star { flex-shrink: 0; color: var(--cyan); border-color: color-mix(in srgb, var(--cyan) 40%, transparent); background: color-mix(in srgb, var(--cyan) 12%, var(--surface-1)); letter-spacing: 0.04em; }

  .tb-main { min-width: 0; flex: 1; }
  .title {
    margin: 0;
    font-size: clamp(1.15rem, 1.9vw, 1.7rem);
    font-weight: 800;
    letter-spacing: -0.01em;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    margin: 2px 0 0;
    font-size: 0.82rem;
    color: var(--dim);
    display: flex;
    gap: var(--s2);
    white-space: nowrap;
    overflow: hidden;
  }
  .sub .version { color: var(--accent-bright); font-weight: 600; }
  .sub .slash { color: var(--faint); }

  /* =========================================================================================
   * 主舞台：左评级 / 右数据
   * ========================================================================================= */
  .stage {
    position: relative;
    z-index: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(300px, 33%) minmax(0, 1fr);
    gap: var(--s7);
    padding: var(--s5) var(--s7);
    /* stretch 而不是 center：上一轮 center 让两栏都只占自然高度，主舞台下半屏整片死区
       （截图确认约 200px 空白）。拉满后由 .judge-panel/.judgements 吸收剩余高度。 */
    align-items: stretch;
  }

  /* ---- 评级牌 ---------------------------------------------------------------------------- */
  .rank-stage {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--s3);
    min-height: 0;
  }

  .stage-cap {
    font-size: 0.68rem;
    font-weight: 800;
    letter-spacing: 0.38em;
    text-indent: 0.38em;
    color: var(--faint);
    text-transform: uppercase;
  }

  .plate-wrap {
    position: relative;
    display: grid;
    place-items: center;
    width: min(25vw, 370px);
    aspect-ratio: 1 / 1;
  }

  .halo {
    position: absolute;
    /* 同 .bg-rankglow：实心圆 + blur 取代 radial-gradient，范围相应收紧。 */
    inset: -6%;
    border-radius: 50%;
    background: var(--rank-colour);
    opacity: calc(0.1 + var(--beat) * 0.18);
    filter: blur(46px);
    transform: scale(calc(1 + var(--beat) * 0.11));
    transition: opacity 90ms linear, transform 90ms linear;
  }
  /* 没有音乐时的兜底静息呼吸 —— 界面不允许完全定住。 */
  .results.idle .halo { animation: restBreath 3.4s var(--ease-in-out) infinite; }
  @keyframes restBreath {
    0%, 100% { opacity: 0.16; transform: scale(1); }
    50%      { opacity: 0.3;  transform: scale(1.06); }
  }

  /* 高评级（SS/S）才出现的放射光条 —— 让好成绩真的有"奖励感"。 */
  .rays { position: absolute; inset: -30%; opacity: 0; }
  .results.high .rays {
    opacity: calc(0.34 + var(--beat) * 0.4);
    background:
      conic-gradient(
        from 0deg,
        transparent 0deg 8deg, color-mix(in srgb, var(--rank-colour) 55%, transparent) 8deg 10deg,
        transparent 10deg 42deg, color-mix(in srgb, var(--rank-colour) 40%, transparent) 42deg 43deg,
        transparent 43deg 78deg, color-mix(in srgb, var(--rank-colour) 50%, transparent) 78deg 81deg,
        transparent 81deg 130deg, color-mix(in srgb, var(--rank-colour) 35%, transparent) 130deg 131deg,
        transparent 131deg 175deg, color-mix(in srgb, var(--rank-colour) 50%, transparent) 175deg 178deg,
        transparent 178deg 220deg, color-mix(in srgb, var(--rank-colour) 40%, transparent) 220deg 221deg,
        transparent 221deg 268deg, color-mix(in srgb, var(--rank-colour) 55%, transparent) 268deg 271deg,
        transparent 271deg 315deg, color-mix(in srgb, var(--rank-colour) 38%, transparent) 315deg 316deg,
        transparent 316deg 360deg
      );
    -webkit-mask: radial-gradient(circle, #000 12%, transparent 62%);
    mask: radial-gradient(circle, #000 12%, transparent 62%);
    animation: raySpin 34s linear infinite;
    transition: opacity 110ms linear;
  }
  @keyframes raySpin { to { transform: rotate(360deg); } }

  /* 评级牌本体：斜切平行四边形（本项目的签名造型），不是圆章。 */
  .rank-block {
    position: relative;
    width: 78%;
    height: 82%;
    display: grid;
    place-items: center;
    border-radius: var(--r2);
    /* 扁平化（这一屏最大面积的渐变，优先级最高）：原来是一整块 155° 的三段斜向渐变，从评级色一路
       压到 bg-deep，视觉上是"打了光的金属牌"。现在改成单一纯色底（评级色只掺 16% 进 surface-1，
       保证 D/C 这种暗色评级也不会糊成黑块）+ 2px 评级色描边 + 一条内侧细边高光；立体感全部由
       描边/高光/外发光承担，填充本身彻底平。 */
    background: color-mix(in srgb, var(--rank-colour) 16%, var(--surface-1));
    border: 2px solid color-mix(in srgb, var(--rank-colour) 62%, transparent);
    box-shadow:
      0 0 0 1px rgba(0, 0, 0, 0.5),
      inset 0 1px 0 color-mix(in srgb, var(--rank-colour) 55%, transparent),
      0 calc(14px + var(--beat) * 6px) calc(46px + var(--beat) * 34px)
        color-mix(in srgb, var(--rank-colour) calc((22 + var(--beat) * 30) * 1%), transparent),
      var(--shadow-3);
    transform: skewX(var(--shear)) scale(calc(1 + var(--beat) * 0.022));
    transition: box-shadow 90ms linear, transform 90ms linear;
    animation: plateIn 0.8s var(--ease-spring) 260ms backwards;
  }
  /* 牌子上下缘的厚重色条 —— 建立"这是一块牌子"的实体感。扁平化：两条都是纯评级色实心条
     （原本各自从评级色淡出到透明）。 */
  .rank-block::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 6px;
    background: var(--rank-colour);
    border-radius: var(--r2) var(--r2) 0 0;
  }
  .rank-block::after {
    content: '';
    position: absolute;
    left: 0;
    right: 30%;
    bottom: 0;
    height: 3px;
    background: color-mix(in srgb, var(--rank-colour) 55%, transparent);
  }
  @keyframes plateIn {
    from { opacity: 0; transform: skewX(var(--shear)) scale(0.72) translateY(26px); }
    to   { opacity: 1; }
  }

  .rank-letter {
    font-family: var(--font-num);
    font-size: clamp(4.5rem, 13vw, 11rem);
    font-weight: 900;
    line-height: 0.86;
    letter-spacing: -0.04em;
    color: var(--rank-colour);
    text-shadow:
      0 0 calc(24px + var(--beat) * 26px) color-mix(in srgb, var(--rank-colour) 62%, transparent),
      0 4px 0 rgba(0, 0, 0, 0.35);
    animation: letterIn 0.7s var(--ease-spring) 380ms backwards;
    transition: text-shadow 90ms linear;
  }
  @keyframes letterIn {
    from { opacity: 0; transform: skewX(var(--shear-back)) scale(1.9); filter: blur(14px); }
    to   { opacity: 1; filter: blur(0); }
  }

  /* HealthProcessor.HasFailed marker — a corner ribbon on the rank plate, not a replacement rank
     (a failed play still computes/shows whatever letter its accuracy earns; official's FailOverlay
     doesn't invent a separate "F" rank either). */
  .fail-badge {
    position: absolute;
    top: 10px;
    right: -8px;
    padding: 4px 12px;
    font-size: 0.7rem;
    font-weight: 800;
    letter-spacing: 0.16em;
    color: var(--bg-deep);
    background: var(--rose);
    border-radius: var(--r1);
    box-shadow: var(--shadow-2), 0 0 16px rgba(239, 68, 68, 0.45);
    animation: plateIn 0.8s var(--ease-spring) 420ms backwards;
  }

  .rank-caption {
    margin: 0;
    font-size: 1.02rem;
    font-weight: 700;
    letter-spacing: 0.18em;
    text-indent: 0.18em;
    color: color-mix(in srgb, var(--rank-colour) 78%, var(--text));
    animation: rise-in var(--t-slow) var(--ease-out) 620ms backwards;
  }

  /* 准确率弧 -> 做成一条斜切进度条，评级牌下方的第二层信息。 */
  .acc-arc {
    width: min(25vw, 370px);
    height: 6px;
    background: color-mix(in srgb, var(--text) 8%, transparent);
    transform: skewX(var(--shear));
    border-radius: 1px;
    overflow: hidden;
  }
  .acc-arc-fill {
    display: block;
    height: 100%;
    width: calc(var(--frac) * 100%);
    /* 扁平化：纯评级色填充（原本从 45% 淡入到实色），发光交给 box-shadow。 */
    background: var(--rank-colour);
    box-shadow: 0 0 14px color-mix(in srgb, var(--rank-colour) 60%, transparent);
    transform-origin: left center;
    animation: growX 0.9s var(--ease-out) 640ms backwards;
  }
  @keyframes growX { from { transform: scaleX(0); } to { transform: scaleX(1); } }

  /* 谱面参数：左栏下半部本来是一片空的，用真实数据（不是装饰）把它填起来，顺便补上结算页
     缺的"这局打的是什么谱"信息。刻意避开 .stat/.stat-value 类名 —— 那是测试钩子。 */
  .mapstats {
    margin: var(--s2) 0 0;
    width: min(25vw, 370px);
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 1px;
    background: var(--line);
    border: 1px solid var(--line);
    border-radius: var(--r1);
    overflow: hidden;
    animation: rise-in var(--t-slow) var(--ease-out) 760ms backwards;
  }
  .ms-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
    padding: var(--s2) var(--s1);
    background: color-mix(in srgb, var(--surface-1) 72%, transparent);
    transition: background var(--t-fast) var(--ease-out);
  }
  .ms-item:hover { background: var(--surface-2); }
  .ms-label {
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .ms-value {
    margin: 0;
    font-family: var(--font-num);
    font-size: 0.98rem;
    font-weight: 800;
    line-height: 1.15;
    color: var(--text-soft);
  }

  .next-rank {
    margin: 0;
    font-size: 0.78rem;
    color: var(--dim);
    letter-spacing: 0.04em;
    animation: rise-in var(--t-slow) var(--ease-out) 760ms backwards;
  }
  .next-rank b { color: var(--text-soft); font-weight: 800; }
  /* 注：.mapstats/.ms-* 的样式在上方 .acc-arc 之后已经定义过一份，这里不再重复。 */

  /* =========================================================================================
   * 右栏：分数 / 统计 / 判定
   * ========================================================================================= */
  .readout {
    display: flex;
    flex-direction: column;
    /* 居中而不是让判定面板 flex:1 吃掉全部余高：taiko 只有 3 行判定，上一轮 space-around 把它们
       撑成三条相隔 130px 的孤零零横线，截图看下来像排版塌了。余高分到整列上下两端做呼吸，比塞进
       行间当空洞好得多。 */
    justify-content: center;
    gap: var(--s5);
    min-height: 0;
  }

  .score-block { display: flex; flex-direction: column; gap: 2px; }
  .score-cap {
    font-size: 0.66rem;
    font-weight: 800;
    letter-spacing: 0.34em;
    text-indent: 0.34em;
    color: var(--faint);
    text-transform: uppercase;
  }
  .score-value {
    font-family: var(--font-num);
    font-size: clamp(2.8rem, 7vw, 6.6rem);
    font-weight: 900;
    line-height: 0.95;
    letter-spacing: -0.035em;
    /* 曾经用 background-clip:text + 透明文字做渐变数字，截图看下来千分位逗号整个消失（"25,013"
       读成 "25 013"）。改回实心色 + 发光，既更亮更有冲击力，也不再有裁切吞字形的风险。 */
    color: var(--text);
    text-shadow: 0 0 calc(26px + var(--beat) * 24px) color-mix(in srgb, var(--accent) 42%, transparent);
    transition: text-shadow 90ms linear;
  }
  /* 逐位揭示。span 之间在模板里没有空白，innerText 仍然是 "12,012"。 */
  .sd {
    display: inline-block;
    animation: digitIn 0.5s var(--ease-spring) backwards;
    animation-delay: calc(360ms + var(--d) * 55ms);
  }
  /* 千分位逗号：上一轮压到 opacity .4 又配上 background-clip:text 的渐变，截图里直接看不见，
     "12,012" 读成了 "12 012"。保持可见但不抢眼即可。 */
  /* 千分位逗号不做任何压暗：试过 .4 和 .75/.85，在纯白数字旁边都会变成一个发灰、像渲染瑕疵的
     独立小块（逐轮截图确认）。字形本身已经比数字小，不需要再降对比。 */
  .sd.sep { opacity: 1; }
  @keyframes digitIn {
    from { opacity: 0; transform: translateY(0.32em) scale(0.72); filter: blur(6px); }
    to   { opacity: 1; filter: blur(0); }
  }

  /* ---- 三项统计（斜切瓦片）------------------------------------------------------------------ */
  .stat-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--s3);
  }
  .stat {
    /* 三项主统计是这一屏除评级外最该被看到的数字，给足体量：上一轮 14px 内边距 + 2rem 数字
       在 1600×900 下只占 80px 高，右栏整体显得头重脚轻、下半片空。 */
    padding: var(--s4) var(--s5) var(--s4);
    min-height: 118px;
    display: flex;
    align-items: center;
    /* 扁平化：统计卡片是这一屏第二显眼的渐变（三张并排的斜向渐变块）。改成纯 surface-2 底 +
       原有描边 + 一条内侧细边高光，卡片之间的层级靠 border/hover 抬色区分，不靠明暗过渡。 */
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-left: 3px solid var(--line-strong);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
    border-radius: var(--r1);
    box-shadow: var(--shadow-1);
    transition: transform var(--t-fast) var(--ease-out), border-color var(--t-fast) var(--ease-out),
      box-shadow var(--t-base) var(--ease-out), background var(--t-fast) var(--ease-out);
  }
  .stat:hover {
    transform: skewX(var(--shear)) translateY(-3px);
    border-color: var(--line-accent);
    border-left-color: var(--accent);
    background: var(--surface-3);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07), var(--shadow-2), var(--glow-soft);
  }
  /* 主统计卡：纯色底掺一点 accent（原本是 accent->surface-1 的斜向渐变）。 */
  .stat.primary { border-left-color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, var(--surface-2)); }
  .stat-inner { display: flex; flex-direction: column; gap: 1px; }
  .stat-value {
    font-family: var(--font-num);
    font-size: clamp(1.6rem, 3vw, 2.9rem);
    font-weight: 800;
    line-height: 1.05;
    letter-spacing: -0.025em;
    animation: statIn 0.55s var(--ease-spring) backwards;
  }
  .stat:nth-child(1) .stat-value { animation-delay: 520ms; color: var(--accent-bright); }
  .stat:nth-child(2) .stat-value { animation-delay: 590ms; }
  .stat:nth-child(3) .stat-value { animation-delay: 660ms; }
  @keyframes statIn {
    from { opacity: 0; transform: translateY(10px) scale(0.86); }
    to   { opacity: 1; }
  }
  .stat-label {
    font-size: 0.66rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--dim);
  }

  /* ---- 判定明细 ---------------------------------------------------------------------------- */
  .judge-panel {
    /* 0 0 auto（按内容尺寸、不收缩）而不是 0 1 auto：右栏空间紧时原来的可收缩会把 .judgements 压
       矮，50px 固定行高的档位随即被 overflow+居中裁掉上下（用户截图确认 taiko 三档露半截）。按内容
       尺寸后所有档位始终完整可见；配合更紧凑的行高，2–6 档都在一屏内放得下。 */
    flex: 0 0 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s3);
    padding: var(--s4) var(--s5);
    background: color-mix(in srgb, var(--surface-1) 78%, transparent);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    box-shadow: var(--shadow-2);
    backdrop-filter: blur(10px);
  }
  .judge-head { display: flex; align-items: baseline; justify-content: space-between; }
  .judge-title {
    font-size: 0.72rem;
    font-weight: 800;
    letter-spacing: 0.26em;
    text-indent: 0.26em;
    color: var(--text-soft);
  }
  .judge-total { font-size: 0.72rem; color: var(--faint); }

  .judgements {
    list-style: none;
    margin: 0;
    padding: 0;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    /* center 而不是 stretch：catch 只有 great/miss 两档，行高被 max-height 封顶后余高会全部
       堆到面板底部（截图确认约 180px 空白）。居中让余高上下平摊，读起来是留白而不是塌陷。
       mania 六行时行本来就填满，这一条不产生影响。 */
    justify-content: center;
    gap: var(--s2);
    overflow: auto;
  }

  .j-row {
    display: grid;
    grid-template-columns: 104px minmax(0, 1fr) 4ch 4.2ch;
    align-items: center;
    gap: var(--s4);
    --j-colour: var(--accent);
    /* 行画成一条"带"：有实体背景后，行距读起来是节奏而不是排版塌了。
       固定行高而不是平分面板高度 —— 平分的话 catch（只有 Great/Miss 两档）会把两行撑到
       104px 上限、面板底部空出一大块（截图确认）。现在面板高度由行数决定，2 档到 6 档
       都是同一个行高，多出来的余高由 .readout 的居中均分到上下两端。 */
    flex: 0 0 auto;
    min-height: 42px;
    padding: 0 var(--s3);
    /* 扁平化：纯色行底（原本是判定色向右淡出）。 */
    background: color-mix(in srgb, var(--j-colour) 5%, transparent);
    border-radius: 0 var(--r1) var(--r1) 0;
    transition: background var(--t-fast) var(--ease-out);
  }
  .j-row:hover { background: color-mix(in srgb, var(--j-colour) 11%, transparent); }
  .j-great, .j-perfect { --j-colour: var(--accent); }
  .j-perfect { --j-colour: var(--accent-bright); }
  .j-good, .j-ok { --j-colour: var(--mint); }
  .j-meh { --j-colour: var(--amber); }
  .j-miss { --j-colour: var(--rose); }

  .j-label {
    display: block;
    padding: 3px 0;
    text-align: center;
    font-size: 0.7rem;
    font-weight: 800;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--j-colour);
    background: color-mix(in srgb, var(--j-colour) 15%, transparent);
    border-left: 2px solid var(--j-colour);
    border-radius: 0 var(--r1) var(--r1) 0;
  }

  .j-bar {
    position: relative;
    height: 18px;
    background: color-mix(in srgb, var(--text) 6%, transparent);
    border-radius: 1px;
    overflow: hidden;
    transform: skewX(var(--shear));
  }
  .j-bar-fill {
    position: absolute;
    inset: 0;
    width: calc(var(--frac, 0) * 100%);
    /* 扁平化：判定明细的条改成纯判定色实心条（原本从 30% 淡入到实色）。 */
    background: var(--j-colour);
    box-shadow: 0 0 16px color-mix(in srgb, var(--j-colour) 45%, transparent);
    transform-origin: left center;
    animation: growX 0.75s var(--ease-out) backwards;
    animation-delay: calc(700ms + var(--i, 0) * 90ms);
  }

  .j-count {
    font-family: var(--font-num);
    text-align: right;
    font-size: 1.9rem;
    font-weight: 900;
    line-height: 1;
    letter-spacing: -0.03em;
    color: var(--j-colour);
    animation: statIn 0.5s var(--ease-spring) backwards;
    animation-delay: calc(740ms + var(--i, 0) * 90ms);
  }
  /* 占比：把判定明细从"几个孤零零的数"补成有信息密度的一块，同时不碰 .j-count 的纯数字文本
     （tests/gameplay-judgement*.spec.ts 直接 Number(.j-count 的 innerText)）。 */
  .j-share {
    text-align: right;
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--faint);
    animation: fade-in var(--t-slow) var(--ease-out) backwards;
    animation-delay: calc(820ms + var(--i, 0) * 90ms);
  }

  /* ---- 判定分布 + Unstable Rate（PARITY #19）------------------------------------------------ */
  .hiterror-panel {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--s3);
    padding: var(--s4) var(--s5);
    background: color-mix(in srgb, var(--surface-1) 78%, transparent);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    box-shadow: var(--shadow-2);
    backdrop-filter: blur(10px);
  }
  .he-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--s4); }
  .he-title {
    font-size: 0.72rem;
    font-weight: 800;
    letter-spacing: 0.26em;
    text-indent: 0.26em;
    color: var(--text-soft);
  }
  .he-metrics { display: flex; gap: var(--s5); }
  .he-metric { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; }
  .he-metric-value {
    font-family: var(--font-num);
    font-size: 1.1rem;
    font-weight: 800;
    line-height: 1.1;
    color: var(--accent-bright);
  }
  .he-metric-label {
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--faint);
  }

  /* 101 根柱子（TOTAL_BINS）铺满宽度；column-reverse 让多档判定在同一箱内从底部往上堆叠 ——
     每段高度只是自己 count/maxCount 的比例，多段依次排列在 flex 列里，总可视高度自然等于
     该箱堆叠总数/maxCount，不需要额外算累计偏移。 */
  .he-bars {
    display: flex;
    align-items: flex-end;
    height: 96px;
    gap: 1px;
  }
  .he-bin {
    flex: 1;
    min-width: 1px;
    height: 100%;
    display: flex;
    flex-direction: column-reverse;
  }
  /* 中心箱（判定线正上方）描边区分 —— 对照官方中心柱首段强制白色的做法，改用整箱描边而不是
     纯白填充，保持本项目自己的调色克制；用整箱而不是 :first-child 是因为空箱渲染的是
     .he-floor 占位点而不是判定段，:first-child 选择器在两种情况下会选中不同性质的元素。 */
  .he-bin.centre { box-shadow: inset 0 0 0 1px var(--line-accent); border-radius: 1px; }
  .he-seg { display: block; width: 100%; flex-shrink: 0; height: calc(var(--h, 0) * 100%); }
  /* 空箱的高度地板 —— 对照官方 Bar.minimum_height=0.02f 的灰点，完全没有样本的箱不该直接消失。 */
  .he-floor {
    display: block;
    width: 100%;
    height: 2%;
    min-height: 2px;
    background: color-mix(in srgb, var(--text) 12%, transparent);
  }
  /* 判定色映射，与 HitErrorBar.svelte / .judge-panel 的 .j-* 同一套 token（Svelte 作用域样式
     不跨组件共享，这是第三份一致但不 DRY 的拷贝）。没有 .j-miss 分支 —— Miss 永远不会出现在
     这份分布里（AffectsUnstableRate 排除），这一行本身就是那条规则的落地，不是遗漏。 */
  .he-seg.j-great, .he-seg.j-perfect { background: var(--accent); }
  .he-seg.j-perfect { background: var(--accent-bright); }
  .he-seg.j-good, .he-seg.j-ok { background: var(--mint); }
  .he-seg.j-meh { background: var(--amber); }

  .he-axis {
    display: flex;
    justify-content: space-between;
    font-family: var(--font-num);
    font-size: 0.62rem;
    color: var(--faint);
  }
  .he-axis-lbl.centre { color: var(--dim); }

  .err {
    margin: 0;
    color: var(--rose);
    font-size: 0.85rem;
    padding: var(--s2) var(--s4);
    border-radius: var(--r1);
    background: color-mix(in srgb, var(--rose) 12%, transparent);
    border-left: 3px solid var(--rose);
  }

  /* =========================================================================================
   * 底部操作条
   * ========================================================================================= */
  .actionbar {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--s3);
    padding: var(--s4) var(--s7);
    /* 扁平化：纯色底栏（原本从 bg-deep 竖向淡到 surface-1）。 */
    background: color-mix(in srgb, var(--surface-1) 88%, transparent);
    border-top: 1px solid var(--line);
  }
  .bar-pulse {
    position: absolute;
    left: 0;
    right: 0;
    top: -1px;
    height: 2px;
    /* 扁平化：一条纯 accent 实线（原本是 transparent->accent->rank->transparent 四段渐变）。 */
    background: var(--accent);
    opacity: calc(0.28 + var(--beat) * 0.6);
    transition: opacity 90ms linear;
  }
  .results.idle .bar-pulse { animation: restBar 3.4s var(--ease-in-out) infinite; }
  @keyframes restBar { 0%, 100% { opacity: 0.22; } 50% { opacity: 0.5; } }

  .spacer { flex: 1; }

  .act {
    display: inline-flex;
    align-items: center;
    gap: var(--s2);
    padding: 11px 22px;
    border-radius: var(--r1);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--text-soft);
    font-weight: 700;
    letter-spacing: 0.02em;
    transition: background var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out),
      border-color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out),
      box-shadow var(--t-base) var(--ease-out);
  }
  .act .ico { display: inline-flex; opacity: 0.9; }
  .act:hover:not(:disabled) { background: var(--surface-3); color: var(--text); border-color: var(--line-accent); transform: translateY(-2px); }
  .act:active:not(:disabled) { transform: translateY(0) scale(0.98); }

  .act.save {
    padding: 11px 30px;
    /* 扁平化：纯 accent 底 + 内侧细边高光（原本是 bright->deep 的 135° 渐变）。 */
    background: var(--accent);
    border-color: transparent;
    color: var(--accent-ink);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), var(--glow-soft);
  }
  .act.save .act-inner { display: inline-flex; align-items: center; gap: var(--s2); }
  .act.save:hover:not(:disabled) {
    background: var(--accent-bright);
    color: var(--accent-ink);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), var(--glow);
    transform: skewX(var(--shear)) translateY(-2px);
  }
  .act.save:disabled { cursor: default; }
  .act.save.done {
    background: var(--mint);
    color: var(--accent-ink);
    box-shadow: 0 0 22px color-mix(in srgb, var(--mint) 35%, transparent);
  }

  /* =========================================================================================
   * 窄屏退让：单栏堆叠，评级牌缩小。
   * ========================================================================================= */
  @media (max-width: 1080px) {
    .stage { grid-template-columns: 1fr; gap: var(--s5); padding: var(--s4) var(--s5); align-items: start; overflow: auto; }
    .plate-wrap { width: min(46vw, 210px); }
    .acc-arc { width: min(46vw, 210px); }
    .topbar, .actionbar { padding-left: var(--s5); padding-right: var(--s5); }
  }
</style>
