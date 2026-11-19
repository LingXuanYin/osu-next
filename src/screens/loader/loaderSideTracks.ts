// 140（C-06 剩余）：过渡屏左列提示卡（官方 `disclaimers`）与右栏（官方 `sideContent`）的滑入、淡入、退场改成合成器动画。
//
// 为什么：过渡屏的帧回调在 650 ms 处挂游玩屏组件（远端约 280 ms），接着 Pixi 初始化（约 190 ms），这两段都在主线程上、拆不开；
// 卡片与右栏从 750 ms 起滑入，原先每帧由主线程写 CSS 变量驱动，主线程一卡，它们就停住再一下跳到半路。官方是在后台线程用
// `LoadComponentAsync` 装配 Player（`PlayerLoader.cs:549-564`），装配期间过渡屏动画不受影响；浏览器里最接近的是只动 transform 与
// opacity 的 Web Animation——它在合成器线程上走，主线程卡住时照样推进（leader 2026-11-17 裁定）。
//
// 曲线仍只有一份：`loaderTimeline.ts` 的 `loaderVisualAt`（官方 `:375-376,622-629,663-666`）。这里把它按 10 ms 一个点采成关键帧，
// 相邻关键帧之间线性插值（OutQuint 起步最陡处误差 < 0.003 个列宽）。一段动画对应时间轴上的一段：入场（0 → 入场走完），或放行 / Esc 之后的退场
// （放行时刻 → +600 ms，从那一刻的当前值起退）。
//
// 266：内容层里的元数据块（官方 `MetadataInfo`，`:380-382` `Delay(500).FadeIn(500, OutQuint)`）同样上合成器，与左右两列同一条时间线。
// 原先它由主线程每帧写 `--loader-metadata-alpha`：过渡屏 400–800 ms 主线程一停，卡片照走、元数据冻住，屏幕上就出现「卡片出来了、元数据还没出来」
// （模块复查 N1）。它的过渡作用在自己身上，放行 / Esc 不打断它（`loaderTimeline.ts` 的 `metadataAlpha`），所以它的一段恒为进场那一段。
//
// 时钟：过渡屏全部动画读可注入时钟（`loaderClock.ts`）。测试注入了时钟（手动 / 快进）时，动画暂停、每帧定位到时钟给的时刻，与 CSS 变量逐帧一致；
// 真实时钟下动画在文档时间线上自己走，只在偏差超过 50 ms 时重新定位（正常情况下两条时间线都是墙钟，不会偏）。

import {
  CONTENT_OUT_SCALE_MS,
  METADATA_DELAY_MS,
  METADATA_FADE_IN_MS,
  SIDE_DISPLAY_DELAY_MS,
  SIDE_FADE_IN_MS,
  loaderVisualAt,
  type LoaderVisualOptions,
} from './loaderTimeline.ts'

/** 关键帧的采样间隔（ms）。 */
export const SIDE_TRACK_STEP_MS = 10

/** 真实时钟下，动画自己的时刻与过渡屏时钟相差超过这么多才重新定位。 */
export const SIDE_TRACK_DRIFT_MS = 50

/** 一个关键帧（`Element.animate` 的 `Keyframe` 子集）。 */
export type SideTrackFrame = {
  offset: number
  transform?: string
  opacity: string
}

export interface SideTrackKeyframes {
  /** 这段动画的 0 时刻在过渡屏时间轴上的位置（ms，从进场或重开起算）。 */
  fromMs: number
  /** 动画时长（ms，至少 1）。 */
  durationMs: number
  cards: SideTrackFrame[]
  side: SideTrackFrame[]
}

export interface SideTrackLayout {
  /** 左列是否横移：窄视口（≤ 720 宽）里左列进纵向流、`transform: none`，只淡入。 */
  cardsTranslate: boolean
}

function segmentOf(opts: LoaderVisualOptions): { fromMs: number; toMs: number } {
  const release = opts.releaseAtMs ?? null
  if (release !== null) return { fromMs: release, toMs: release + CONTENT_OUT_SCALE_MS }
  if (opts.restarted !== true) return { fromMs: 0, toMs: SIDE_DISPLAY_DELAY_MS + SIDE_FADE_IN_MS }
  // 快速重开：卡片与右栏留在屏外（`PlayerLoader.cs:586-611` 不带回它们），一段常量。
  if (opts.quickRestart === true) return { fromMs: 0, toMs: 0 }
  return { fromMs: 0, toMs: SIDE_FADE_IN_MS }
}

function translateX(offset: number): string {
  return `translateX(${(offset * 100).toFixed(3)}%)`
}

/** 当前这段（入场或退场）的关键帧：左列与右栏各一条，取值逐点来自 `loaderVisualAt`。 */
export function sideTrackKeyframes(opts: LoaderVisualOptions, layout: SideTrackLayout): SideTrackKeyframes {
  const { fromMs, toMs } = segmentOf(opts)
  const span = toMs - fromMs
  const steps = Math.max(1, Math.ceil(span / SIDE_TRACK_STEP_MS))
  const cards: SideTrackFrame[] = []
  const side: SideTrackFrame[] = []
  for (let i = 0; i <= steps; i++) {
    const offset = i / steps
    const v = loaderVisualAt(fromMs + span * offset, opts)
    const card: SideTrackFrame = { offset, opacity: v.cardAlpha.toFixed(4) }
    if (layout.cardsTranslate) card.transform = translateX(v.cardOffset)
    cards.push(card)
    side.push({ offset, transform: translateX(v.sideOffset), opacity: v.sideAlpha.toFixed(4) })
  }
  return { fromMs, durationMs: Math.max(1, span), cards, side }
}

export interface MetadataTrackKeyframes {
  /** 恒为 0：元数据只有进场这一段（放行 / Esc 不打断它）。 */
  fromMs: number
  durationMs: number
  frames: SideTrackFrame[]
}

/** 266：元数据块的透明度关键帧，取值逐点来自 `loaderVisualAt` 的 `metadataAlpha`。重开时它早已显示（恒为 1），一段常量。 */
export function metadataTrackKeyframes(opts: LoaderVisualOptions): MetadataTrackKeyframes {
  const entry: LoaderVisualOptions = { restarted: opts.restarted, quickRestart: opts.quickRestart }
  const span = opts.restarted === true ? 0 : METADATA_DELAY_MS + METADATA_FADE_IN_MS
  const steps = Math.max(1, Math.ceil(span / SIDE_TRACK_STEP_MS))
  const frames: SideTrackFrame[] = []
  for (let i = 0; i <= steps; i++) {
    const offset = i / steps
    frames.push({ offset, opacity: loaderVisualAt(span * offset, entry).metadataAlpha.toFixed(4) })
  }
  return { fromMs: 0, durationMs: Math.max(1, span), frames }
}

export interface SideTrackSyncInput {
  /** 动画此刻的 `currentTime`（ms；未定时为 null）。 */
  currentMs: number | null
  paused: boolean
  /** 过渡屏时钟此刻对应的动画时刻（ms）。 */
  targetMs: number
  /** 过渡屏时钟是不是测试注入的。 */
  injected: boolean
}

export interface SideTrackSyncPlan {
  pause: boolean
  play: boolean
  /** 要定位到的时刻；null = 不动它。 */
  seekMs: number | null
}

/** 每帧怎样把动画对齐到过渡屏时钟（见文件头「时钟」）。 */
export function sideTrackSync(input: SideTrackSyncInput): SideTrackSyncPlan {
  if (input.injected) return { pause: !input.paused, play: false, seekMs: input.targetMs }
  if (input.paused) return { pause: false, play: true, seekMs: input.targetMs }
  const drifted = input.currentMs === null || Math.abs(input.currentMs - input.targetMs) > SIDE_TRACK_DRIFT_MS
  return { pause: false, play: false, seekMs: drifted ? input.targetMs : null }
}

/** 过渡屏上跑在合成器上的几条 Web Animation 的元素（缺席的那条不建）。 */
export interface LoaderTrackElements {
  /** 左列（提示卡，官方 `disclaimers`）。 */
  cards: HTMLElement | null
  /** 右栏（官方 `sideContent`，在子组件里）。 */
  side: HTMLElement | null
  /** 266：内容层里的元数据块（官方 `MetadataInfo`）。 */
  metadata: HTMLElement | null
}

/**
 * 左列、右栏与元数据块的 Web Animation。`retarget` 换一段（进场、放行 / Esc 退场、窄宽切换时重建），`sync` 每帧调一次。
 * 每条记着自己那一段在过渡屏时间轴上的起点（元数据恒为 0；左右两列退场时是放行时刻）。元素缺席时对应那条不建。
 */
export class LoaderSideTracks {
  private anims: { anim: Animation; fromMs: number }[] = []
  private readonly els: LoaderTrackElements

  constructor(els: LoaderTrackElements) {
    this.els = els
  }

  retarget(opts: LoaderVisualOptions, layout: SideTrackLayout, tMs: number, injected: boolean): void {
    this.cancel()
    const k = sideTrackKeyframes(opts, layout)
    const timing: KeyframeAnimationOptions = { duration: k.durationMs, fill: 'both', easing: 'linear' }
    this.add(this.els.cards, k.cards, timing, k.fromMs)
    this.add(this.els.side, k.side, timing, k.fromMs)
    const m = metadataTrackKeyframes(opts)
    this.add(this.els.metadata, m.frames, { duration: m.durationMs, fill: 'both', easing: 'linear' }, m.fromMs)
    this.sync(tMs, injected)
  }

  private add(el: HTMLElement | null, frames: SideTrackFrame[], timing: KeyframeAnimationOptions, fromMs: number): void {
    if (el && typeof el.animate === 'function') this.anims.push({ anim: el.animate(frames, timing), fromMs })
  }

  sync(tMs: number, injected: boolean): void {
    for (const { anim, fromMs } of this.anims) {
      const current = anim.currentTime
      const plan = sideTrackSync({ currentMs: current === null ? null : Number(current), paused: anim.playState === 'paused', targetMs: tMs - fromMs, injected })
      if (plan.pause) anim.pause()
      if (plan.play) anim.play()
      if (plan.seekMs !== null) anim.currentTime = plan.seekMs
    }
  }

  cancel(): void {
    for (const { anim } of this.anims) anim.cancel()
    this.anims = []
  }
}
