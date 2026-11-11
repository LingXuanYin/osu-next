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
  // 血条的「失误」（命中判定但血量减少，`ArgonHealthDisplay.cs:141-145`）同样在这里从新增的事件里数出来。
  import { untrack } from 'svelte'
  import type { ModeRulesetScoreState } from '../../modes/types.ts'
  import type { KeyCounterStore } from '../../settings/keyCounterStore.ts'
  import KeyCounter from '../../settings/KeyCounter.svelte'
  import { defaultHealthIncreaseFor, isHit } from '../../scoring/hitResult.ts'
  import ArgonAccuracyCounter from './ArgonAccuracyCounter.svelte'
  import ArgonComboCounter from './ArgonComboCounter.svelte'
  import ArgonHealthDisplay from './ArgonHealthDisplay.svelte'
  import ArgonScoreCounter from './ArgonScoreCounter.svelte'
  import ArgonSongProgress from './ArgonSongProgress.svelte'
  import HitErrorMeter from './HitErrorMeter.svelte'
  import { HitErrorMeterModel, isMeterJudgement, type MeterLine, type MeterWindow } from './hitErrorMeterModel.ts'
  import { WEDGES, type HudMode, type ScrollDirection } from './hudLayout.ts'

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
    songProgress: ProgressProps
  }
  let { mode, score, meterWindows, scrollDirection, keyCounterStore, keyCounterActionIds, songProgress }: Props = $props()

  const meter = new HitErrorMeterModel(untrack(() => meterWindows))
  let lines = $state<MeterLine[]>([])
  let average = $state(0)
  let missCount = $state(0)
  let seen = 0

  $effect(() => {
    const events = score.hitEvents
    const now = performance.now()
    untrack(() => {
      let changed = false
      if (events.length < seen) {
        meter.clear()
        seen = events.length
        changed = true
      }
      for (; seen < events.length; seen++) {
        const e = events[seen]!
        if (!isHit(e.result) && defaultHealthIncreaseFor(e.result) < 0) missCount++
        if (isMeterJudgement(e)) {
          meter.push(e.timeOffsetMs, e.result, now)
          changed = true
        }
      }
      const before = meter.lines.length
      meter.prune(now)
      if (meter.lines.length !== before) changed = true
      if (changed) {
        lines = [...meter.lines]
        average = meter.average
      }
    })
  })
</script>

<div class="hud-root" data-testid="hud-root" data-mode={mode}>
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
  <ArgonHealthDisplay health={score.health} {missCount} />
  <ArgonScoreCounter value={score.totalScore} />
  <ArgonAccuracyCounter value={score.accuracy} />
  <ArgonComboCounter value={score.combo} {mode} {scrollDirection} />
  <HitErrorMeter side="left" windows={meterWindows} {lines} {average} />
  <HitErrorMeter side="right" windows={meterWindows} {lines} {average} />
  <KeyCounter store={keyCounterStore} actionIds={keyCounterActionIds} />
  <ArgonSongProgress {...songProgress} judged={score.judgedCount} total={score.totalCount} />
</div>

<style>
  .hud-root {
    position: absolute;
    inset: 0;
    container-type: size;
    /* 一个官方单位的屏幕像素（同排行榜的 `--gl-u`）。 */
    --hud-u: min(calc(100cqw / 1024), calc(100cqh / 768));
    pointer-events: none;
    color: #fff;
    font-family: var(--font-family-base);
  }

  /* 斜切底板（`ArgonWedgePiece.cs`）：圆角 10、竖向渐变（强调色透明度 0 → 0.25）、斜切 0.8（`:36-45`）；强调色取 HUD 的 `--hud-accent`（不抄官方蓝 #66CCFF）。 */
  .wedge {
    position: absolute;
    transform-origin: 0 0;
    border-radius: calc(var(--hud-u) * 10);
    background: linear-gradient(to bottom, color-mix(in srgb, var(--hud-accent) 0%, transparent), color-mix(in srgb, var(--hud-accent) 25%, transparent));
  }
</style>
