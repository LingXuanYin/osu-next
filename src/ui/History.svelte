<script lang="ts">
  // Score/replay history browser (SPEC.md gap: storage/db.ts's `scores`/`replays` stores were
  // write-only — nothing ever read them back). Reads every StoredScore, resolves its beatmap's
  // display info by loading the owning beatmapset from `library` (same pattern SongSelect.svelte
  // uses for its own listing) so a deleted/corrupt beatmapset degrades to a clear placeholder
  // rather than breaking the whole list.
  //
  // "观看回放" (watch replay) is offered for all four modes — see GameplayScreen.svelte's own
  // replay-mode scope note for how osu!/catch's continuous cursor/catcher position now reaches
  // judgement during playback too (ReplayPlayer.attach() wires its own interpolator into
  // ModeRuleset.setExternalCursorPosition), the same mechanism Autoplay (#11) reuses.
  //
  // --- Visual/layout notes (see docs/HANDOFF.md for why this screen was rebuilt) ---------------
  // The previous version was a bare flex list on a black page: no background layer, no column
  // alignment (each row flexed independently so the score/date columns zig-zagged), no rank, no
  // hover feedback, and it referenced `var(--panel)` — a variable that does not exist in app.css,
  // so every "card" rendered fully transparent. This rebuild is a viewport-filling two-column
  // layout: a stats rail (big numbers + rank distribution, all derived from the real rows) beside
  // an aligned CSS-grid leaderboard, over a blurred cover-art backdrop. Everything reacts to
  // beatSync so the screen is alive while the jukebox plays.
  import { onMount, onDestroy } from 'svelte'
  import { scores, library, replays, type StoredScore } from '../storage/db'
  import { loadOsz, getArchiveFile } from '../beatmap/osz'
  import { computeRank, RANK_LABEL, type Rank } from './resultsRank'
  import { beatSync } from './beatSync.svelte'
  import type { Beatmap, BeatmapArchive, RulesetId } from '../beatmap/types'

  interface Props {
    onBack?: () => void
    onWatchReplay?: (replayId: string, beatmap: Beatmap, archive: BeatmapArchive, beatmapSetId: string, difficultyFilename: string) => void
  }
  let { onBack, onWatchReplay }: Props = $props()

  interface HistoryEntry {
    score: StoredScore
    beatmap: Beatmap | null
    archive: BeatmapArchive | null
    title: string
    artist: string
    version: string
    thumbnail: string | null
    /** Approximate — StoredScore keeps no per-judgement counts, so the miss-downgrade rule in
     *  computeRank() can never fire here. Accuracy-only mapping is the honest best available. */
    rank: Rank
  }

  const MODE_LABEL: Record<RulesetId, string> = { osu: 'osu!', taiko: 'taiko', catch: 'catch', mania: 'mania' }

  /** 封面缺失时的兜底图形：四个模式各一枚原创几何标记（同心环 / 对分圆 / 上升折线 / 四轨），
   *  全部是本项目自己写的 path，不涉及任何官方图标资产。比一块灰底占位好看得多，
   *  而且本身携带信息 —— 打包的示例谱面根本没有背景图，这条路径是常态而非异常。 */
  function modeGlyph(mode: string): string {
    switch (mode) {
      case 'taiko': return 'M14 6 A10 10 0 0 1 14 26 Z M18 6 A10 10 0 0 1 18 26 Z'
      case 'catch': return 'M6 22 L12 12 L18 18 L26 6 M6 26 L26 26'
      case 'mania': return 'M8 5 L8 27 M14 9 L14 27 M20 5 L20 27 M26 13 L26 27'
      default:      return 'M16 5 A11 11 0 1 1 15.99 5 M16 11 A5 5 0 1 1 15.99 11'
    }
  }
  const MODES: RulesetId[] = ['osu', 'taiko', 'catch', 'mania']
  // Every mode can watch its own replay now (#15) — kept as an explicit Set (rather than inlining
  // MODES at canWatch()'s call site) so the one remaining gate that set expresses — "is this mode's
  // replay-watch mechanism implemented at all" — stays a single, greppable place to shrink again if
  // that ever regresses for a mode, not silently folded into "every known mode".
  const REPLAY_WATCHABLE_MODES: Set<RulesetId> = new Set(MODES)
  const RANK_ORDER: Rank[] = ['X', 'S', 'A', 'B', 'C', 'D']

  type SortKey = 'recent' | 'score' | 'accuracy'
  const SORTS: { key: SortKey; label: string }[] = [
    { key: 'recent', label: '最新' },
    { key: 'score', label: '最高分' },
    { key: 'accuracy', label: '精度' },
  ]

  let entries = $state<HistoryEntry[]>([])
  let loading = $state(true)
  let sortKey = $state<SortKey>('recent')
  let modeFilter = $state<RulesetId | 'all'>('all')
  let hovered = $state<string | null>(null)

  // 键盘可达性：挂载即把焦点放到「返回」按钮，Esc 也返回主菜单，与其它屏一致。
  let backBtnEl: HTMLButtonElement | undefined = $state()

  function onHistoryKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape' && onBack && !e.defaultPrevented) {
      e.preventDefault()
      onBack()
    }
  }

  /** 筛选/排序这类分组按钮的方向键漫游：左右（或上下）在组内移动焦点，Home/End 跳到首尾。
   *  与 MainMenu 导航轨同一套做法 —— 所有按钮仍可 Tab 到达，方向键只是额外的组内快捷移动。 */
  function onGroupKeydown(e: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    const group = e.currentTarget as HTMLElement
    const btns = Array.from(group.querySelectorAll<HTMLButtonElement>('button'))
    if (btns.length === 0) return
    const idx = btns.indexOf(document.activeElement as HTMLButtonElement)
    if (idx === -1) return
    e.preventDefault()
    let next: number
    if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = btns.length - 1
    else {
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1
      next = (idx + dir + btns.length) % btns.length
    }
    btns[next].focus()
  }

  const objectUrls: string[] = []

  function buildThumbnail(archive: BeatmapArchive): string | null {
    try {
      for (const beatmap of archive.difficulties.values()) {
        if (!beatmap.backgroundFile) continue
        const bytes = getArchiveFile(archive, beatmap.backgroundFile)
        if (!bytes) continue
        const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
        objectUrls.push(url)
        return url
      }
    } catch {
      // Cosmetic only — a missing/corrupt background just falls back to the geometric placeholder.
    }
    return null
  }

  function rankOf(stored: StoredScore): Rank {
    const mode = (MODES as string[]).includes(stored.mode) ? (stored.mode as RulesetId) : 'osu'
    return computeRank(mode, stored.accuracy, {})
  }

  async function loadEntry(stored: StoredScore): Promise<HistoryEntry> {
    const base = { score: stored, thumbnail: null, rank: rankOf(stored) }
    try {
      const set = await library.get(stored.beatmapSetId)
      if (!set) return { ...base, beatmap: null, archive: null, title: '（谱面已从谱面库移除）', artist: '', version: stored.difficultyFilename }
      const archive = await loadOsz(set.data)
      const beatmap = archive.difficulties.get(stored.difficultyFilename) ?? null
      if (!beatmap) return { ...base, beatmap: null, archive: null, title: '（该难度已不存在）', artist: '', version: stored.difficultyFilename }
      return {
        ...base,
        beatmap, archive,
        title: beatmap.metadata.titleUnicode || beatmap.metadata.title,
        artist: beatmap.metadata.artistUnicode || beatmap.metadata.artist,
        version: beatmap.metadata.version,
        thumbnail: buildThumbnail(archive),
      }
    } catch (err) {
      return { ...base, beatmap: null, archive: null, title: `（加载失败：${String(err)}）`, artist: '', version: stored.difficultyFilename }
    }
  }

  onMount(() => {
    backBtnEl?.focus()
    let cancelled = false
    void (async () => {
      const ids = await scores.listIds()
      const stored = (await Promise.all(ids.map((id) => scores.get(id))))
        .filter((s): s is StoredScore => s !== undefined)
        .sort((a, b) => b.playedAt - a.playedAt)
      const loaded = await Promise.all(stored.map(loadEntry))
      if (cancelled) return
      entries = loaded
      loading = false
    })()
    return () => { cancelled = true }
  })

  onDestroy(() => { for (const url of objectUrls) URL.revokeObjectURL(url) })

  // 节拍：整屏共享一个 rAF，组件卸载后自动停。
  $effect(() => beatSync.attach())

  // --- 派生数据 -------------------------------------------------------------------------------
  const isEmpty = $derived(!loading && entries.length === 0)

  const modeCounts = $derived.by(() => {
    const counts = new Map<string, number>()
    for (const e of entries) counts.set(e.score.mode, (counts.get(e.score.mode) ?? 0) + 1)
    return counts
  })

  const visible = $derived.by(() => {
    const list = modeFilter === 'all' ? entries.slice() : entries.filter((e) => e.score.mode === modeFilter)
    if (sortKey === 'score') list.sort((a, b) => b.score.score - a.score.score)
    else if (sortKey === 'accuracy') list.sort((a, b) => b.score.accuracy - a.score.accuracy)
    else list.sort((a, b) => b.score.playedAt - a.score.playedAt)
    return list
  })

  const stats = $derived.by(() => {
    const list = visible
    const dist = new Map<Rank, number>()
    let best = 0, combo = 0, accSum = 0
    for (const e of list) {
      dist.set(e.rank, (dist.get(e.rank) ?? 0) + 1)
      best = Math.max(best, e.score.score)
      combo = Math.max(combo, e.score.maxCombo)
      accSum += e.score.accuracy
    }
    return { count: list.length, best, combo, acc: list.length ? accSum / list.length : 0, dist }
  })

  /** 最近若干场的精度走势（时间正序），给统计栏一条真实的迷你走势条。 */
  const trend = $derived.by(() =>
    visible.slice(0, 14).slice().sort((a, b) => a.score.playedAt - b.score.playedAt),
  )

  /** 走势条按"本窗口内的相对区间"缩放，而不是拿 accuracy 直接当高度百分比。
   *  直接映射时 92%/96%/99% 三场会画成三根几乎等高的满格柱子 —— 图表存在但读不出任何差别
   *  （第 1 轮截图确认）。归一化到窗口 min..max 才能真的看见起伏；上下各留边距，
   *  免得最低那场缩成一条看不见的线。区间过窄（全部打得差不多）时退回中间高度，不放大噪声。 */
  const trendRange = $derived.by(() => {
    let lo = Infinity
    let hi = -Infinity
    for (const e of trend) {
      lo = Math.min(lo, e.score.accuracy)
      hi = Math.max(hi, e.score.accuracy)
    }
    return { lo, hi }
  })

  function trendHeight(accuracy: number): number {
    const { lo, hi } = trendRange
    if (!Number.isFinite(lo) || hi - lo < 0.0005) return 62
    return 22 + ((accuracy - lo) / (hi - lo)) * 78
  }

  /** 空态"示例预览"用的行。文本字段一律是占位词（"谱面标题"/"艺术家"），只有数字是具体的 ——
   *  这样它读起来是一张带标注的版式图例，既不像卡住的 loading 骨架，也不会被误当成真实成绩。 */
  const SAMPLE_ROWS: { rank: Rank; mode: RulesetId; score: number; acc: number; combo: number }[] = [
    { rank: 'X', mode: 'osu', score: 1_000_000, acc: 1, combo: 512 },
    { rank: 'S', mode: 'mania', score: 942_180, acc: 0.9841, combo: 480 },
    { rank: 'A', mode: 'taiko', score: 713_905, acc: 0.9207, combo: 264 },
  ]

  /** 空态右栏的第二块示例：有数据时左侧统计栏长什么样。
   *  每个数字都从 SAMPLE_ROWS 现算，不另写一套常量 —— 否则很容易演变成"示例列表 3 行、
   *  示例统计写 47 场"这种自相矛盾的假数据，而这一屏的空态恰恰是靠"自洽"才不被误读成真实成绩。
   *  这块同时解决了列表示例下方那段约 330px 的空档。 */
  const SAMPLE_STATS = {
    count: SAMPLE_ROWS.length,
    best: Math.max(...SAMPLE_ROWS.map((s) => s.score)),
    combo: Math.max(...SAMPLE_ROWS.map((s) => s.combo)),
    acc: SAMPLE_ROWS.reduce((sum, s) => sum + s.acc, 0) / SAMPLE_ROWS.length,
    dist: RANK_ORDER.map((rank) => ({ rank, n: SAMPLE_ROWS.filter((s) => s.rank === rank).length })),
  }

  /** 背景用当前悬停条目的封面，没有悬停就用列表第一条 —— 让背景跟着指针"换气"。 */
  const backdrop = $derived.by(() => {
    const hit = hovered ? visible.find((e) => e.score.id === hovered) : null
    return (hit?.thumbnail ?? visible.find((e) => e.thumbnail)?.thumbnail) ?? null
  })

  // --- 数字过渡：统计栏的大数字变化时滚动到位，而不是硬闪 ---------------------------------------
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  class Tween {
    current = $state(0)
    #from = 0
    #to = 0
    #t0 = 0
    #raf = 0
    #dur: number
    constructor(dur = 620) { this.#dur = dur }
    to(target: number): void {
      if (target === this.#to) return
      if (reduceMotion) { this.#to = target; this.current = target; return }
      this.#from = this.current
      this.#to = target
      this.#t0 = performance.now()
      cancelAnimationFrame(this.#raf)
      const step = (): void => {
        const p = Math.min(1, (performance.now() - this.#t0) / this.#dur)
        const eased = 1 - Math.pow(1 - p, 3)
        this.current = this.#from + (this.#to - this.#from) * eased
        if (p < 1) this.#raf = requestAnimationFrame(step)
      }
      this.#raf = requestAnimationFrame(step)
    }
    stop(): void { cancelAnimationFrame(this.#raf) }
  }

  const tCount = new Tween(520)
  const tBest = new Tween()
  const tAcc = new Tween()
  const tCombo = new Tween()
  $effect(() => { tCount.to(stats.count) })
  $effect(() => { tBest.to(stats.best) })
  $effect(() => { tAcc.to(stats.acc) })
  $effect(() => { tCombo.to(stats.combo) })
  onDestroy(() => { tCount.stop(); tBest.stop(); tAcc.stop(); tCombo.stop() })

  // --- 格式化 ---------------------------------------------------------------------------------
  function formatDate(ms: number): string {
    return new Date(ms).toLocaleString()
  }

  function formatRelative(ms: number): string {
    const diff = Date.now() - ms
    const min = Math.floor(diff / 60000)
    if (min < 1) return '刚刚'
    if (min < 60) return `${min} 分钟前`
    const hr = Math.floor(min / 60)
    if (hr < 24) return `${hr} 小时前`
    const day = Math.floor(hr / 24)
    if (day < 30) return `${day} 天前`
    return new Date(ms).toLocaleDateString()
  }

  function formatScore(value: number): string {
    return Math.round(value).toLocaleString('en-US')
  }

  function formatAccuracy(value: number): string {
    return (value * 100).toFixed(2) + '%'
  }

  function canWatch(entry: HistoryEntry): boolean {
    return entry.score.replayId !== null && entry.beatmap !== null && entry.archive !== null
      && REPLAY_WATCHABLE_MODES.has(entry.score.mode as RulesetId)
  }

  function watchReplay(entry: HistoryEntry): void {
    if (!canWatch(entry) || !entry.beatmap || !entry.archive || !entry.score.replayId) return
    onWatchReplay?.(entry.score.replayId, entry.beatmap, entry.archive, entry.score.beatmapSetId, entry.score.difficultyFilename)
  }

  let exportingId = $state<string | null>(null)
  let exportError = $state<string | null>(null)

  async function exportReplay(entry: HistoryEntry) {
    if (!entry.score.replayId) return
    exportingId = entry.score.id
    exportError = null
    try {
      const replayBytes = await replays.get(entry.score.replayId)
      if (!replayBytes) {
        exportError = '回放数据不存在'
        return
      }
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const sanitized = entry.title.replace(/[\\/:*?"<>|]/g, '_')
      const filename = `${sanitized} [${entry.version || 'replay'}] ${timestamp}.osr`

      const blob = new Blob([replayBytes], { type: 'application/octet-stream' })
      const url = URL.createObjectURL(blob)
      try {
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        a.click()
      } finally {
        URL.revokeObjectURL(url)
      }
    } catch (err) {
      exportError = `导出失败：${err instanceof Error ? err.message : String(err)}`
    } finally {
      exportingId = null
    }
  }
</script>

<svelte:window onkeydown={onHistoryKeydown} />

<div
  class="history"
  class:idle={!beatSync.active}
  style="--pulse:{beatSync.active ? beatSync.pulse : 0}; --kiai:{beatSync.kiai ? 1 : 0}"
>
  <!-- 背景层：模糊封面 + 渐变压暗 + 斜切条纹，避免"纯黑贴图"的空洞感。 -->
  <div class="backdrop" aria-hidden="true">
    {#if backdrop}
      <div class="backdrop-art" style="background-image:url({backdrop})"></div>
    {/if}
    <div class="backdrop-scrim"></div>
    <div class="backdrop-wedge"></div>
    <div class="backdrop-stripes"></div>
  </div>

  <header class="topbar">
    {#if onBack}
      <button class="back" bind:this={backBtnEl} onclick={() => onBack?.()}>‹ 主菜单</button>
    {/if}
    <div class="titles">
      <h1>成绩记录</h1>
      <p class="subtitle">本地存档 · 每一次判定都留在这台设备上</p>
    </div>
    <div class="beat-meter" aria-hidden="true">
      <span class="beat-dot"></span>
      <span class="beat-label">{beatSync.active ? `${Math.round(beatSync.bpm)} BPM` : '待机'}</span>
    </div>
  </header>

  <div class="body" class:solo={isEmpty}>
    {#if isEmpty}
      <!-- 空态：撑满整个 body 的两栏版面，不是一张浮在视口中间的卡片。
           左栏是引导重心（徽记 / 标题 / 步骤 / 主行动），右栏是明确标注"示例"的版式预览。
           上一版把这些塞进一张居中卡片，四周留下约 70% 纯黑死区，而底部那两行灰色剪影
           读起来就是卡住的 loading —— 那是真实的误导，这次整块换成有文字的示例行。 -->
      <div class="empty">
        <div class="empty-hero">
          <div class="emblem shear rise-in" style="--i:0" aria-hidden="true">
            <svg viewBox="0 0 96 96" class="unshear">
              <path d="M14 70 L30 70 L30 52 L14 52 Z" fill="currentColor" opacity="0.28" />
              <path d="M38 70 L54 70 L54 38 L38 38 Z" fill="currentColor" opacity="0.52" />
              <path d="M62 70 L78 70 L78 22 L62 22 Z" fill="currentColor" opacity="0.85" />
              <path d="M10 80 L86 80" stroke="currentColor" stroke-width="3" opacity="0.5" />
              <circle cx="48" cy="48" r="42" fill="none" stroke="currentColor" stroke-width="2" opacity="0.16" />
            </svg>
          </div>
          <h2 class="rise-in" style="--i:1">还没有成绩记录</h2>
          <p class="muted rise-in" style="--i:2">打完一局后，在结算画面点击 “Save score”，成绩与回放就会存进这里。</p>

          <ol class="steps rise-in" style="--i:3">
            <li><em>1</em><span>导入谱面</span></li>
            <li><em>2</em><span>完成游玩</span></li>
            <li><em>3</em><span>保存成绩</span></li>
          </ol>

          {#if onBack}
            <!-- 这一屏唯一的主行动：切角斜切 + 实心蓝渐变。其余按钮一律降级为描边小圆角。 -->
            <button class="primary-cta shear rise-in" style="--i:4" onclick={() => onBack?.()}>
              <span class="unshear">开始第一局<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6 H10 M6.5 2 L10.5 6 L6.5 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
            </button>
          {/if}

          <!-- CTA 下方原本直接空到面板底。这两条是这一屏真实存在、而且用户到了这里才会关心的
               约束（回放能不能回看 / 数据存在哪），不是凑数的填充文案：
               可观看回放的模式来自 REPLAY_WATCHABLE_MODES，存储位置来自 storage/db.ts。 -->
          <ul class="empty-notes rise-in" style="--i:5">
            <li><span class="note-mark" aria-hidden="true"></span>四个模式的成绩都会连回放一起存档，之后可以在这里重新观看。</li>
            <li><span class="note-mark" aria-hidden="true"></span>全部写进本机浏览器的 IndexedDB，不上传，也不会跟着账号走。</li>
          </ul>
        </div>

        <!-- 右栏：示例预览。每行都带"示例"标记、整块降透明度并禁用交互，
             和真实条目共用同一套列宽，所以它同时也是一张版式图例。 -->
        <div class="preview rise-in" style="--i:3" aria-hidden="true">
          <div class="preview-head">
            <span class="preview-tag">示例</span>
            <span class="preview-head-text">保存之后，成绩会像下面这样排列</span>
          </div>
          <div class="preview-cols">
            <span>评级</span><span>谱面</span><span class="r">分数</span><span class="r">精度</span><span class="r">连击</span>
          </div>
          <div class="preview-rows">
            {#each SAMPLE_ROWS as s, i (s.mode)}
              <div class="preview-row rank-{s.rank}" style="--i:{i}">
                <span class="p-rank shear"><span class="unshear">{RANK_LABEL[s.rank]}</span></span>
                <span class="p-cover">
                  <svg viewBox="0 0 32 32">
                    <path d={modeGlyph(s.mode)} fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </span>
                <span class="p-meta">
                  <span class="p-title">谱面标题</span>
                  <span class="p-sub"><span class="mode-badge">{MODE_LABEL[s.mode]}</span><span>艺术家 // 难度</span></span>
                </span>
                <span class="p-score num r">{formatScore(s.score)}</span>
                <span class="p-acc num r">{formatAccuracy(s.acc)}</span>
                <span class="p-combo num r">{s.combo}<em>x</em></span>
              </div>
            {/each}
          </div>

          <!-- 第二块示例：有成绩之后列表左侧会多出来的统计栏。放在这里有两个理由 ——
               它填掉了示例三行与面板底之间那段约 330px 的空档；而且这一屏在有数据时本来就是
               「统计栏 + 列表」两栏，只预览列表等于只说了一半。数字全部由上面三行现算。 -->
          <div class="preview-extra">
            <div class="preview-split">
              <span class="split-rule"></span>
              <span class="split-text">列表左侧还会同时生成一栏统计</span>
              <span class="split-rule"></span>
            </div>

            <div class="preview-stats">
              <div class="pstat"><span class="pk">总场次</span><strong class="pv num">{SAMPLE_STATS.count}</strong></div>
              <div class="pstat"><span class="pk">最高分</span><strong class="pv num">{formatScore(SAMPLE_STATS.best)}</strong></div>
              <div class="pstat"><span class="pk">平均精度</span><strong class="pv num accent">{formatAccuracy(SAMPLE_STATS.acc)}</strong></div>
              <div class="pstat"><span class="pk">最长连击</span><strong class="pv num">{SAMPLE_STATS.combo}<em>x</em></strong></div>
            </div>

            <!-- 评级分布做成一条横向堆叠条 + 图例，而不是复制真实屏幕那六行竖排：
                 六行在这里会比它预览的列表本身还高，喧宾夺主。 -->
            <div class="preview-dist">
              <span class="pk">评级分布</span>
              <div class="pdist-track">
                {#each SAMPLE_STATS.dist.filter((d) => d.n > 0) as d (d.rank)}
                  <span
                    class="pdist-seg rank-{d.rank}"
                    style="flex-grow:{d.n}"
                    title="{RANK_LABEL[d.rank]} · {d.n} 场"
                  ></span>
                {/each}
              </div>
              <div class="pdist-legend">
                {#each SAMPLE_STATS.dist as d (d.rank)}
                  <span class="pdist-key rank-{d.rank}" class:zero={d.n === 0}>
                    <span class="pdist-dot"></span>{RANK_LABEL[d.rank]}<em class="num">{d.n}</em>
                  </span>
                {/each}
              </div>
            </div>
          </div>

          <p class="preview-foot">以上为版式示例，不是真实成绩</p>
        </div>
      </div>
    {:else}
    <!-- 左：统计栏。大数字 + 评级分布，全部由真实列表算出，跟着筛选实时变化。 -->
    <aside class="rail">
      <div class="rail-block hero rise-in" style="--i:0">
        <span class="k">总场次</span>
        <strong class="v huge num">{Math.round(tCount.current)}</strong>
      </div>

      <div class="rail-grid">
        <div class="rail-block rise-in" style="--i:1">
          <span class="k">最高分</span>
          <strong class="v num">{formatScore(tBest.current)}</strong>
        </div>
        <div class="rail-block rise-in" style="--i:2">
          <span class="k">平均精度</span>
          <strong class="v num accent">{formatAccuracy(tAcc.current)}</strong>
        </div>
        <div class="rail-block rise-in" style="--i:3">
          <span class="k">最长连击</span>
          <strong class="v num">{Math.round(tCombo.current)}<em>x</em></strong>
        </div>
      </div>

      <div class="rail-block dist rise-in" style="--i:4">
        <span class="k">评级分布</span>
        <div class="dist-rows">
          {#each RANK_ORDER as rank (rank)}
            {@const n = stats.dist.get(rank) ?? 0}
            <div class="dist-row" class:zero={n === 0}>
              <span class="dist-letter rank-{rank}">{RANK_LABEL[rank]}</span>
              <span class="dist-track">
                <span
                  class="dist-fill rank-{rank}"
                  style="width:{stats.count ? (n / stats.count) * 100 : 0}%"
                ></span>
              </span>
              <span class="dist-n num">{n}</span>
            </div>
          {/each}
        </div>
      </div>

      <div class="rail-block trend rise-in" style="--i:5">
        <span class="k">近期精度走势</span>
        {#if trend.length >= 3}
          <div class="trend-bars">
            {#each trend as e, i (e.score.id)}
              <span
                class="trend-bar rank-{e.rank}"
                style="height:{trendHeight(e.score.accuracy)}%; --i:{i}"
                title="{formatAccuracy(e.score.accuracy)} · {formatDate(e.score.playedAt)}"
              ></span>
            {/each}
          </div>
          <!-- 柱高是窗口内的相对刻度，必须把真实区间标出来，否则"最高的那根"会被读成 100%。 -->
          <div class="trend-scale">
            <span>{formatAccuracy(trendRange.lo)}</span>
            <span class="trend-arrow" aria-hidden="true"></span>
            <span>{formatAccuracy(trendRange.hi)}</span>
          </div>
        {:else}
          <!-- 一两根柱子的"走势"没有意义（单根会糊成一整块色板），直接说明还要几场。 -->
          <p class="trend-hint tiny muted">再打 {3 - trend.length} 场就能看到精度走势</p>
        {/if}
      </div>
    </aside>

    <!-- 右：真正的成绩列表 -->
    <section class="main">
      <div class="controls rise-in" style="--i:1">
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="chips" role="group" aria-label="模式筛选" onkeydown={onGroupKeydown}>
          <button
            class="chip shear"
            class:on={modeFilter === 'all'}
            onclick={() => (modeFilter = 'all')}
          ><span class="unshear">全部 <em class="num">{entries.length}</em></span></button>
          {#each MODES as m (m)}
            {@const n = modeCounts.get(m) ?? 0}
            {#if n > 0}
              <button
                class="chip shear"
                class:on={modeFilter === m}
                onclick={() => (modeFilter = m)}
              ><span class="unshear">{MODE_LABEL[m]} <em class="num">{n}</em></span></button>
            {/if}
          {/each}
        </div>
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="sorts" role="group" aria-label="排序" onkeydown={onGroupKeydown}>
          <span class="sort-label">排序</span>
          {#each SORTS as s (s.key)}
            <button
              class="sort shear"
              class:on={sortKey === s.key}
              onclick={() => (sortKey = s.key)}
            ><span class="unshear">{s.label}</span></button>
          {/each}
        </div>
      </div>

      <div class="col-head" aria-hidden="true">
        <span>评级</span><span></span><span>谱面</span><span class="r">分数</span>
        <span class="r">精度</span><span class="r">连击</span><span class="r">时间</span><span></span>
      </div>

      {#if exportError}
        <p class="err">{exportError}</p>
      {/if}

      <div class="list">
        {#if loading}
          {#each [0, 1, 2, 3, 4] as i (i)}
            <div class="skeleton rise-in" style="--i:{i}"></div>
          {/each}
        {:else if visible.length === 0}
          <div class="empty small">
            <h2>该模式下还没有成绩</h2>
            <p class="muted">换一个筛选条件试试。</p>
          </div>
        {:else}
          {#each visible as entry, i (entry.score.id)}
            <div
              class="entry-card rise-in rank-{entry.rank}"
              class:top={i === 0 && sortKey !== 'recent'}
              style="--i:{Math.min(i, 12)}"
              onmouseenter={() => (hovered = entry.score.id)}
              onmouseleave={() => (hovered = null)}
              role="listitem"
            >
              <span class="edge" aria-hidden="true"></span>

              <span class="rank-badge shear rank-{entry.rank}">
                <span class="unshear">{RANK_LABEL[entry.rank]}</span>
              </span>

              <span
                class="cover"
                class:art={entry.thumbnail}
                style={entry.thumbnail ? `background-image:url(${entry.thumbnail})` : ''}
                aria-hidden="true"
              >
                {#if !entry.thumbnail}
                  <svg viewBox="0 0 32 32" class="glyph">
                    <path d={modeGlyph(entry.score.mode)} fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                {/if}
              </span>

              <span class="meta">
                <span class="title">{entry.title}</span>
                <span class="sub">
                  <span class="mode-badge">{MODE_LABEL[entry.score.mode as RulesetId] ?? entry.score.mode}</span>
                  <span class="artist">{entry.artist}</span>
                  {#if entry.version}<span class="ver">{entry.version}</span>{/if}
                </span>
              </span>

              <span class="score num">{formatScore(entry.score.score)}</span>
              <span class="acc num" class:perfect={entry.score.accuracy >= 1}>{formatAccuracy(entry.score.accuracy)}</span>
              <span class="combo num">{entry.score.maxCombo}<em>x</em></span>
              <span class="when" title={formatDate(entry.score.playedAt)}>{formatRelative(entry.score.playedAt)}</span>

              <span class="act">
                {#if canWatch(entry)}
                  <button class="watch" onclick={() => watchReplay(entry)}>
                    <svg viewBox="0 0 10 12" aria-hidden="true"><path d="M0 0 L10 6 L0 12 Z" fill="currentColor" /></svg>
                    观看回放
                  </button>
                {:else if entry.score.replayId}
                  <!-- canWatch() also requires `beatmap`/`archive` to have loaded — with all four
                       modes in REPLAY_WATCHABLE_MODES now, a replayId present but this branch still
                       showing means the beatmap itself is gone (removed from the library since this
                       score was saved), not a mode limitation. -->
                  <span class="no-watch" title="谱面已从谱面库移除，无法回放">谱面已丢失</span>
                {/if}
                {#if canWatch(entry)}
                  <button
                    class="icon-btn"
                    aria-label="导出 .osr 回放文件"
                    title="导出 .osr 回放文件"
                    disabled={exportingId === entry.score.id}
                    onclick={() => exportReplay(entry)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M8 2 L8 10 M5 7 L8 10 L11 7 M3 14 L13 14" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </button>
                {/if}
              </span>
            </div>
          {/each}

          <!-- 列表短的时候用一块"续打"收尾卡把剩余高度吃掉。上一版在这里画 3-5 个虚线空槽，
               占掉列表近一半高度、什么也不说，看着仍然像没加载完 —— 换成一块真正有话说的
               终止卡：它既是列表的收尾，也是这一屏在有数据时的主行动。 -->
          {#if visible.length < 7}
            <div class="tail-cta">
              <span class="tail-rule" aria-hidden="true"></span>
              <div class="tail-copy">
                <strong>列表还很短</strong>
                <span class="muted">再打几局，新成绩会从这里往下排。</span>
              </div>
              {#if onBack}
                <button class="primary-cta shear" onclick={() => onBack?.()}>
                  <span class="unshear">再来一局<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6 H10 M6.5 2 L10.5 6 L6.5 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
                </button>
              {/if}
            </div>
          {/if}
        {/if}
      </div>

      {#if !loading && visible.length > 0}
        <div class="list-foot">
          <span class="foot-rule" aria-hidden="true"></span>
          <span>共 <em class="num">{visible.length}</em> 条记录{modeFilter !== 'all' ? `（已筛选 ${MODE_LABEL[modeFilter]}）` : ''}</span>
          <span class="foot-sep">·</span>
          <span>成绩与回放保存在本机浏览器存储中，不会上传</span>
        </div>
      {/if}
    </section>
    {/if}
  </div>
</div>

<style>
  .history {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: var(--s5) var(--s6) var(--s5);
    gap: var(--s5);
    overflow: hidden;
  }

  /* --- 背景层 ------------------------------------------------------------------------------ */
  .backdrop { position: absolute; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }

  .backdrop-art {
    position: absolute;
    inset: -8%;
    background-size: cover;
    background-position: center;
    filter: blur(46px) saturate(1.25) brightness(0.62);
    opacity: calc(0.3 + var(--pulse, 0) * 0.06 + var(--kiai, 0) * 0.08);
    transform: scale(calc(1.06 + var(--pulse, 0) * 0.012));
    transition: opacity var(--t-slow) var(--ease-out);
  }

  /* 纵深不能只靠封面：打包的示例谱面根本没有背景图，所以基础渐变自己就得撑住画面。 */
  .backdrop-scrim {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(105deg, var(--bg-deep) 8%, color-mix(in srgb, var(--bg-deep) 80%, transparent) 46%, color-mix(in srgb, var(--bg-deep) 58%, transparent) 100%),
      radial-gradient(880px 560px at 6% -6%, rgba(61, 157, 255, calc(0.2 + var(--pulse, 0) * 0.08)), transparent 62%),
      radial-gradient(760px 520px at 96% 104%, rgba(34, 211, 238, calc(0.12 + var(--pulse, 0) * 0.04)), transparent 60%),
      radial-gradient(620px 420px at 78% -12%, rgba(157, 123, 255, 0.07), transparent 62%);
  }

  /* 大号斜切楔形：本项目的签名几何在背景上放大一次，让右侧不再是一片死黑。 */
  .backdrop-wedge {
    position: absolute;
    top: -14%; bottom: -14%;
    left: 46%;
    width: 46%;
    transform: skewX(var(--shear));
    background: linear-gradient(100deg,
      rgba(61, 157, 255, calc(0.055 + var(--pulse, 0) * 0.02)),
      rgba(61, 157, 255, 0.012) 58%,
      transparent);
    border-left: 1px solid rgba(61, 157, 255, calc(0.1 + var(--pulse, 0) * 0.14));
  }

  /* 斜切条纹：签名几何语言在背景上的一次低调复用。 */
  .backdrop-stripes {
    position: absolute;
    inset: -20% -30%;
    background: repeating-linear-gradient(
      96deg,
      rgba(255, 255, 255, 0.022) 0 2px,
      transparent 2px 130px
    );
    mask-image: linear-gradient(100deg, #000 0%, transparent 62%);
  }

  /* --- 顶栏 -------------------------------------------------------------------------------- */
  .topbar {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--s5);
    flex: none;
  }

  /* 全站按钮词汇（本轮统一）：只有"主行动"用切角斜切 + 实心蓝渐变，其余一律描边小圆角、不斜切。
   * 返回是导航按钮，属于次级 —— 所以这里去掉了 .shear 的斜切，只保留水平位移的方向暗示。 */
  .back {
    background: color-mix(in srgb, var(--surface-2) 78%, transparent);
    color: var(--text-soft);
    border: 1px solid var(--line-strong);
    border-radius: var(--r2);
    padding: 9px 20px;
    font-weight: 600;
    font-size: 0.86rem;
    transition: background var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out),
                border-color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out);
  }
  .back:hover {
    background: var(--surface-3);
    color: var(--text);
    border-color: var(--line-accent);
    transform: translateX(-3px);
  }
  .back:active { transform: translateX(-1px) scale(0.98); }

  .titles { display: flex; flex-direction: column; gap: 2px; min-width: 0; }

  .topbar h1 {
    margin: 0;
    font-size: 2.1rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    line-height: 1.05;
    text-shadow: 0 0 calc(14px + var(--pulse, 0) * 26px)
      rgba(61, 157, 255, calc(0.18 + var(--pulse, 0) * 0.42 + var(--kiai, 0) * 0.12));
  }

  .subtitle { margin: 0; font-size: 0.78rem; color: var(--dim); letter-spacing: 0.04em; }

  .beat-meter {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding: 6px 14px;
    border: 1px solid var(--line);
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--surface-1) 70%, transparent);
    color: var(--dim);
    font-size: 0.72rem;
    letter-spacing: 0.08em;
    flex: none;
  }

  .beat-dot {
    width: 8px; height: 8px;
    border-radius: 50%;
    background: var(--accent);
    transform: scale(calc(0.85 + var(--pulse, 0) * 0.55));
    box-shadow: 0 0 calc(4px + var(--pulse, 0) * 14px) var(--accent);
  }

  /* --- 主体两栏 ---------------------------------------------------------------------------- */
  .body {
    position: relative;
    z-index: 1;
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 264px minmax(0, 1fr);
    gap: var(--s5);
  }
  .body.solo { grid-template-columns: minmax(0, 1fr); }

  /* --- 左侧统计栏 -------------------------------------------------------------------------- */
  .rail {
    display: flex;
    flex-direction: column;
    gap: var(--s3);
    min-height: 0;
  }

  .rail-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s3); }
  .rail-grid .rail-block:first-child { grid-column: 1 / -1; }

  .rail-block {
    position: relative;
    background: color-mix(in srgb, var(--surface-1) 82%, transparent);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    padding: var(--s3) var(--s4);
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow: hidden;
  }

  .rail-block .k {
    font-size: 0.68rem;
    color: var(--dim);
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  .rail-block .v { font-size: 1.32rem; font-weight: 700; letter-spacing: -0.01em; }
  .rail-block .v em { font-style: normal; font-size: 0.68em; color: var(--dim); margin-left: 1px; }
  .rail-block .v.accent { color: var(--accent-bright); }

  /* 总场次是这一栏的视觉重心 —— 字阶必须拉开，游戏 UI 敢用大字号。 */
  .hero { padding: var(--s4) var(--s4) var(--s3); }
  .hero .huge {
    font-size: 4.4rem;
    font-weight: 800;
    line-height: 0.92;
    letter-spacing: -0.03em;
    background: linear-gradient(160deg, var(--accent-bright), var(--accent) 55%, var(--accent-deep));
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    filter: drop-shadow(0 0 calc(6px + var(--pulse, 0) * 20px)
      rgba(61, 157, 255, calc(0.16 + var(--pulse, 0) * 0.34)));
  }
  /* 斜切条纹装饰：只在 hero 上出现一次，作为节奏点缀而不是满屏斜。 */
  .hero::after {
    content: '';
    position: absolute;
    right: -10px; top: -10%;
    width: 84px; height: 120%;
    background: repeating-linear-gradient(
      90deg,
      rgba(61, 157, 255, calc(0.16 + var(--pulse, 0) * 0.2)) 0 3px,
      transparent 3px 15px
    );
    transform: skewX(var(--shear));
    mask-image: linear-gradient(200deg, #000, transparent 78%);
    pointer-events: none;
  }

  .dist { gap: var(--s2); }
  .dist-rows { display: flex; flex-direction: column; gap: 5px; margin-top: 2px; }
  .dist-row { display: grid; grid-template-columns: 26px minmax(0, 1fr) 22px; align-items: center; gap: var(--s2); }
  .dist-row.zero { opacity: 0.4; }

  .dist-letter { font-size: 0.76rem; font-weight: 800; letter-spacing: 0.02em; color: var(--rk); }
  .dist-track {
    height: 6px;
    background: color-mix(in srgb, var(--surface-3) 70%, transparent);
    border-radius: var(--r1);
    overflow: hidden;
  }
  .dist-fill {
    display: block;
    height: 100%;
    border-radius: var(--r1);
    background: var(--rk);
    box-shadow: 0 0 10px color-mix(in srgb, var(--rk) 40%, transparent);
    transition: width var(--t-slow) var(--ease-out);
  }
  .dist-n { font-size: 0.74rem; color: var(--dim); text-align: right; }

  .trend { flex: 1; min-height: 96px; }
  .trend-hint {
    margin: auto 0;
    padding-bottom: var(--s3);
    text-align: center;
    line-height: 1.6;
  }
  .trend-bars {
    flex: 1;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: 4px;
    margin-top: var(--s2);
    min-height: 52px;
  }
  .trend-bar {
    flex: 1;
    min-width: 4px;
    max-width: 30px;
    background: linear-gradient(180deg, var(--rk), color-mix(in srgb, var(--rk) 35%, transparent));
    border-radius: 1px 1px 0 0;
    transform: skewX(var(--shear));
    opacity: 0.8;
    animation: rise-bar var(--t-slow) var(--ease-out) backwards;
    animation-delay: calc(var(--i, 0) * 40ms + 220ms);
    transition: opacity var(--t-fast) var(--ease-out), filter var(--t-fast) var(--ease-out);
  }
  .trend-bar:hover { opacity: 1; filter: brightness(1.4); }
  @keyframes rise-bar { from { transform: skewX(var(--shear)) scaleY(0); } }

  /* 区间标尺。这两个 span 此前完全没有样式（只有数据状态才渲染得到，空态截图看不见它），
   * 渲染出来是正文字号的 "92.04% 99.31%" 两串数字直接粘在一起、挤在面板左下角 —— 读者根本
   * 看不出那是"最低→最高"的刻度。现在两端对齐、中间用一条带箭头的轴连起来，方向一目了然。 */
  .trend-scale {
    display: flex;
    align-items: center;
    gap: var(--s2);
    margin-top: 7px;
    font-size: 0.66rem;
    color: var(--faint);
    letter-spacing: 0.02em;
    font-variant-numeric: tabular-nums;
  }
  .trend-arrow {
    position: relative;
    flex: 1;
    height: 1px;
    background: linear-gradient(90deg,
      color-mix(in srgb, var(--accent) 12%, transparent),
      color-mix(in srgb, var(--accent) 55%, transparent));
  }
  .trend-arrow::after {
    content: '';
    position: absolute;
    right: 0;
    top: 50%;
    width: 4px;
    height: 4px;
    border-top: 1px solid color-mix(in srgb, var(--accent) 62%, transparent);
    border-right: 1px solid color-mix(in srgb, var(--accent) 62%, transparent);
    transform: translateY(-50%) rotate(45deg);
  }

  /* --- 评级配色（本项目自定，取自 app.css 的语义色板，不是官方色值） -------------------------
   * 只设自定义属性、不设 `color`：评级色必须严格限制在评级徽章/左缘光条/分布条上，
   * 一旦直接写 color 就会顺着继承污染标题与分数，整屏变成六色大杂烩（第 2 轮截图的教训）。 */
  .rank-X { --rk: #ffd479; }
  .rank-S { --rk: var(--amber); }
  .rank-A { --rk: var(--mint); }
  .rank-B { --rk: var(--cyan); }
  .rank-C { --rk: var(--violet); }
  .rank-D { --rk: var(--rose); }

  /* --- 右侧主区 ---------------------------------------------------------------------------- */
  .main { display: flex; flex-direction: column; min-height: 0; gap: var(--s3); }

  .controls {
    display: flex;
    align-items: center;
    gap: var(--s4);
    flex-wrap: wrap;
    flex: none;
  }

  .chips { display: flex; gap: var(--s2); flex-wrap: wrap; }

  /* 筛选/排序是工具按钮 → 小圆角 + 描边，不斜切。选中态用低饱和蓝填充而不是实心渐变：
   * 之前选中的 chip 和"观看回放"用的是同一套实心渐变，整屏没有任何一个按钮读得出"主行动"。 */
  .chip, .sort {
    background: color-mix(in srgb, var(--surface-2) 70%, transparent);
    color: var(--text-soft);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    padding: 7px 16px;
    font-size: 0.8rem;
    font-weight: 600;
    transition: background var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out),
                border-color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out);
  }
  .chip em, .sort em { font-style: normal; color: var(--dim); margin-left: 5px; font-size: 0.92em; }
  .chip:hover, .sort:hover {
    background: var(--surface-3);
    color: var(--text);
    border-color: var(--line-accent);
    transform: translateY(-1px);
  }
  .chip.on, .sort.on {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--accent-bright);
    border-color: color-mix(in srgb, var(--accent) 58%, transparent);
  }
  .chip.on em { color: color-mix(in srgb, var(--accent-bright) 72%, transparent); }
  .chip:active, .sort:active { transform: scale(0.97); }

  .sorts { margin-left: auto; display: flex; align-items: center; gap: var(--s2); }
  .sort-label { font-size: 0.7rem; color: var(--dim); letter-spacing: 0.14em; text-transform: uppercase; }

  /* 列宽在表头和每一行之间共享，行与行才会真正对齐（旧版每行各自 flex，列是歪的）。 */
  .col-head, .entry-card {
    display: grid;
    grid-template-columns: 62px 74px minmax(0, 1fr) 150px 92px 84px 96px 128px;
    align-items: center;
    gap: var(--s3);
  }

  .col-head {
    flex: none;
    padding: 0 var(--s4) 0 calc(var(--s4) + 4px);
    font-size: 0.66rem;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .col-head .r { text-align: right; }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-right: 6px;
  }

  .entry-card {
    position: relative;
    background: color-mix(in srgb, var(--surface-1) 88%, transparent);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    padding: 9px var(--s4) 9px calc(var(--s4) + 4px);
    /* 自适应撑高：条目少时（新用户只有一两条成绩）行会长高把这一栏填满，条目多时回到紧凑高度
     * 并开始滚动。固定行高会在只有 3 条记录时留下半屏空洞 —— 那正是这次要消灭的病症。 */
    flex: 1 1 auto;
    min-height: 62px;
    max-height: 120px;
    overflow: hidden;
    transition: background var(--t-base) var(--ease-out), border-color var(--t-base) var(--ease-out),
                transform var(--t-base) var(--ease-out), box-shadow var(--t-base) var(--ease-out);
  }

  /* 左缘的斜切光条：行的方向感来源，颜色跟着评级走。 */
  .entry-card .edge {
    position: absolute;
    left: -4px; top: 0; bottom: 0;
    width: 10px;
    background: var(--rk);
    box-shadow: 0 0 calc(8px + var(--pulse, 0) * 12px) color-mix(in srgb, var(--rk) 45%, transparent);
    transform: skewX(var(--shear));
    opacity: 0.55;
    transition: opacity var(--t-base) var(--ease-out), width var(--t-base) var(--ease-out);
  }

  .entry-card:hover {
    background: color-mix(in srgb, var(--surface-3) 92%, transparent);
    border-color: var(--line-accent);
    transform: translateX(5px);
    box-shadow: var(--shadow-2), var(--glow-soft);
  }
  .entry-card:hover .edge { opacity: 1; width: 14px; }
  .entry-card:hover .cover { filter: saturate(1.2) brightness(1.06); }

  /* 排序后的第 1 名：给它一个持续的强调，跟着节拍呼吸。 */
  .entry-card.top {
    border-color: var(--line-accent);
    box-shadow: 0 0 0 1px rgba(61, 157, 255, calc(0.14 + var(--pulse, 0) * 0.3)),
                0 0 calc(10px + var(--pulse, 0) * 28px) rgba(61, 157, 255, calc(0.1 + var(--pulse, 0) * 0.22));
  }

  .rank-badge {
    display: flex;
    align-items: center;
    justify-content: center;
    /* 跟着行高一起长：行被撑高时徽章/封面同步放大，行才像"卡片"而不是"被拉开的表格行"。 */
    height: clamp(42px, 62%, 68px);
    border-radius: var(--r1);
    font-size: 1.34rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: var(--rk);
    background: linear-gradient(150deg,
      color-mix(in srgb, var(--rk) 26%, transparent),
      color-mix(in srgb, var(--rk) 8%, transparent));
    border: 1px solid color-mix(in srgb, var(--rk) 42%, transparent);
    text-shadow: 0 0 14px color-mix(in srgb, var(--rk) 55%, transparent);
    transition: background var(--t-base) var(--ease-out), transform var(--t-base) var(--ease-out),
                box-shadow var(--t-base) var(--ease-out);
  }
  .entry-card:hover .rank-badge {
    background: linear-gradient(150deg,
      color-mix(in srgb, var(--rk) 42%, transparent),
      color-mix(in srgb, var(--rk) 14%, transparent));
    box-shadow: 0 0 18px color-mix(in srgb, var(--rk) 32%, transparent);
    transform: skewX(var(--shear)) scale(1.06);
  }

  .cover {
    height: clamp(42px, 62%, 68px);
    display: grid;
    place-items: center;
    border-radius: var(--r1);
    background: linear-gradient(150deg,
      color-mix(in srgb, var(--accent) 20%, var(--surface-2)),
      color-mix(in srgb, var(--surface-1) 92%, transparent));
    background-size: cover;
    background-position: center;
    border: 1px solid var(--line);
    color: var(--accent-bright);
    overflow: hidden;
    transition: filter var(--t-base) var(--ease-out), border-color var(--t-base) var(--ease-out);
  }
  .cover.art { background-color: var(--surface-3); }
  .cover .glyph { width: 22px; height: 22px; opacity: 0.85; }
  .entry-card:hover .cover { border-color: var(--line-accent); }

  .meta { min-width: 0; display: flex; flex-direction: column; gap: 3px; }

  .title {
    font-weight: 700;
    font-size: 1rem;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sub {
    display: flex;
    align-items: center;
    gap: var(--s2);
    min-width: 0;
    font-size: 0.76rem;
    color: var(--dim);
  }
  .artist, .ver { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ver { color: var(--text-soft); }
  .ver::before { content: '// '; color: var(--faint); }

  .mode-badge {
    flex: none;
    font-size: 0.66rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    padding: 2px 8px;
    border-radius: var(--r1);
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    color: var(--accent-bright);
    border: 1px solid color-mix(in srgb, var(--accent) 34%, transparent);
    transform: skewX(var(--shear));
  }

  .score {
    text-align: right;
    font-size: 1.34rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1;
  }

  .acc { text-align: right; font-size: 0.96rem; font-weight: 600; color: var(--text-soft); }
  .acc.perfect { color: #ffd479; text-shadow: 0 0 12px rgba(255, 212, 121, 0.4); }

  .combo { text-align: right; font-size: 0.9rem; color: var(--dim); }
  .combo em { font-style: normal; font-size: 0.8em; color: var(--faint); }

  .when { text-align: right; font-size: 0.75rem; color: var(--dim); white-space: nowrap; }

  .act { display: flex; justify-content: flex-end; }

  /* 每行都可能有一个"观看回放"，它是重复出现的行内工具按钮，不是这一屏的主行动 ——
   * 按统一规则降级成描边低饱和填充、小圆角、不斜切。实心渐变留给列表末尾那唯一一个 CTA。 */
  button.watch {
    display: inline-flex;
    align-items: center;
    background: color-mix(in srgb, var(--accent) 15%, transparent);
    color: var(--accent-bright);
    border: 1px solid color-mix(in srgb, var(--accent) 46%, transparent);
    border-radius: var(--r2);
    padding: 7px 14px;
    font-weight: 700;
    font-size: 0.78rem;
    letter-spacing: 0.02em;
    transition: background var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out),
                border-color var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out);
  }
  button.watch { gap: 7px; }
  button.watch svg { width: 8px; height: 10px; }
  button.watch:hover {
    background: color-mix(in srgb, var(--accent) 30%, transparent);
    border-color: var(--accent);
    color: var(--text);
    transform: translateY(-1px);
  }
  button.watch:active { transform: scale(0.97); }

  button.icon-btn {
    padding: 7px 9px;
    border-radius: var(--r2);
    border: 1px solid var(--line);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    color: var(--text-soft);
    transition: all var(--t-fast) var(--ease-out);
  }
  button.icon-btn svg {
    width: 16px;
    height: 16px;
    display: block;
  }
  button.icon-btn:hover {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    border-color: var(--accent);
    color: var(--accent);
    transform: translateY(-1px);
  }
  button.icon-btn:active {
    transform: scale(0.97);
  }
  button.icon-btn:disabled {
    opacity: 0.4;
    transform: none;
  }

  .no-watch { font-size: 0.72rem; color: var(--faint); }

  /* --- 列表收尾卡 -------------------------------------------------------------------------- */
  /* 记录还少的时候，剩余高度交给它而不是一排虚线空槽：它是列表的终止符，也是有数据时的主行动。 */
  .tail-cta {
    position: relative;
    flex: 1 1 auto;
    min-height: 104px;
    display: flex;
    align-items: center;
    gap: var(--s4);
    padding: var(--s4) var(--s5) var(--s4) calc(var(--s5) + 4px);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    background: linear-gradient(102deg,
      color-mix(in srgb, var(--surface-1) 62%, transparent),
      color-mix(in srgb, var(--surface-1) 16%, transparent) 72%,
      transparent);
    overflow: hidden;
  }
  .tail-rule {
    position: absolute;
    left: -4px; top: 22%; bottom: 22%;
    width: 10px;
    background: var(--accent);
    transform: skewX(var(--shear));
    opacity: calc(0.35 + var(--pulse, 0) * 0.4);
  }
  .tail-copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .tail-copy strong { font-size: 0.98rem; font-weight: 700; letter-spacing: 0.02em; }
  .tail-copy span { font-size: 0.79rem; line-height: 1.5; }
  .tail-cta .primary-cta { margin-left: auto; flex: none; }

  .list-foot {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding-top: var(--s1);
    font-size: 0.72rem;
    color: var(--faint);
    letter-spacing: 0.03em;
  }
  .list-foot em { font-style: normal; color: var(--text-soft); font-weight: 700; }
  .foot-rule {
    width: 26px; height: 2px;
    background: var(--accent);
    transform: skewX(var(--shear));
    opacity: calc(0.45 + var(--pulse, 0) * 0.5);
  }
  .foot-sep { opacity: 0.5; }

  /* --- 加载骨架 ---------------------------------------------------------------------------- */
  .skeleton {
    flex: none;
    height: 62px;
    border-radius: var(--r2);
    border: 1px solid var(--line);
    background: linear-gradient(100deg,
      color-mix(in srgb, var(--surface-1) 80%, transparent) 20%,
      var(--surface-2) 42%,
      color-mix(in srgb, var(--surface-1) 80%, transparent) 64%);
    background-size: 260% 100%;
    animation: rise-in var(--t-slow) var(--ease-out) backwards,
               shimmer 1.5s linear infinite;
    animation-delay: calc(var(--i, 0) * 45ms), 0s;
  }
  @keyframes shimmer { from { background-position: 140% 0; } to { background-position: -60% 0; } }

  /* --- 空态 -------------------------------------------------------------------------------- */
  /* 撑满整个 body 的两栏版面。上一版是 min(1080px) 的居中卡片 + margin:auto，在 1600x900 下
   * 四周留下约 70% 纯黑，标题被顶栏钉在左上角、和卡片完全连不起来。现在左栏与顶栏共用同一条
   * 左缘轴线，"成绩记录" 正好落在引导文案正上方，整屏读成一条竖直脊柱。 */
  .empty {
    display: grid;
    grid-template-columns: minmax(320px, 0.82fr) minmax(0, 1.18fr);
    gap: var(--s6);
    align-items: stretch;
    min-height: 0;
  }

  .empty-hero {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: var(--s3);
    padding-right: var(--s4);
  }

  .emblem {
    width: 132px; height: 132px;
    display: grid;
    place-items: center;
    color: var(--accent);
    border: 1px solid var(--line-accent);
    border-radius: var(--r3);
    background: linear-gradient(150deg, rgba(61, 157, 255, 0.14), transparent 70%);
    box-shadow: 0 0 calc(20px + var(--pulse, 0) * 34px) rgba(61, 157, 255, calc(0.12 + var(--pulse, 0) * 0.24));
    margin-bottom: var(--s1);
    flex: none;
  }
  .emblem svg { width: 78px; height: 78px; }

  .empty h2 {
    margin: 0;
    font-size: 2.5rem;
    font-weight: 800;
    letter-spacing: 0.04em;
    line-height: 1.1;
  }
  .empty p { margin: 0; max-width: 34ch; line-height: 1.7; font-size: 0.88rem; }

  /* 三步引导竖排：横排时它只是三颗孤立的胶囊，竖排 + 连接线才读得出"这是一条流程"。
   * 注意：这里以前被文件末尾另一份同名 .steps / .steps li / .steps li em 规则半覆盖着 ——
   * 竖排、连接线来自这一份，卡片底色/内边距/序号颜色来自那一份，实际样式要靠脑内跑一遍级联
   * 才能拼出来。两份已合并成下面这一份（渲染结果不变），顺带清掉了 `.steps li em > *`：
   * <em> 里只有文本节点、没有元素子节点，那条反斜切规则从改结构那天起就没匹配过任何东西
   * （svelte-check 的 "Unused CSS selector" 警告即出自它）。 */
  .steps {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--s3);
    margin: var(--s3) 0 0;
    padding: 0;
    align-self: stretch;
    max-width: 300px;
  }
  .steps li {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--s3);
    padding: 9px 20px;
    font-size: 0.82rem;
    color: var(--text-soft);
    background: color-mix(in srgb, var(--surface-2) 76%, transparent);
    border: 1px solid var(--line);
    border-radius: var(--r1);
  }
  .steps li em {
    flex: none;
    width: 26px; height: 26px;
    display: grid;
    place-items: center;
    font-style: normal;
    font-size: 0.76rem;
    font-weight: 800;
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent) 46%, transparent);
    border-radius: var(--r1);
    transform: skewX(var(--shear));
    margin-right: 7px;
  }
  /* 步与步之间的连接线 —— 从上一枚序号底部连到下一枚顶部。 */
  .steps li:not(:last-child)::after {
    content: '';
    position: absolute;
    left: 13px; top: calc(50% + 15px);
    width: 1px; height: calc(100% - 30px);
    background: linear-gradient(180deg, color-mix(in srgb, var(--accent) 42%, transparent), color-mix(in srgb, var(--accent) 12%, transparent));
  }

  /* --- 主行动按钮：全屏唯一的切角斜切 + 实心蓝渐变 ------------------------------------------- */
  .primary-cta {
    display: inline-flex;
    align-items: center;
    background: linear-gradient(135deg, var(--accent-bright), var(--accent) 45%, var(--accent-deep));
    color: var(--accent-ink);
    border: none;
    border-radius: var(--r1);
    padding: 13px 30px;
    font-size: 0.94rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    box-shadow: var(--glow-soft),
      0 0 calc(8px + var(--pulse, 0) * 26px) rgba(61, 157, 255, calc(0.16 + var(--pulse, 0) * 0.3));
    transition: background var(--t-fast) var(--ease-out), transform var(--t-base) var(--ease-spring),
                box-shadow var(--t-base) var(--ease-out);
  }
  .primary-cta :global(.unshear) { display: inline-flex; align-items: center; gap: 10px; }
  .primary-cta svg { width: 13px; height: 13px; }
  .primary-cta:hover {
    background: linear-gradient(135deg, #7fc0ff, var(--accent-bright) 45%, var(--accent));
    transform: skewX(var(--shear)) translateY(-2px) scale(1.03);
    box-shadow: var(--glow);
  }
  .primary-cta:active { transform: skewX(var(--shear)) scale(0.97); }

  /* CTA 下方的约束说明：两行小字，靠一道斜切短标记与正文拉开层级。 */
  .empty-notes {
    list-style: none;
    margin: var(--s3) 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    max-width: 34ch;
  }
  .empty-notes li {
    display: flex;
    align-items: baseline;
    gap: var(--s2);
    font-size: 0.76rem;
    line-height: 1.6;
    color: var(--dim);
  }
  .note-mark {
    flex: none;
    width: 10px; height: 2px;
    background: var(--accent);
    opacity: 0.7;
    transform: skewX(var(--shear)) translateY(-3px);
  }

  /* --- 空态右栏：示例预览 ------------------------------------------------------------------- */
  /* 这块取代了旧版底部那两行灰色剪影。剪影没有文字、带模糊遮罩、还在卡片下缘淡出，
   * 读起来和"卡住的骨架屏"一模一样 —— 用户会以为页面没加载完。现在每一行都有真实文案、
   * 明确的"示例"标记和收尾说明，不可能再被误读成 loading。 */
  .preview {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    min-height: 0;
    padding: var(--s4) var(--s5) var(--s4);
    border: 1px solid var(--line);
    border-radius: var(--r3);
    background: linear-gradient(160deg,
      color-mix(in srgb, var(--surface-1) 70%, transparent),
      color-mix(in srgb, var(--surface-1) 22%, transparent) 78%,
      transparent);
    box-shadow: var(--shadow-2);
  }

  .preview-head { display: flex; align-items: center; gap: var(--s3); flex: none; }
  .preview-tag {
    font-size: 0.66rem;
    font-weight: 800;
    letter-spacing: 0.16em;
    padding: 4px 12px;
    color: var(--accent-bright);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent) 44%, transparent);
    border-radius: var(--r1);
    transform: skewX(var(--shear));
  }
  .preview-head-text { font-size: 0.8rem; color: var(--text-soft); letter-spacing: 0.03em; }

  /* 与真实列表同构的列宽，所以这块预览同时也是一张版式图例。 */
  .preview-cols, .preview-row {
    display: grid;
    grid-template-columns: 54px 58px minmax(0, 1fr) 116px 78px 70px;
    align-items: center;
    gap: var(--s3);
  }
  .preview-cols {
    flex: none;
    padding: var(--s2) var(--s3) 0;
    font-size: 0.64rem;
    letter-spacing: 0.16em;
    color: var(--faint);
  }
  .preview-cols > span:first-child { grid-column: 1 / 3; }
  .preview-cols .r { text-align: right; }

  .preview-rows { display: flex; flex-direction: column; gap: 6px; flex: 1 1 auto; min-height: 0; margin-top: 2px; }

  .preview-row {
    flex: 1 1 auto;
    min-height: 58px;
    max-height: 128px;
    padding: 0 var(--s3);
    border: 1px solid var(--line);
    border-radius: var(--r2);
    background: color-mix(in srgb, var(--surface-1) 46%, transparent);
    /* 整行统一压暗：示例必须明显次一级于真实条目，但不能低到看不清文字 —— 那又会退回骨架屏。 */
    opacity: 0.62;
    animation: rise-in var(--t-slow) var(--ease-out) backwards;
    animation-delay: calc(var(--i, 0) * 70ms + 260ms);
  }

  .p-rank {
    display: grid;
    place-items: center;
    height: 38px;
    border-radius: var(--r1);
    font-size: 1.02rem;
    font-weight: 800;
    color: var(--rk);
    background: color-mix(in srgb, var(--rk) 16%, transparent);
    border: 1px solid color-mix(in srgb, var(--rk) 34%, transparent);
  }
  .p-cover {
    height: 38px;
    display: grid;
    place-items: center;
    border-radius: var(--r1);
    border: 1px solid var(--line);
    background: color-mix(in srgb, var(--surface-2) 70%, transparent);
    color: var(--accent-bright);
  }
  .p-cover svg { width: 19px; height: 19px; opacity: 0.7; }

  .p-meta { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .p-title { font-size: 0.92rem; font-weight: 700; color: var(--text-soft); }
  .p-sub { display: flex; align-items: center; gap: var(--s2); font-size: 0.72rem; color: var(--faint); }

  .p-score { font-size: 1.06rem; font-weight: 700; letter-spacing: -0.02em; }
  .p-acc { font-size: 0.88rem; font-weight: 600; color: var(--text-soft); }
  .p-combo { font-size: 0.82rem; color: var(--dim); }
  .p-combo em { font-style: normal; font-size: 0.8em; color: var(--faint); }
  .preview-row .r { text-align: right; }

  /* 第二块示例（统计栏预览）。整块 flex:1 + space-evenly：面板高度富余多少，就在三个小节
   * 之间平均摊开，而不是全部堆在顶部把剩余高度甩给一段死白。 */
  .preview-extra {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-evenly;
    gap: var(--s3);
    padding-top: var(--s2);
    opacity: 0.62; /* 与 .preview-row 同一档次的压暗，示例始终读作次一级。 */
  }

  .preview-split { display: flex; align-items: center; gap: var(--s3); flex: none; }
  .preview-split .split-rule {
    flex: 1;
    height: 1px;
    background: linear-gradient(90deg, transparent, var(--line-strong), transparent);
  }
  .preview-split .split-text {
    flex: none;
    font-size: 0.7rem;
    letter-spacing: 0.1em;
    color: var(--faint);
  }

  .preview-stats {
    flex: none;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--s2);
  }
  .pstat {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: var(--s2) var(--s3);
    border: 1px solid var(--line);
    border-left: 2px solid color-mix(in srgb, var(--accent) 40%, transparent);
    border-radius: var(--r2);
    background: color-mix(in srgb, var(--surface-1) 46%, transparent);
  }
  .pk {
    font-size: 0.62rem;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .pv { font-size: 1.06rem; font-weight: 700; letter-spacing: -0.02em; color: var(--text-soft); }
  .pv.accent { color: var(--accent-bright); }
  .pv em { font-style: normal; font-size: 0.68em; color: var(--faint); margin-left: 1px; }

  .preview-dist { flex: none; display: flex; flex-direction: column; gap: 6px; }
  .pdist-track {
    display: flex;
    gap: 2px;
    height: 8px;
    border-radius: var(--r1);
    overflow: hidden;
  }
  .pdist-seg {
    flex-basis: 0;
    background: var(--rk);
    border-radius: var(--r1);
    opacity: 0.85;
  }
  .pdist-legend { display: flex; flex-wrap: wrap; gap: 4px var(--s3); }
  .pdist-key {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--text-soft);
  }
  .pdist-key.zero { opacity: 0.34; }
  .pdist-dot {
    width: 7px; height: 7px;
    border-radius: 1px;
    background: var(--rk);
    transform: skewX(var(--shear));
  }
  .pdist-key em { font-style: normal; font-weight: 600; color: var(--faint); }

  .preview-foot {
    flex: none;
    margin: var(--s1) 0 0;
    font-size: 0.7rem;
    color: var(--faint);
    letter-spacing: 0.06em;
    text-align: right;
  }

  /* 筛选后为空：小一号的居中提示，不需要整套横向构图。 */
  .empty.small {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--s2);
    width: auto;
    border: 1px solid var(--line);
    border-left: 1px solid var(--line);
    background: none;
    box-shadow: none;
    padding: var(--s7) var(--s5);
  }
  .empty.small h2 { font-size: 1.3rem; }

  .muted { color: var(--dim); }
  .tiny { font-size: 0.74rem; }

  /* --- 静息兜底：没有音乐在放时，界面也不能彻底死掉 ------------------------------------------- */
  @keyframes breathe {
    0%, 100% { opacity: 0.55; transform: scale(0.9); }
    50%      { opacity: 1;    transform: scale(1.12); }
  }
  .history.idle .beat-dot { animation: breathe 3.4s var(--ease-in-out) infinite; }

  @keyframes glow-breathe {
    0%, 100% { filter: drop-shadow(0 0 6px rgba(61, 157, 255, 0.14)); }
    50%      { filter: drop-shadow(0 0 20px rgba(61, 157, 255, 0.3)); }
  }
  .history.idle .hero .huge { animation: glow-breathe 4.6s var(--ease-in-out) infinite; }
  .history.idle .emblem { animation: glow-breathe 4.6s var(--ease-in-out) infinite; }

  @media (max-width: 1180px) {
    .body { grid-template-columns: minmax(0, 1fr); }
    .rail { flex-direction: row; flex-wrap: wrap; }
    .trend { display: none; }
    .col-head, .entry-card { grid-template-columns: 54px 0 minmax(0, 1fr) 120px 78px 0 84px 112px; }
    .cover, .combo { display: none; }
  }
</style>
