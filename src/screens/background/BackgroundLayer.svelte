<script lang="ts">
  // 37 号票：谱面背景图 / 视频背景 + dim/blur。纯展示层——不驱动任何时钟,只读 `trackTimeMs`
  // 来决定视频该显示第几秒（`videoTimeSecondsFor`），绝不反过来（"视频不影响判定时钟"，
  // 16/37 号票共同的约束）。dim/blur 的数值模型见 backgroundVisuals.ts 头注释。
  //
  // 优先级：有视频背景且格式受支持 → 播视频；否则有背景图 → 显示静态图；否则 → 渐变兜底
  // （与 design/screen-gameplay-hud-osu.html 的 `.stage` 占位背景同一套 token，`.stage` 那份
  // mockup 就是"没有真实背景素材时长什么样"的规格）。视频解码失败（`error` 事件，常见于
  // `.avi`/`.flv`/`.wmv`/`.mpg` 这些 Chromium 没有内建解码器的谱面遗留视频格式）会自动降级到
  // 背景图再降级到渐变，不留一块黑屏。
  import { onDestroy } from 'svelte'
  import {
    computeBackgroundVisual,
    guessImageMimeType,
    guessVideoMimeType,
    videoNeedsResync,
    videoShouldPlay,
    videoTimeSecondsFor,
    BACKGROUND_FADE_DURATION_MS,
    DEFAULT_BLUR_LEVEL,
    DEFAULT_DIM_LEVEL,
    type BackgroundPhase,
  } from './backgroundVisuals.ts'

  interface Props {
    /** 背景图原始字节；`null`/`undefined` 表示这份谱面没有背景图，或调用方还没接上归档字节
     *  （后者是本票交付时的真实状态——见票的报告，App/SongSelect 的接线留给 leader 统一接）。 */
    backgroundBytes?: Uint8Array | null
    backgroundFilename?: string | null
    videoBytes?: Uint8Array | null
    videoFilename?: string | null
    /** = `beatmap.videoOffsetMs`。 */
    videoOffsetMs?: number
    /** 判定时钟当前时间（毫秒），每帧由调用方传入——本组件绝不自己起时钟。 */
    trackTimeMs: number
    /** 音频是否正在播放（`AudioClock` 的 play/pause 状态）；只用来决定视频元素的 play/pause，
     *  不影响 dim/blur（那部分只看 `phase`）。 */
    isPlaying: boolean
    phase: BackgroundPhase
    dimLevel?: number
    blurLevel?: number
  }

  let {
    backgroundBytes = null,
    backgroundFilename = null,
    videoBytes = null,
    videoFilename = null,
    videoOffsetMs = 0,
    trackTimeMs,
    isPlaying,
    phase,
    dimLevel = DEFAULT_DIM_LEVEL,
    blurLevel = DEFAULT_BLUR_LEVEL,
  }: Props = $props()

  let videoEl: HTMLVideoElement | undefined = $state()
  /** 视频加载/解码失败时置真，永久降级到图片/渐变（不重试——同一份字节重试不会有不同结果）。 */
  let videoFailed = $state(false)

  const visual = $derived(computeBackgroundVisual(phase, dimLevel, blurLevel))

  const videoMime = $derived(videoFilename ? guessVideoMimeType(videoFilename) : null)
  const imageMime = $derived(backgroundFilename ? guessImageMimeType(backgroundFilename) : null)

  const showVideo = $derived(!!videoBytes && !!videoMime && !videoFailed)
  const showImage = $derived(!showVideo && !!backgroundBytes && !!imageMime)

  let videoUrl = $state<string | null>(null)
  let imageUrl = $state<string | null>(null)

  function revoke(url: string | null): void {
    if (url) URL.revokeObjectURL(url)
  }

  /** `Uint8Array.buffer` 的类型是 `ArrayBufferLike`（可能是 `SharedArrayBuffer`），`Blob` 构造器
   *  只收 `ArrayBuffer`——与 `SongSelect.svelte` 把 `audioBytes` 交给 `AudioClock` 前的同一处
   *  拷贝手法一致，不是本文件独有的怪癖。 */
  function toBlobUrl(bytes: Uint8Array, mime: string): string {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    return URL.createObjectURL(new Blob([buffer], { type: mime }))
  }

  // 字节/文件名变化时（切换谱面/难度）重建 object URL，并释放上一个——不释放会在长会话里
  // 累积 Blob，`revokeObjectURL` 是这类一次性媒体资源在浏览器里唯一的手动释放点。
  $effect(() => {
    const bytes = videoBytes
    const mime = videoMime
    const url = bytes && mime ? toBlobUrl(bytes, mime) : null
    videoUrl = url
    videoFailed = false
    return () => revoke(url)
  })

  $effect(() => {
    const bytes = backgroundBytes
    const mime = imageMime
    const url = bytes && mime ? toBlobUrl(bytes, mime) : null
    imageUrl = url
    return () => revoke(url)
  })

  // 单向同步：谱面时钟 → 视频播放位置。只在漂移超过阈值时才硬 seek（见 videoNeedsResync 文档），
  // 避免每帧都 seek 带来的解码抖动；play/pause 状态由 `videoShouldPlay` 收口，不是裸的
  // `isPlaying && el.paused`——朴素写法在"视频比音轨短"（播完后浏览器置 paused/ended，
  // 下一帧又把已结束的视频 play() 拽回 0，与几十秒后的目标一直判漂移、硬 seek、循环重启）与
  // "谱面时间还没追上视频起点"（视频在暂停判据之外自己往前跑，反复被拽回 0 抖动）这两种真实
  // 情形下会死循环/闪烁，见 videoShouldPlay 文档。
  $effect(() => {
    const el = videoEl
    if (!el || !showVideo) return
    const target = videoTimeSecondsFor(trackTimeMs, videoOffsetMs)
    if (videoNeedsResync(el.currentTime, target)) el.currentTime = target
    const shouldPlay = videoShouldPlay(isPlaying, trackTimeMs, videoOffsetMs, el.ended)
    if (shouldPlay && el.paused) void el.play().catch(() => (videoFailed = true))
    else if (!shouldPlay && !el.paused) el.pause()
  })

  onDestroy(() => {
    revoke(videoUrl)
    revoke(imageUrl)
  })
</script>

<div
  class="background-layer"
  data-testid="gameplay-background"
  style:--fade-duration={`${BACKGROUND_FADE_DURATION_MS}ms`}
>
  <div class="media" style:filter={`blur(${visual.blurPx}px)`}>
    {#if showVideo && videoUrl}
      <!-- 静音：这份视频从没有自己的音轨驱动权——听觉时基只来自 AudioClock 播放的谱面音频,
           视频自带的音轨(若有)绝不能被听到,否则会出现两条不同步的声音源。 -->
      <video
        bind:this={videoEl}
        src={videoUrl}
        muted
        playsinline
        data-testid="gameplay-background-video"
        onerror={() => (videoFailed = true)}
      ></video>
    {:else if showImage && imageUrl}
      <img src={imageUrl} alt="" data-testid="gameplay-background-image" />
    {:else}
      <div class="fallback" data-testid="gameplay-background-fallback"></div>
    {/if}
  </div>

  <div
    class="dim-overlay"
    data-testid="gameplay-background-dim"
    style:opacity={visual.dimOpacity}
  ></div>
</div>

<style>
  .background-layer {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    background: #000;
  }

  .media {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    /* 800ms 与 var(--ease-out-quint) 都直接照抄官方：`UserDimContainer.BACKGROUND_FADE_DURATION`
       = 800，`Background?.BlurTo(blurTarget, BACKGROUND_FADE_DURATION, Easing.OutQuint)`。
       filter 的 blur 参数由内联 style 驱动（见上方 script）,transition 只声明在这里一处。 */
    transition: filter var(--fade-duration, 800ms) var(--ease-out-quint, cubic-bezier(0.23, 1, 0.32, 1));
  }

  .media video,
  .media img,
  .media .fallback {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .media .fallback {
    /* 与 design/screen-gameplay-hud-osu.html 的 `.stage` 占位背景同一套 token与写法——
       无背景素材时的体面兜底，不是随手写的颜色。 */
    background: radial-gradient(circle at 50% 40%, var(--gray-800, #2a2830), var(--gray-950, #0e0d10));
  }

  .dim-overlay {
    position: absolute;
    inset: 0;
    background: #000;
    transition: opacity var(--fade-duration, 800ms) var(--ease-out-quint, cubic-bezier(0.23, 1, 0.32, 1));
  }
</style>
