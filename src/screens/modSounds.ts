// 44 段 C：Mods 定制区与预设列的界面音效公式（纯函数 / 小状态机，不碰 DOM 与 Web Audio；接线在 `modSoundActions.ts` 与各 `.svelte`）。
// 行特有的公式放在接线这一段自己的文件里，不改 `src/audio/ui/` 的已有文件（段 A 的模块只给通用入口）。
// 出处（`pinned-b11b274d`，行号开工时回源核过）：
//   · 滑条刻度音：`osu.Game/Graphics/UserInterface/OsuSliderBar.cs:61-84`（`playSample`）。
//   · 拖动之后不再点击：framework `osu.Framework/Input/MouseButtonEventManager.cs:58,92`（`ClickDragDistance = 10`）。
//   · 预设卡的开 / 关音：`osu.Game/Overlays/Mods/ModSelectPanel.cs:187-191,197-215`（`playStateChangeSamples`）。

import { enoughTimePassed } from '../audio/ui/uiSoundRules.ts'

/** `OsuSliderBar.playSample`：`Clock.CurrentTime - lastSampleTime <= 30` 就不播（严格 `>` 才播，`:66`）。 */
export const NOTCH_TICK_DEBOUNCE_MS = 30
/** 框架 `MouseButtonEventManager.ClickDragDistance`（`:58`）：按下之后移动超过它就是拖动。 */
export const CLICK_DRAG_DISTANCE_PX = 10

/** `OsuSliderBar.cs:77-81`：音高 = 0.99 + 随机[0, 0.02) + 归一化值 × 0.2；归一化值是 0 或 1 时再降 0.5（「intentionally pitched down, even when hitting max」）。 */
export function notchTickPitch(normalized: number, rng: () => number): number {
  const pitch = 0.99 + rng() * 0.02 + normalized * 0.2
  return normalized === 0 || normalized === 1 ? pitch - 0.5 : pitch
}

/**
 * 一根滑条自己的刻度音状态（官方 `lastSampleTime` / `lastSampleValue`，每个滑条各一份）。
 * 官方两个跳过条件各自在更新状态之前返回：时间不够不更新值，值相同不更新时间。`lastSampleValue` 起始是类型缺省值 0（`default(T)`），
 * 所以第一次就把值改成 0 也不响。
 */
export class NotchTicker {
  #lastValue = 0
  #lastTimeMs: number | null = null

  /** 返回要播的音高；这一次不响返回 `null`。 */
  attempt(value: number, normalized: number, nowMs: number, rng: () => number): number | null {
    if (!enoughTimePassed(this.#lastTimeMs, nowMs, NOTCH_TICK_DEBOUNCE_MS, false)) return null
    if (value === this.#lastValue) return null
    this.#lastValue = value
    this.#lastTimeMs = nowMs
    return notchTickPitch(normalized, rng)
  }
}

/** 移动距离 > 10 px 算拖动，拖动之后控件收不到点击（`HoverClickSounds` 的 `DragBlocksClick` 取 `Drawable` 缺省 true）。 */
export function clickBlockedByDrag(distancePx: number): boolean {
  return distancePx > CLICK_DRAG_DISTANCE_PX
}

/**
 * 预设卡的 `Active` 变化该响什么（官方每张卡各自 `playStateChangeSamples`）：新出现的卡 `Active` 从 false 起算（卡在载入时才算出 Active），
 * 值变了才响，亮起响开音、熄灭响关音；不在场（被搜索词过滤掉，官方 `!IsPresent`）的卡不响；被删掉的卡不响。节流（30 ms、共用悬停时间戳）在调用处按声音逐个判。
 */
export function presetStateSounds(prev: ReadonlyMap<string, boolean>, next: ReadonlyMap<string, boolean>, present: (id: string) => boolean): Array<'checkOn' | 'checkOff'> {
  const out: Array<'checkOn' | 'checkOff'> = []
  for (const [id, active] of next) {
    if ((prev.get(id) ?? false) === active) continue
    if (!present(id)) continue
    out.push(active ? 'checkOn' : 'checkOff')
  }
  return out
}
