// 44 段 B：选歌页的界面音效——行特有的公式与触发条件（纯函数）和一组按事件命名的触发入口。
// 样本、播放、全局悬停时间戳、`gate` 都在 `src/audio/ui/`（段 A）；这里只放选歌页这几行自己的公式，不改那边的模块。
// 官方出处（`pinned-b11b274d`）逐行见 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/segB/rules-segB.md`。
// 样本名与官方样本无关（原创合成，`uiSamples.ts`）；这里只有「什么时候响、音高 / 音量 / 声像是多少」。
//
// `createSongSelectSounds(hub)` 收一个 `UiSoundHub`：生产里是全站单例 `uiSounds`，单测里是带假输出端与假时钟的 hub。

import type { UiSoundHub } from '../audio/ui/uiSoundHub.ts'
import type { UiSampleId } from '../audio/ui/uiSamples.ts'
import { SAMPLE_DEBOUNCE_MS, SFX_STEREO_STRENGTH } from '../audio/ui/uiSoundRules.ts'
import type { PanelKind } from './songSelectLayout.ts'

/** `BeatmapCarousel.cs:1161`：转盘声音高 = 1 + clamp(跨过的面板数 / 200, 0, 1)。 */
export function spinPitch(distancePanels: number): number {
  return 1 + Math.min(1, Math.max(0, distancePanels / 200))
}

/** `BeatmapCarousel.cs:1153` `visiblePanelCountBetweenItems`：ceil(|ΔY| / 集合面板高度)。两项的 Y 与面板高度用同一个单位。 */
export function panelCountBetween(yA: number, yB: number, panelHeight: number): number {
  return Math.ceil(Math.abs(yA - yB) / panelHeight)
}

/** `BeatmapCarousel.cs:726-747` `playActivationSound`：分组标题 / 集合面板 / 难度面板各一个样本。 */
export function activationSample(kind: PanelKind): UiSampleId {
  switch (kind) {
    case 'group':
      return 'carouselGroup'
    case 'set':
      return 'carouselExpand'
    default:
      return 'carouselDifficulty'
  }
}

export interface ModChange {
  readonly acronym: string
  readonly active: boolean
}

/**
 * `ModSelectPanel.cs:187-191,197-216`：每张 mod 卡片的 `Active` 一变就各自试响；它们共用一个时间戳，同一时刻只有第一张响。
 * 用户点的那张卡的 `Active` 先变（`Select()` 里先写自己），所以点击 / 热键触发时取被点的那个（`hint`）；没有提示（预设、全部取消等程序触发）取显示顺序里第一个变化的。
 */
export function pickModToggle(changed: readonly ModChange[], hint: string | null): ModChange | null {
  if (changed.length === 0) return null
  return changed.find((c) => c.acronym === hint) ?? changed[0]!
}

export interface ModColumnSound {
  readonly pitch: number
  readonly volume: number
  readonly pan: number
}

/**
 * `ModSelectOverlay.cs:524-529`：进场音随列序号（不含被过滤的列）变化——前 5 列里音高下降、音量升高：
 * progress = min(1, 序号 / 5)；音高 = 1.3 − progress × 0.3 + 随机[0, 0.1)；音量 = max(progress, 0.2)。声像由调用方按列的横向位置算（−1..1）。
 */
export function modColumnSound(columnNumber: number, pan: number, rng: () => number): ModColumnSound {
  const progress = Math.min(1, columnNumber / 5)
  return { pitch: 1.3 - progress * 0.3 + rng() * 0.1, volume: Math.max(progress, 0.2), pan }
}

/** `BeatmapLeaderboardWedge.cs:322,358`：首张卡 200 ms 之后播，之后每张 +30 ms（与卡片进场动画同步）。 */
export function swishDelayMs(index: number): number {
  return 200 + 30 * index
}

/** `BeatmapLeaderboardWedge.cs:350-351`：声像 −SFX_STEREO_STRENGTH / 2，音高 0.98 + 随机[0, 0.04)。 */
export function swishSound(rng: () => number): { pitch: number; pan: number } {
  return { pitch: 0.98 + rng() * 0.04, pan: -SFX_STEREO_STRENGTH / 2 }
}

/** `OsuSliderBar.cs:77-81`：音高 = 0.99 + 随机[0, 0.02) + 归一化值 × 0.2；归一化值是 0 或 1 时再降 0.5。 */
export function notchPitch(normalized: number, rng: () => number): number {
  const pitch = 0.99 + rng() * 0.02 + normalized * 0.2
  return normalized === 0 || normalized === 1 ? pitch - 0.5 : pitch
}

/** `ModSelectPanel.SAMPLE_PLAYBACK_DELAY`（`ModSelectPanel.cs:49`）。 */
export const MOD_TOGGLE_DEBOUNCE_MS = 30
/** `OsuSliderBar.cs:66`：刻度音距上一次不超过 30 ms 不播。 */
export const NOTCH_DEBOUNCE_MS = 30

/** 一个滑条（一个端点）的刻度音：每个滑条自己的时间戳与上一次的值（官方 `lastSampleTime` / `lastSampleValue` 是滑条的字段）。 */
export interface NotchSampler {
  /** 用户改了值：`value` 是新值，`normalized` 是它在该滑条范围里的归一化位置（0..1）。 */
  change(value: number, normalized: number): void
}

export function createSongSelectSounds(hub: UiSoundHub) {
  /** `Carousel.cs:807-823`：遍历音自己的时间戳，`>=` 20 ms。 */
  const traversalGate = hub.gate(SAMPLE_DEBOUNCE_MS, true)

  return {
    /** E1：随机选择成功（有选中项）之后：转盘声（音高按跨过的面板数）加选中声。 */
    randomSpin(distancePanels: number): void {
      hub.play({ sample: 'carouselSpin', pitch: spinPitch(distancePanels), tag: 'carousel-spin' })
      hub.play({ sample: 'carouselRandom', tag: 'carousel-random-select' })
    },
    /** E2：随机没有可选。 */
    randomError(): void {
      hub.play({ sample: 'error', tag: 'random-error' })
    },
    /** E3：激活一个轮播面板，不节流（官方实际运行如此，见规则表）。 */
    activation(kind: PanelKind): void {
      hub.play({ sample: activationSample(kind), tag: `carousel-activate:${kind}` })
    },
    /** E4：键盘遍历。 */
    traversal(): void {
      if (traversalGate.attempt()) hub.play({ sample: 'carouselDifficulty', tag: 'carousel-traversal' })
    },
    /** E13：开始游玩确认音。 */
    confirmSelection(): void {
      hub.play({ sample: 'confirmSelection', tag: 'confirm-selection' })
    },
    /** E17：用户主动切换详情标签。 */
    tabSelect(): void {
      hub.play({ sample: 'select:tab', tag: 'details-tab-select' })
    },
    /** E14：mod 开关音，与悬停音共用全局时间戳，`>=` 30 ms。 */
    modToggle(active: boolean): void {
      if (!hub.useHoverStamp(MOD_TOGGLE_DEBOUNCE_MS, true)) return
      hub.play({ sample: active ? 'checkOn' : 'checkOff', tag: 'mod-toggle' })
    },
    /** E15：Mods 浮层某一列进场的音。`delayMs` 只记进触发日志的延迟字段，调用方在该列进场的时刻调用。 */
    modColumn(options: { columnNumber: number; delayMs: number; pan: number }): void {
      const s = modColumnSound(options.columnNumber, options.pan, () => hub.random())
      hub.play({ sample: 'modColumnPopIn', pitch: s.pitch, volume: s.volume, pan: s.pan, delayMs: options.delayMs, tag: `mod-column:${options.columnNumber}` })
    },
    /** Mods 浮层收起专属样本（弹出没有样本）。 */
    modOverlayPopOut(): void {
      hub.play({ sample: 'modOverlayPopOut', tag: 'mod-overlay-pop-out' })
    },
    /** 选歌页 Options 弹层（官方 `OsuPopover`）弹出 / 收起。 */
    popoverOpen(): void {
      hub.play({ sample: 'overlayPopIn', tag: 'options-popover-open' })
    },
    popoverClose(): void {
      hub.play({ sample: 'overlayPopOut', tag: 'options-popover-close' })
    },
    /** E5：排行榜一张卡的 swish（调用方在该卡进场的时刻调用）。 */
    leaderboardSwish(): void {
      const s = swishSound(() => hub.random())
      hub.play({ sample: 'leaderboardSwish', pitch: s.pitch, pan: s.pan, tag: 'leaderboard-swish' })
    },
    /** C2 / C3：开关与复选框的开 / 关音，不节流。 */
    checkToggle(active: boolean, tag = 'check-toggle'): void {
      hub.play({ sample: active ? 'checkOn' : 'checkOff', tag })
    },
    /** C4：一个滑条端点的刻度音采样器。 */
    notchSampler(tag = 'notch-tick'): NotchSampler {
      const gate = hub.gate(NOTCH_DEBOUNCE_MS, false)
      let lastValue = 0
      return {
        change(value, normalized) {
          if (value === lastValue) return
          if (!gate.attempt()) return
          lastValue = value
          hub.play({ sample: 'notchTick', pitch: notchPitch(normalized, () => hub.random()), tag })
        },
      }
    },
  }
}

export type SongSelectSounds = ReturnType<typeof createSongSelectSounds>
