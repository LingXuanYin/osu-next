<script lang="ts">
  // #198「对齐 stable」档 3：休息段一半时的 section-pass / section-fail（图与音效）。时刻、闪烁与判据在 `stableSection.ts`，这里只画、跨过中点时出声。
  // 宿主只在 `stableLegacyActive` 且不是 mania（wiki「Beatmap/Break」）时挂它；失败演出与 CN 下随休息段覆盖层一起不显示（`shown`）。
  // 版式：居中（wiki：原点 Centre），尺寸 = 显示尺寸（SD 像素）× stable 的 SD 单位（`stableSdPx`）。层次同休息段覆盖层（6），DOM 在它之后。缺图时不显示，缺音效时不出声。
  import { untrack } from 'svelte'
  import type { BreakPeriodLike } from '../localPlayingState.ts'
  import { stableSdPx, type StableImage } from '../stablePlay/stablePlayKit.ts'
  import { breakPeriodsOf } from './breakOverlayModel.ts'
  import { stableSectionAt, stableSectionCueBetween, stableSectionPassing } from './stableSection.ts'

  interface Props {
    breaks: readonly BreakPeriodLike[]
    /** 谱面时间。 */
    timeMs: number
    /** 此刻血量（0..1）。 */
    health: number
    images: { readonly pass: StableImage | null; readonly fail: StableImage | null }
    samples: { readonly pass: string | null; readonly fail: string | null }
    playCue: (url: string) => void
    shown?: boolean
  }
  let { breaks, timeMs, health, images, samples, playCue, shown = true }: Props = $props()

  const periods = $derived(breakPeriodsOf(breaks))
  const passing = $derived(stableSectionPassing(health))
  const alpha = $derived(shown ? stableSectionAt(periods, timeMs) : 0)
  const image = $derived(passing ? images.pass : images.fail)

  let lastTimeMs: number | null = null
  $effect(() => {
    const now = timeMs
    untrack(() => {
      const prev = lastTimeMs
      lastTimeMs = now
      if (prev === null || !shown || !stableSectionCueBetween(periods, prev, now)) return
      const url = passing ? samples.pass : samples.fail
      if (url !== null) playCue(url)
    })
  })
</script>

{#if image && alpha > 0}
  <img
    class="stable-section"
    data-testid="stable-section-{passing ? 'pass' : 'fail'}"
    src={image.url}
    alt=""
    aria-hidden="true"
    draggable="false"
    style:width={stableSdPx(image.width)}
    style:height={stableSdPx(image.height)}
    style:opacity={alpha}
  />
{/if}

<style>
  .stable-section {
    position: absolute;
    left: 50%;
    top: 50%;
    z-index: 6;
    max-width: none;
    transform: translate(-50%, -50%);
    pointer-events: none;
    user-select: none;
  }
</style>
