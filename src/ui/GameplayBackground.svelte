<script lang="ts">
  // 游玩背景整体层 —— 把"背景图 + 背景视频 + 故事板"三层组合成一个自包含组件，供 GameplayScreen 一行
  // 挂载（作为 .backdrop 与 .stage-host 之间的 z-index:1 兄弟）。本组件不知道也不碰 GameplayScreen 的
  // 任何内部状态：它只吃 props（归档、谱面、当前播放时间、暂停、dim），自己解析文件、建 blobURL、按时间
  // 求值故事板，并在卸载时把一切收干净。
  //
  // 设计要点：
  //   - 时间源：`currentTimeMs` 是 GameplayScreen 每帧从 AudioClock 读出、判定同钟的 `playbackTimeMs`
  //     （见 SPEC #3 / HitErrorBar 同款接法）。故事板求值与视频对时都以它为唯一权威，并容忍非单调
  //     时间（replay seek / restart 会让它不连续跳变）。
  //   - 速率：`currentTimeMs` 已是 rate（DT/HT…）缩放后的谱面时间，故事板命令时间同样是谱面时间，
  //     直接比较、**不再乘 rate**。但 <video> 走自己的墙钟，需要 `video.playbackRate = rate` 才能与
  //     音频同步，故额外收一个可选 `rate` prop（默认 1；无 mod 时正确，主 agent 传 sessionRate 最佳）。
  //   - 层级：图在底、视频盖图、故事板在最上；整块用一个 `filter: brightness(1-dim)` 统一压暗（对齐官方
  //     DimmableStoryboard/UserDimContainer：背景 dim 同时作用于背景图、视频与故事板）。
  //   - 无视频/无故事板时优雅回退成"就一张背景图"，任何一层解析失败都只落到下层，绝不抛。
  import type { Beatmap, BeatmapArchive } from '../beatmap/types'
  import { getArchiveFile } from '../beatmap/osz'
  import { parseStoryboard, extractEventsSection } from '../storyboard/parseStoryboard'
  import { StoryboardRenderer } from '../storyboard/StoryboardRenderer'

  interface Props {
    /** 已解压的 .osz —— 用来按文件名取字节建 blobURL（背景图 / 视频 / 故事板 sprite）。 */
    archive: BeatmapArchive
    /** 当前难度（含 backgroundFile / videoFile / videoOffsetMs / hasStoryboard 等）。 */
    beatmap: Beatmap
    /** 当前播放时间（ms），来自 GameplayScreen 的 `playbackTimeMs`（AudioClock、判定同钟）。 */
    currentTimeMs: number
    /** 游玩是否暂停 —— 暂停时视频 pause()，恢复时 play()。 */
    paused?: boolean
    /** 背景 dim（0=不压暗，1=全黑）。对应官方 DimLevel；最终 brightness = 1 - dim。 */
    dim?: number
    /** 会话速率（DT=1.5 / HT=0.75…）。只用于 `video.playbackRate`；故事板/时间比较不需要它。 */
    rate?: number
    /** 是否渲染底层背景图。默认 true（本组件自成完整背景）；当调用方已经自己画了一张（模糊+压暗的）
     *  背景图、只想把本组件当作"视频+故事板叠加层"时传 false —— GameplayScreen 就是这么用的，好把它
     *  既有的、用户已调好的 .backdrop-image（含背景模糊设置）保留在底下。 */
    showImage?: boolean
  }
  let { archive, beatmap, currentTimeMs, paused = false, dim = 0, rate = 1, showImage = true }: Props = $props()

  // brightness = 1 - dim，钳到 [0,1]。挂到根的 CSS 变量上，一次性压暗整个背景栈。
  const brightness = $derived(Math.max(0, Math.min(1, 1 - dim)))

  // ============================================================================================
  // 背景图层 —— 最底、无视频/故事板时的兜底。观感对齐 GameplayScreen 现在的 .backdrop-image
  // （cover 铺满 + saturate；dim 由根的 brightness 统一施加）。纯装饰，缺图/解码失败只留空。
  // ============================================================================================
  let backgroundUrl = $state<string | null>(null)

  $effect(() => {
    if (!showImage || !beatmap.backgroundFile) {
      backgroundUrl = null
      return
    }
    let url: string | null = null
    try {
      const bytes = getArchiveFile(archive, beatmap.backgroundFile)
      if (bytes) {
        url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
        backgroundUrl = url
      }
    } catch {
      // 纯装饰：失败就落到下面的纯背景（父层还有自己的渐变兜底）。
    }
    // effect cleanup 在依赖变化或组件卸载时都会跑，故这里同时覆盖了 onDestroy 的释放需求。
    return () => {
      if (url) URL.revokeObjectURL(url)
      backgroundUrl = null
    }
  })

  // ============================================================================================
  // 视频层 —— 盖在背景图之上。muted、不自动循环，由本组件用 currentTimeMs 主动对时。
  // ============================================================================================
  const videoFile = $derived(beatmap.videoFile ?? null)
  const videoOffsetMs = $derived(beatmap.videoOffsetMs ?? 0)
  /** 偏差超过该阈值（秒）才 seek，避免每帧微调 currentTime 造成抖动。 */
  const SEEK_THRESHOLD_SEC = 0.25

  let videoEl = $state<HTMLVideoElement | null>(null)
  let videoUrl = $state<string | null>(null)
  let videoErrored = $state(false)
  let videoDuration = $state(0)

  // 解析视频字节 → 带 MIME 的 blobURL（<video> 用）。换视频/卸载时 revoke。
  $effect(() => {
    videoErrored = false
    videoDuration = 0
    if (!videoFile) {
      videoUrl = null
      return
    }
    let url: string | null = null
    try {
      const bytes = getArchiveFile(archive, videoFile)
      if (bytes) {
        url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: guessVideoMime(videoFile) }))
        videoUrl = url
      } else {
        videoUrl = null
      }
    } catch {
      videoUrl = null
    }
    return () => {
      if (url) URL.revokeObjectURL(url)
      videoUrl = null
    }
  })

  // 何时显示视频：有可用 URL、未报错、已到起始偏移、且未超过视频总时长（超过后隐藏、露出背景图，
  // 对齐官方"视频放完回落到暗化背景"）。时长未知（未加载）时不提前隐藏。
  const showVideo = $derived(
    !!videoUrl &&
      !videoErrored &&
      currentTimeMs >= videoOffsetMs &&
      (videoDuration <= 0 || (currentTimeMs - videoOffsetMs) / 1000 <= videoDuration),
  )

  // 每帧对时：把 video.currentTime 拉到 (currentTimeMs - offset)/1000，偏差过大才 seek。同时跟随
  // 暂停/恢复与速率。对非单调时间安全 —— seek 跳变会让偏差超阈值，从而被下面的 drift 分支重新对齐
  // （即便处于暂停态，因为 GameplayScreen 的 seek 会在暂停时也把 playbackTimeMs 直接置为目标值）。
  $effect(() => {
    const v = videoEl
    const url = videoUrl
    const t = currentTimeMs
    const isPaused = paused
    const r = rate
    if (!v || !url) return

    if (!v.muted) v.muted = true
    if (r > 0 && v.playbackRate !== r) v.playbackRate = r

    const targetSec = (t - videoOffsetMs) / 1000
    if (targetSec < 0) {
      // 还没到视频起点：暂停并隐藏（showVideo 已为 false），不 seek。
      if (!v.paused) v.pause()
      return
    }

    // 视频已放完（谱面通常远比一段片头视频长，参见 showVideo 的同一判断）：暂停并隐藏，不再
    // 每帧重新 seek/play。此前这里没有这个提前 return，于是曲目剩余的全部时长里，每一帧都会把
    // v.currentTime 拉向已超出 duration 的 targetSec —— 浏览器把它钳到 duration、视频随即触发
    // ended 自己 pause()，下面的 `else if (v.paused) v.play()` 分支又立刻把它播回去，形成
    // seeking→waiting→(ended→pause)→play 的逐帧死循环（真实谱面上实测：跳到视频放完之后的位置，
    // 每帧都能观察到一轮 seeking/waiting/seeked，持续到曲目结束），对应用户反馈的"自动播放跳转
    // 还是会卡"——不只是跳转瞬间卡，是跳转落点之后剩下的整首曲子每帧都在做无意义的 video seek。
    if (videoDuration > 0 && targetSec > videoDuration) {
      if (!v.paused) v.pause()
      return
    }

    if (isPaused) {
      if (!v.paused) v.pause()
    } else if (v.paused) {
      // muted 视频允许无手势 autoplay；play() 的 promise 可能被策略拒绝，吞掉避免未处理拒绝。
      void v.play().catch(() => {})
    }

    // drift 校正（也承担 seek 跳变的重对齐，包括暂停态）。
    if (Math.abs(v.currentTime - targetSec) > SEEK_THRESHOLD_SEC) {
      try {
        v.currentTime = Math.max(0, targetSec)
      } catch {
        // metadata 尚未就绪时设定可能被忽略/抛错：下一帧会再试。
      }
    }
  })

  // ============================================================================================
  // 故事板层 —— 最上。解析 .osb 文本 + .osu 的 [Events] 段成 AST，交给 StoryboardRenderer 逐帧求值。
  // ============================================================================================
  let sbHost = $state<HTMLDivElement | null>(null)
  let renderer = $state<StoryboardRenderer | null>(null)

  // 建渲染器（仅依赖 archive/beatmap/sbHost，**不读 currentTimeMs**，否则会每帧重建）。故事板来源：
  // .osu 内嵌（beatmap.hasStoryboard）与/或同级 .osb 文件，二者按官方合并序（.osu 先、.osb 后）传入。
  $effect(() => {
    const host = sbHost
    if (!host) return
    const arch = archive
    const bm = beatmap

    const osbText = findOsbText(arch)
    // 既无内嵌故事板、又无 .osb → 这张图没有故事板，直接不建渲染器。
    if (!bm.hasStoryboard && osbText === null) return
    const osuEvents = bm.hasStoryboard ? findOsuEvents(arch, bm) : null

    let sb
    try {
      sb = parseStoryboard(osbText, osuEvents)
    } catch {
      return
    }
    // 解析出来没有可画元素（例如 .osb 只有 Sample/Video），不建 DOM。
    if (sb.elements.length === 0) return

    // sprite 文件名 → blobURL，本组件自己缓存 + 卸载时统一 revoke（渲染器内部另有一层缓存但按约定
    // 不负责 revoke，归属调用方）。
    const sbUrlCache = new Map<string, string | null>()
    const resolveSbUrl = (filename: string): string | null => {
      const hit = sbUrlCache.get(filename)
      if (hit !== undefined) return hit
      let url: string | null = null
      try {
        const bytes = getArchiveFile(arch, filename)
        if (bytes) url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
      } catch {
        url = null
      }
      sbUrlCache.set(filename, url)
      return url
    }

    let r: StoryboardRenderer | null = null
    try {
      r = new StoryboardRenderer({
        root: host,
        storyboard: sb,
        resolveUrl: resolveSbUrl,
        widescreen: bm.general.widescreenStoryboard,
      })
    } catch {
      r = null
    }
    // 置为 $state 让下面的 update effect 一旦渲染器就绪就立刻画出首帧。
    renderer = r

    return () => {
      if (r) r.dispose()
      renderer = null
      for (const u of sbUrlCache.values()) if (u) URL.revokeObjectURL(u)
      sbUrlCache.clear()
    }
  })

  // 逐帧驱动：currentTimeMs 变或渲染器就绪时调 update。update 是 t 的纯函数，暂停时 currentTimeMs
  // 冻结、本 effect 自然不再触发；seek/restart 的跳变也只是换个 t 求值，无状态可失步。
  $effect(() => {
    const r = renderer
    const t = currentTimeMs
    if (r) r.update(t)
  })

  // --------------------------------------------------------------------------------------------
  // 归档取文本 / 找文件的纯辅助（无响应式，放在实例外语义更清晰但 Svelte 要求脚本内定义）。
  // --------------------------------------------------------------------------------------------

  /** 扫归档找第一个 .osb（大小写不敏感）并解码为文本；没有则 null。 */
  function findOsbText(arch: BeatmapArchive): string | null {
    for (const [name, bytes] of arch.files) {
      if (name.toLowerCase().endsWith('.osb')) {
        try {
          return new TextDecoder('utf-8').decode(bytes)
        } catch {
          return null
        }
      }
    }
    return null
  }

  /** 定位本难度对应的 .osu，取其 [Events] 段（保留前导空白，供故事板深度解析）。
   *
   *  2026-07 惰性难度解析改造：`archive.difficulties` 的值从"已解析的 Beatmap"变成了"惰性句柄
   *  （DifficultyHandle，见 beatmap/types.ts）"，原先"按对象引用相等匹配"的主路径因此永远不可能
   *  命中（`bm` 是调用方持有的、句柄 `load()` 出来的独立对象，跟句柄本身不是同一个引用）——按
   *  version+beatmapId 匹配这条本来的兜底路径改成唯一路径，直接读句柄的 `meta`（不需要解析）。 */
  function findOsuEvents(arch: BeatmapArchive, bm: Beatmap): string[] | null {
    let match: string | null = null
    for (const [name, handle] of arch.difficulties) {
      if (handle.meta.version === bm.metadata.version && handle.meta.beatmapId === bm.metadata.beatmapId) {
        match = name
        break
      }
    }
    if (match === null) return null
    const bytes = arch.files.get(match)
    if (!bytes) return null
    try {
      return extractEventsSection(new TextDecoder('utf-8').decode(bytes))
    } catch {
      return null
    }
  }

  /** 由扩展名猜 <video> 的 MIME（浏览器多半只吃 mp4/webm；avi/flv/wmv 猜了也放不了，但不影响回退）。 */
  function guessVideoMime(path: string): string {
    const dot = path.lastIndexOf('.')
    const ext = dot >= 0 ? path.slice(dot + 1).toLowerCase() : ''
    switch (ext) {
      case 'webm':
        return 'video/webm'
      case 'ogv':
        return 'video/ogg'
      case 'mov':
        return 'video/quicktime'
      case 'm4v':
        return 'video/x-m4v'
      case 'avi':
        return 'video/x-msvideo'
      case 'flv':
        return 'video/x-flv'
      case 'mpg':
      case 'mpeg':
        return 'video/mpeg'
      case 'wmv':
        return 'video/x-ms-wmv'
      default:
        return 'video/mp4'
    }
  }
</script>

<div class="gameplay-background" aria-hidden="true" style="--gbg-brightness:{brightness}">
  {#if showImage && backgroundUrl}
    <div class="gbg-image" style="background-image:url({backgroundUrl})"></div>
  {/if}

  {#if videoFile}
    <!-- svelte-ignore a11y_media_has_caption -->
    <video
      class="gbg-video"
      class:visible={showVideo}
      bind:this={videoEl}
      src={videoUrl ?? undefined}
      muted
      playsinline
      preload="auto"
      onerror={() => (videoErrored = true)}
      onloadedmetadata={() => (videoDuration = videoEl?.duration ?? 0)}
    ></video>
  {/if}

  <!-- 故事板挂点：始终渲染（哪怕没有故事板也只是个空 div），保证 bind:this 在 effect 前就绪。
       渲染器会在这个 div 内自建容器并只操作它，dispose 时移除。 -->
  <div class="gbg-storyboard" bind:this={sbHost}></div>
</div>

<style>
  /* 整块占满父容器、事件穿透（背景不该拦截 playfield 的指针）。brightness 一次性压暗整个背景栈
     （图+视频+故事板），对齐官方 UserDimContainer/DimmableStoryboard 的统一 dim。filter 会让本层
     成为独立合成组，故事板内部的 mix-blend-mode（additive/tint）只在本组内与图/视频混合，正是所需。 */
  .gameplay-background {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    filter: brightness(var(--gbg-brightness, 1));
  }

  /* 背景图：cover 铺满、居中；saturate 复刻 GameplayScreen 现有 .backdrop-image 的观感（blur 交给上层
     的背景设置，本组件不消费，故此处不做模糊）。 */
  .gbg-image {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center;
    filter: saturate(1.15);
  }

  /* 视频铺满、cover（与背景图一致地填充裁切）。默认隐藏，仅 showVideo 时可见。 */
  .gbg-video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    visibility: hidden;
  }

  .gbg-video.visible {
    visibility: visible;
  }

  /* 故事板容器：铺满父层，坐标映射（640×480 按高缩放、居中）全由 StoryboardRenderer 处理。 */
  .gbg-storyboard {
    position: absolute;
    inset: 0;
  }
</style>
