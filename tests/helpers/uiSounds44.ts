import type { Page } from '@playwright/test'

// 44：界面音效触发计数的端到端读法（段 B–E 都用它）。读的是页面里的只读钩子 `window.__owUiSounds()`（`src/audio/ui/uiSounds.ts`）：
// 它记的是「被要求播放」的每一次触发，不是真的出了声——断言触发条件与计数，不测音质。`audible` 标出这次有没有真的交给音频输出
// （effect 音量为 0、音频上下文没在运行时为假），`startedCount` 是 `audible` 为真的次数。

export interface UiSoundEvent {
  readonly seq: number
  /** `playStop`：一次性音被调用方停掉（47a），带起播那次的样本与来源标记。 */
  readonly kind: 'play' | 'playStop' | 'loopStart' | 'loopGain' | 'loopStop'
  /** 样本 id（本项目自己的语义名，如 `hover:default`、`select:dialogOk`、`error`、`cursorTap`）。 */
  readonly sample: string
  /** 播放速率倍率（官方 `Frequency`）。 */
  readonly pitch: number
  readonly volume: number
  readonly pan: number
  readonly delayMs: number
  /** 触发来源标记：接线处传的 `tag`，缺省空串。 */
  readonly tag: string
  /** 触发那一刻的 `performance.now()`。 */
  readonly atMs: number
  readonly audible: boolean
}

export interface UiSoundsReading {
  readonly events: readonly UiSoundEvent[]
  readonly startedCount: number
  readonly hoverStampMs: number | null
}

type HookWindow = { __owUiSounds?: () => UiSoundsReading; __owUiSoundsClear?: () => void }

/** 读当前触发日志（钩子不存在时抛错，说明页面还没加载应用）。 */
export async function readUiSounds(page: Page): Promise<UiSoundsReading> {
  return page.evaluate(() => {
    const hook = (window as unknown as HookWindow).__owUiSounds
    if (!hook) throw new Error('window.__owUiSounds 不存在：页面还没加载应用，或界面音效层没被引入')
    return hook()
  })
}

/** 清空触发日志与 started 计数（每个动作之前清一次，断言才只看这个动作引起的触发）。 */
export async function clearUiSounds(page: Page): Promise<void> {
  await page.evaluate(() => {
    const clear = (window as unknown as HookWindow).__owUiSoundsClear
    if (!clear) throw new Error('window.__owUiSoundsClear 不存在')
    clear()
  })
}

/** 只留 `play` 事件（一次性触发），可按样本 id 过滤。 */
export function playsOf(events: readonly UiSoundEvent[], sample?: string): UiSoundEvent[] {
  return events.filter((e) => e.kind === 'play' && (sample === undefined || e.sample === sample))
}

/** 按触发来源标记过滤。 */
export function byTag(events: readonly UiSoundEvent[], tag: string): UiSoundEvent[] {
  return events.filter((e) => e.tag === tag)
}

/** 等到日志里至少有 n 条符合谓词的事件，超时抛错并带上当时的日志；返回符合的事件。 */
export async function waitForUiSounds(
  page: Page,
  predicate: (e: UiSoundEvent) => boolean,
  n = 1,
  timeoutMs = 3000,
): Promise<UiSoundEvent[]> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const { events } = await readUiSounds(page)
    const hit = events.filter(predicate)
    if (hit.length >= n) return hit
    if (Date.now() > deadline) throw new Error(`等不到 ${n} 条符合的界面音效触发；当前日志：${JSON.stringify(events)}`)
    await page.waitForTimeout(25)
  }
}

/** 「这段时间里一条都没有」：先等一小会儿让该来的来，再读日志。返回符合谓词的事件（期望为空数组）。 */
export async function uiSoundsAfterSettle(page: Page, predicate: (e: UiSoundEvent) => boolean = () => true, settleMs = 150): Promise<UiSoundEvent[]> {
  await page.waitForTimeout(settleMs)
  return (await readUiSounds(page)).events.filter(predicate)
}
