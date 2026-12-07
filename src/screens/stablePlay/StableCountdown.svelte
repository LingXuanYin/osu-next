<script lang="ts">
  // #198「对齐 stable」档 3：开场倒数（ready、3、2、1、go）的渲染与出声。时刻、动画与查找链都在 `stableCountdown.ts`，这里只把读数写成样式、跨拍时出声。
  // 宿主只在 `stableLegacyActive`、本模式允许倒数（osu、catch）且谱面放得下倒数时挂它。
  // 时钟：谱面时间（`timeMs`，帧稳定时钟），暂停时停住，倍速 mod 下一起变快。
  // 版式：五张图都居中（wiki：2.0 起倒数居中），尺寸 = 显示尺寸（SD 像素）× stable 的 SD 单位（`stableSdPx`），再乘动画的缩放。层次同休息段覆盖层（6）：HUD 之上、跳过按钮之下。
  // 皮肤缺某张图那一拍不显示图；缺某个音效那一拍不出声（`stablePlayKit.ts` 已逐件回落成 null）。
  import { untrack } from 'svelte'
  import { COUNTDOWN_CUES, countdownCuesBetween, countdownSpritesAt, type CountdownCue, type StableCountdownTimings } from './stableCountdown.ts'
  import { stableSdPx, type StableImage } from './stablePlayKit.ts'

  interface Props {
    timings: StableCountdownTimings
    /** 谱面时间。 */
    timeMs: number
    images: Readonly<Record<CountdownCue, StableImage | null>>
    samples: Readonly<Record<CountdownCue, string | null>>
    /** 放一个皮肤音效（`SamplePlayer.playSkinCue`）。 */
    playCue: (url: string) => void
  }
  let { timings, timeMs, images, samples, playCue }: Props = $props()

  const sprites = $derived(countdownSpritesAt(timings, timeMs))

  // 跨拍出声：只在谱面时间正常前进时（`countdownCuesBetween` 不认 seek、跳过与往回走）。
  let lastTimeMs: number | null = null
  $effect(() => {
    const now = timeMs
    untrack(() => {
      const prev = lastTimeMs
      lastTimeMs = now
      if (prev === null) return
      for (const cue of countdownCuesBetween(timings, prev, now)) {
        const url = samples[cue]
        if (url !== null) playCue(url)
      }
    })
  })
</script>

<div class="stable-countdown" data-testid="stable-countdown" aria-hidden="true">
  {#each COUNTDOWN_CUES as cue (cue)}
    {@const image = images[cue]}
    {@const sprite = sprites[cue]}
    {#if image && sprite.alpha > 0}
      <img
        data-testid="stable-countdown-{cue}"
        src={image.url}
        alt=""
        draggable="false"
        style:width={stableSdPx(image.width)}
        style:height={stableSdPx(image.height)}
        style:opacity={sprite.alpha}
        style:transform={`translate(-50%, -50%) scale(${sprite.scale})`}
      />
    {/if}
  {/each}
</div>

<style>
  .stable-countdown {
    position: absolute;
    inset: 0;
    z-index: 6;
    pointer-events: none;
    overflow: hidden;
  }

  img {
    position: absolute;
    left: 50%;
    top: 50%;
    max-width: none;
    user-select: none;
  }
</style>
