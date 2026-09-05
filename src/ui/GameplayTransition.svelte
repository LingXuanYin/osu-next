<script lang="ts">
  // 选歌确认 -> 真正进游玩之间的过渡演出。参考官方 osu!lazer 的 PlayerLoader（谱面信息编排 + 一个
  // 焦点 logo，进场后自动/可跳过地推进到 gameplay），但不照搬其贴图/字体/精确布局（SPEC.md §0.3
  // 版权边界）——这里换成本项目自己的视觉语言：斜切几何 + 电光蓝辉光 + 内嵌的 MusicVisualizer 复合
  // 动态图作主视觉背景，让"蓄势待发"这件事本身就是随音乐实时活的，而不是一段预渲染的固定动画。
  //
  // 自包含：不导航、不读谱面文件字节、不碰 storage/db.ts——一切素材（谱面对象、背景图 URL、星级、
  // 频谱节点、密度采样）都以 props 形式喂进来，见下方 Props 接口的逐项注释；调用方（App.svelte）
  // 负责在恰当时机挂载/卸载这个组件、负责在 onDone 触发后真正切到 GameplayScreen。
  //
  // 结束方式两种：(1) durationMs 这个"最小停留时长"到点自动 onDone；(2) 用户点击画面/"跳过"按钮/按
  // Enter·Space·Escape 立即 onDone——加载类过渡屏可跳过是对玩家时间的基本尊重，官方也允许提前
  // 点击跳过 loading。两条路径共用同一个 finish()，用 doneCalled 防止 onDone 被调用两次。
  //
  // 节奏三段式（此前的问题是"加载一完成就立刻跳走"，体验像没加载完就闪退——现在明确分三段）：
  //   1. 入场（0 ~ 约 700ms）：emblem 缩放浮现 + 信息卡逐项 rise-in 交错升起（--i stagger）。
  //   2. 稳定展示期（约 700ms ~ durationMs）：不再有新元素进场，纯粹是"活的背景"——内嵌
  //      MusicVisualizer、emblem 呼吸/节拍脉动、底部进度条——留出让玩家把谱面信息看一眼的时间。
  //      durationMs 默认给到 3300ms，减去入场的 ~700ms，稳定期本身还有 ~2.6s，不算仓促。
  //   3. 出场：由调用方决定何时真正卸载这个组件（onDone 只是"我这边最短也演够了"的信号，不代表
  //      "现在就卸载我"）——根组件上的 transition:fade 是为了在调用方确实用 {#if}/{#key} 这类
  //      控制流卸载它时能顺带放一个退场动效，不是这个组件自己抢着退场。
  import { onMount } from 'svelte'
  import { fade, scale } from 'svelte/transition'
  import type { Beatmap, RulesetId } from '../beatmap/types'
  import { beatSync } from './beatSync.svelte'
  import MusicVisualizer from './MusicVisualizer.svelte'

  interface Props {
    /** 要进入的谱面——标题/艺术家/创作者/难度名/CS·AR·OD·HP/BPM/物件数等展示信息直接从这里读取。
     *  纯展示用途，这个组件不对它做任何判定/难度相关的计算。 */
    beatmap: Beatmap
    /** 谱面封面图片的 object URL，可选。这个组件只读它，不创建/不 revoke——生命周期由调用方管理
     *  （参照 Results.svelte 的 coverUrl 模式：进场前取好、离场后自己释放）。省略/null 时背景退化
     *  成纯色渐变，不报错、不留白洞。 */
    backgroundUrl?: string | null
    /** 星级，调用方预先算好传入——星级计算属于难度算法的地盘（SongSelect.svelte 的
     *  starRatingFor），这个组件不重新算一遍。省略时不显示星级徽标。 */
    starRating?: number
    /** 与 MusicVisualizer 的同名 prop 语义完全一致，原样透传给内嵌的那一份：当前音频的实时分析
     *  节点（省略/null 时可视化退化成静态密度层，同时这个组件自己的 logo 能量脉动也退回纯 CSS
     *  呼吸动画）与谱面节奏密度采样。调用方可以传预览点唱机的 previewPlayer.analyser，也可以是
     *  即将进入的真正游玩音轨的 analyser——这个组件不关心来源，只管画。 */
    analyser?: AnalyserNode | null
    density?: number[]
    /** 这场演出的**最小停留时长**（ms），默认 3300ms——不是"到点就催着走"的精确收场时刻，是"至少
     *  让玩家把这张谱面信息看一眼、把这块可视化感受一下"的下限。到点后调用一次 onDone，通知调用方
     *  "我这边的演出时间到了"；调用方是否真的在这一刻切走由它自己决定（真正的 screen 切换建议做成
     *  "session 就绪 + 这个 onDone 都满足"的双门控——如果游玩会话还没加载好，调用方可以继续让这个
     *  组件挂载着，不必等它再叫一次）。这个组件自己不会因为 onDone 已经调用过就摆烂：内嵌的
     *  MusicVisualizer、emblem 呼吸/节拍脉动、进度彗星等全部是持续 rAF 驱动，只要还挂载着就会一直
     *  动，不会出现"演完了、看起来卡住了"的空窗期（见下方 animationDone 的呈现——到点后只是把底部
     *  提示换成"准备就绪"，画面本身不停）。 */
    durationMs?: number
    /** 达到最小停留时长（到点），或用户点击/按跳过键时调用一次。这个组件自己不做任何路由/screen
     *  切换——onDone 之后具体挂载什么、什么时候真正卸载这个组件，都由调用方决定。省略时这个组件仍然
     *  会正常演出、正常允许点击/跳过，只是无事发生。 */
    onDone?: () => void
  }
  let { beatmap, backgroundUrl = null, starRating, analyser = null, density = [], durationMs = 3300, onDone }: Props = $props()

  const reduceMotion =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false

  // --- 派生展示信息（都是直接字段读取或几行现算，不重复难度算法）--------------------------------
  const title = $derived(beatmap.metadata.titleUnicode || beatmap.metadata.title)
  const artist = $derived(beatmap.metadata.artistUnicode || beatmap.metadata.artist)
  const objectCount = $derived(beatmap.hitObjects.length)

  /** 与 SongSelect.svelte 同款的 mode -> 展示名映射，独立的一份拷贝——Svelte 组件之间没有共享
   *  这种巴掌大的展示层映射的机制，本项目对此的一贯做法是各自留一份（HitErrorBar.svelte 头注释
   *  里就记录过同样的取舍），而不是为几个字符串新建一个共享模块。 */
  const MODE_LABEL: Record<RulesetId, string> = { osu: 'osu!', taiko: 'taiko', catch: 'catch', mania: 'mania' }
  const modeLabel = $derived(MODE_LABEL[beatmap.general.mode])

  function bpmRangeOf(b: Beatmap): string {
    const bpms = b.timingPoints.filter((p) => p.uninherited && p.beatLength > 0).map((p) => 60000 / p.beatLength)
    if (bpms.length === 0) return '—'
    const min = Math.round(Math.min(...bpms))
    const max = Math.round(Math.max(...bpms))
    return min === max ? `${min}` : `${min}-${max}`
  }
  const bpmRange = $derived(bpmRangeOf(beatmap))

  /** 星级 -> 难度色带，同 SongSelect.svelte 的 starTier 阈值与配色（cyan -> mint -> amber ->
   *  amber/rose 混合 -> rose -> violet），独立拷贝，理由同上。 */
  function starTierOf(rating: number): number {
    if (rating < 2) return 1
    if (rating < 3.3) return 2
    if (rating < 4.5) return 3
    if (rating < 5.8) return 4
    if (rating < 7) return 5
    return 6
  }
  const starTier = $derived(starRating != null ? starTierOf(starRating) : 0)

  // --- 完成/跳过 -----------------------------------------------------------------------------
  let doneCalled = false
  /** 到点/跳过之后是否已经"演完"——只切换底部提示的文案（跳过按钮 -> "准备就绪"指示），画面本身
   *  （MusicVisualizer/emblem/彗星）继续动，不会因为这个变量变了就停下来。调用方如果因为游玩会话
   *  还没加载好而暂时不卸载这个组件，玩家看到的是"准备就绪，稍候"而不是一个卡住不动的加载条。 */
  let animationDone = $state(false)
  function finish(): void {
    animationDone = true
    if (doneCalled) return
    doneCalled = true
    onDone?.()
  }
  function handleSkipClick(): void {
    finish()
  }
  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
      e.preventDefault()
      finish()
    }
  }

  onMount(() => {
    const timer = setTimeout(finish, Math.max(200, durationMs))
    window.addEventListener('keydown', handleKeydown)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', handleKeydown)
    }
  })

  // --- logo/焦点动效的音频能量：只读低频若干个 bin 的均值（"低音有多响"），不是完整频谱分析，
  // 花费远小于 MusicVisualizer 自己的那份——这里只需要一个标量去驱动 CSS scale/glow，不需要画
  // 任何东西。analyser 为 null 时清零，emblem 退回纯 beatSync 节拍脉动 + CSS 呼吸动画。 ---
  let energy = $state(0)
  $effect(() => {
    const node = analyser
    if (!node) {
      energy = 0
      return
    }
    let raf = 0
    const buf = new Uint8Array(node.frequencyBinCount)
    const bins = Math.min(8, buf.length)
    const step = (): void => {
      node.getByteFrequencyData(buf)
      let sum = 0
      for (let i = 0; i < bins; i++) sum += buf[i]
      const target = bins > 0 ? sum / bins / 255 : 0
      energy = energy + (target - energy) * (target > energy ? 0.5 : 0.1)
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  })

  // 节拍心跳：previewPlayer 当前曲目有 timingPoints 时才会真的动，没有时 beatSync.pulse 恒为 0——
  // emblem 那一路的 CSS 呼吸兜底动画因此永远不会彻底静止（见 .emblem 的 idle-breathe 动画）。
  $effect(() => beatSync.attach())
  const beatPulse = $derived(reduceMotion ? 0 : beatSync.pulse)

  // 没有单独的 onDestroy 去清理 analyser/backgroundUrl：两者都是调用方拥有的资源（backgroundUrl
  // 的 object URL、analyser 节点本身），这个组件只是借用，不负责释放——同 Results.svelte 的
  // coverUrl 约定；组件自身唯一持有的资源（定时器、rAF、事件监听、beatSync 引用计数）都已经在
  // 各自 onMount/$effect 的返回函数里清理。
</script>

<div
  class="stage"
  transition:fade={{ duration: reduceMotion ? 0 : 260 }}
  onclick={handleSkipClick}
  role="presentation"
>
  <div class="bg-fallback" aria-hidden="true"></div>
  {#if backgroundUrl}
    <div class="bg-cover" style:background-image={`url(${backgroundUrl})`} aria-hidden="true"></div>
  {/if}
  <div class="bg-veil" aria-hidden="true"></div>

  <div class="viz-layer" aria-hidden="true">
    <MusicVisualizer {analyser} {density} active={true} />
  </div>

  <div class="emblem-wrap" style:--energy={energy} style:--pulse={beatPulse} style:--kiai={beatSync.kiai ? 1 : 0}>
    {#if !reduceMotion}
      <div class="emblem" in:scale={{ duration: 480, start: 0.6, opacity: 0 }}>
        <span class="ring ring-1" aria-hidden="true"></span>
        <span class="ring ring-2" aria-hidden="true"></span>
        <span class="ring ring-3" aria-hidden="true"></span>
        <span class="bar bar-a shear" aria-hidden="true"></span>
        <span class="bar bar-b shear" aria-hidden="true"></span>
        <span class="core" aria-hidden="true"></span>
      </div>
    {:else}
      <div class="emblem">
        <span class="ring ring-1" aria-hidden="true"></span>
        <span class="ring ring-2" aria-hidden="true"></span>
        <span class="ring ring-3" aria-hidden="true"></span>
        <span class="bar bar-a shear" aria-hidden="true"></span>
        <span class="bar bar-b shear" aria-hidden="true"></span>
        <span class="core" aria-hidden="true"></span>
      </div>
    {/if}
  </div>

  <div class="info-card" style="--t1: var(--cyan); --t2: var(--mint); --t3: var(--amber);
    --t4: color-mix(in srgb, var(--amber) 45%, var(--rose)); --t5: var(--rose); --t6: var(--violet);
    --tier-color: var(--t{starTier || 1})">
    <div class="info-row rise-in" style="--i:0">
      {#if starRating != null}
        <span class="star-badge">★ {starRating.toFixed(2)}</span>
      {/if}
      <span class="mode-tag shear"><span class="unshear">{modeLabel}</span></span>
    </div>
    <h1 class="title rise-in" style="--i:1">{title}</h1>
    <p class="artist rise-in" style="--i:2">{artist}</p>
    <p class="version rise-in" style="--i:3">
      <span class="version-name">{beatmap.metadata.version}</span>
      <span class="mapper">mapped by {beatmap.metadata.creator}</span>
    </p>

    <div class="stat-row rise-in" style="--i:4">
      <div class="stat"><span class="stat-val num">{bpmRange}</span><span class="stat-key">BPM</span></div>
      <div class="stat"><span class="stat-val num">{objectCount}</span><span class="stat-key">物件</span></div>
      <div class="stat"><span class="stat-val num">{beatmap.difficulty.circleSize.toFixed(1)}</span><span class="stat-key">CS</span></div>
      <div class="stat"><span class="stat-val num">{beatmap.difficulty.approachRate.toFixed(1)}</span><span class="stat-key">AR</span></div>
      <div class="stat"><span class="stat-val num">{beatmap.difficulty.overallDifficulty.toFixed(1)}</span><span class="stat-key">OD</span></div>
      <div class="stat"><span class="stat-val num">{beatmap.difficulty.hpDrainRate.toFixed(1)}</span><span class="stat-key">HP</span></div>
    </div>
  </div>

  <div class="skip-row rise-in" style="--i:5">
    <span class="skip-track" aria-hidden="true">
      <span
        class="skip-fill"
        class:done={animationDone}
        style:animation-duration={`${durationMs}ms`}
        style:animation-play-state={reduceMotion ? 'paused' : 'running'}
      ></span>
    </span>
    {#if animationDone}
      <span class="ready-tag"><span class="ready-dot" aria-hidden="true"></span>准备就绪…</span>
    {:else}
      <button type="button" class="skip-btn" onclick={handleSkipClick}>跳过 →</button>
    {/if}
  </div>
</div>

<style>
  .stage {
    position: fixed;
    inset: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: var(--bg-deep);
    cursor: pointer;
    z-index: 50;
  }

  /* --- 背景层：procedural 兜底 + 模糊压暗的封面 + 一层暗纱，做法与 SongSelect.svelte 的
       .bg-fallback/.bg-cover/.bg-veil 三件套一致（这里是独立实现，语义相同）。 --- */
  .bg-fallback,
  .bg-cover,
  .bg-veil,
  .viz-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  /* Flat pass (P1 去渐变): was an accent radial glow over a vertical ramp; now one flat base
     colour. The visualizer + emblem already carry all the energy this screen needs. */
  .bg-fallback {
    z-index: 0;
    background: var(--bg-deep);
  }
  .bg-cover {
    z-index: 0;
    background-size: cover;
    background-position: center;
    filter: blur(40px) saturate(1.15) brightness(0.42);
    opacity: 0.55;
    transform: scale(1.18);
  }
  /* Flat pass: the bottom-anchored vignette becomes a uniform scrim — same legibility floor for
     the info card over a bright cover, no visible darkening halo. */
  .bg-veil {
    z-index: 1;
    background: rgba(7, 10, 18, 0.42);
  }
  .viz-layer {
    z-index: 2;
    opacity: 0.92;
  }

  /* --- 中央焦点 emblem：本项目自己的斜切几何语言（同心环 + 一对斜切条 + 发光核心），随
       --energy（音频低频能量，0..1）与 --pulse（beatSync 节拍脉冲，0..1，kiai 时额外增强）双路
       驱动缩放/辉光，二者任一没有信号时另一路兜底，emblem 不会彻底静止。 --- */
  .emblem-wrap {
    position: relative;
    z-index: 3;
    margin-bottom: var(--s5);
  }
  .emblem {
    position: relative;
    width: 176px;
    height: 176px;
    animation: idle-breathe 3.6s ease-in-out infinite;
  }
  @keyframes idle-breathe {
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.035); }
  }
  .ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 1.5px solid var(--line-accent);
    transform: scale(calc(1 + var(--pulse, 0) * 0.05 + var(--energy, 0) * 0.06));
    transition: transform 60ms linear;
  }
  .ring-1 { inset: 0; opacity: 0.9; }
  .ring-2 { inset: 18px; opacity: 0.55; border-style: dashed; animation: spin 22s linear infinite; }
  .ring-3 { inset: 36px; opacity: 0.35; animation: spin 30s linear infinite reverse; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .bar {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 96px;
    height: 6px;
    margin: -3px 0 0 -48px;
    border-radius: var(--r1);
    /* Flat pass: solid accent bar (was a transparent->bright->transparent fade). */
    background: var(--accent-bright);
    opacity: calc(0.35 + var(--energy, 0) * 0.5 + var(--kiai, 0) * 0.15);
  }
  .bar-a { transform: rotate(0deg); }
  .bar-b { transform: rotate(90deg); }
  .core {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 46px;
    height: 46px;
    margin: -23px 0 0 -23px;
    border-radius: 50%;
    /* Flat pass: the shaded "sphere" (radial highlight -> deep rim) becomes a flat accent disc
       with a bright 2px ring; the sense of a lit core now comes from the ring + the outer glow. */
    background: var(--accent);
    border: 2px solid var(--accent-bright);
    box-shadow: 0 0 calc(18px + var(--pulse, 0) * 20px + var(--energy, 0) * 26px) rgba(61, 157, 255, calc(0.5 + var(--energy, 0) * 0.3));
    transform: scale(calc(1 + var(--pulse, 0) * 0.12 + var(--energy, 0) * 0.16));
    transition: transform 60ms linear, box-shadow 60ms linear;
  }

  /* --- 信息卡：标题/艺术家/难度名/统计一列，交错 rise-in（app.css 共享关键帧，已经在
       prefers-reduced-motion 下被压成 0.01ms，见 app.css 头部的媒体查询）。 --- */
  .info-card {
    position: relative;
    z-index: 3;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--s1);
    max-width: min(760px, 86vw);
    padding: 0 var(--s5);
  }
  .info-row {
    display: flex;
    align-items: center;
    gap: var(--s3);
    margin-bottom: var(--s2);
  }
  .star-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 10px;
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--tier-color) 20%, var(--surface-2));
    border: 1px solid color-mix(in srgb, var(--tier-color) 45%, transparent);
    color: var(--tier-color);
    font-weight: 700;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  .mode-tag {
    padding: 3px 12px;
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r1);
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: var(--text-soft);
  }
  .title {
    margin: 0;
    font-size: clamp(1.7rem, 3.4vw, 2.7rem);
    font-weight: 800;
    letter-spacing: -0.01em;
    text-shadow: 0 4px 30px rgba(61, 157, 255, 0.35);
  }
  .artist {
    margin: 2px 0 0;
    font-size: 1.05rem;
    color: var(--text-soft);
  }
  .version {
    margin: var(--s3) 0 0;
    display: flex;
    align-items: baseline;
    gap: var(--s2);
    font-size: 0.9rem;
  }
  .version-name {
    color: var(--accent-bright);
    font-weight: 700;
  }
  .mapper {
    color: var(--dim);
  }
  .stat-row {
    display: flex;
    gap: var(--s5);
    margin-top: var(--s5);
    padding-top: var(--s4);
    border-top: 1px solid var(--line);
  }
  .stat {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    min-width: 44px;
  }
  .stat-val {
    font-size: 1.05rem;
    font-weight: 700;
    color: var(--text);
  }
  .stat-key {
    font-size: 0.62rem;
    letter-spacing: 0.08em;
    color: var(--faint);
  }

  /* --- 底部跳过条：一条随 durationMs 线性走满的进度条 + 显式按钮，两条路径都指向同一个
       finish()。 --- */
  .skip-row {
    position: absolute;
    left: 50%;
    bottom: var(--s6);
    transform: translateX(-50%);
    z-index: 3;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--s2);
  }
  .skip-track {
    width: 220px;
    height: 3px;
    border-radius: var(--r-pill);
    background: var(--surface-3);
    overflow: hidden;
  }
  .skip-fill {
    display: block;
    height: 100%;
    width: 0%;
    /* Flat pass: solid accent. */
    background: var(--accent);
    animation: skip-fill-grow linear forwards;
  }
  @keyframes skip-fill-grow {
    from { width: 0%; }
    to { width: 100%; }
  }
  /* 走满之后（animationDone）如果调用方还在等游玩会话加载好、没有立刻卸载这个组件，条本身继续
     用一层轻微的辉光呼吸提示"还活着、在等"，而不是钉死在 100% 一动不动看起来像卡住了。 */
  .skip-fill.done {
    animation: skip-fill-grow linear forwards, skip-fill-pulse 1.4s ease-in-out infinite;
  }
  @keyframes skip-fill-pulse {
    0%, 100% { filter: brightness(1); }
    50% { filter: brightness(1.5); }
  }
  .skip-btn {
    padding: 6px 16px;
    border-radius: var(--r-pill);
    border: 1px solid var(--line-strong);
    background: color-mix(in srgb, var(--surface-2) 70%, transparent);
    color: var(--text-soft);
    font-size: 0.78rem;
    font-weight: 600;
    backdrop-filter: blur(6px);
    transition: background var(--t-fast) var(--ease-out), color var(--t-fast) var(--ease-out);
  }
  .skip-btn:hover {
    background: var(--surface-3);
    color: var(--text);
  }
  .ready-tag {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 6px 14px;
    border-radius: var(--r-pill);
    background: color-mix(in srgb, var(--accent) 16%, var(--surface-2) 70%);
    border: 1px solid var(--line-accent);
    color: var(--accent-bright);
    font-size: 0.78rem;
    font-weight: 600;
  }
  .ready-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent-bright);
    box-shadow: 0 0 8px var(--accent-bright);
    animation: ready-dot-pulse 1.1s ease-in-out infinite;
  }
  @keyframes ready-dot-pulse {
    0%, 100% { opacity: 0.5; transform: scale(0.85); }
    50% { opacity: 1; transform: scale(1.15); }
  }
</style>
