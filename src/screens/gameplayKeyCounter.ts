// 25e：把 ruleset 输入通知（`RulesetInputEvent.action`，各模式自己的动作值）换成按键计数器的动作 id。
// 计数器的行 id 见 `Gameplay.svelte` 的 `keyCounterActionIds`：osu `leftButton`/`rightButton`（对应 ruleset 的 `primary`/`secondary`，
// `InputCapture.ts` 头注释）、taiko 与 catch 的动作名原样、mania `key${列号}`。
// 返回 `null` = 这次通知指不出是哪个键（osu 没带动作的按下：自动挡旧帧、旧回放、理论上的多键同时新激活），计数器不记。

import type { PlayModeId } from '../modes/playMode.ts' // #160: arcade actions are strings and take the default branch
import type { RulesetInputEvent } from '../modes/types.ts'
import type { KeyCounterStore } from '../settings/keyCounterStore.ts'

export function keyCounterActionIdFor(mode: PlayModeId, action: unknown): string | null {
  switch (mode) {
    case 'osu':
      return action === 'primary' ? 'leftButton' : action === 'secondary' ? 'rightButton' : null
    case 'mania':
      return typeof action === 'number' ? `key${action}` : null
    default:
      return typeof action === 'string' ? action : null
  }
}

/** osu 的两个计数器行。 */
const OSU_BUTTON_IDS = ['leftButton', 'rightButton'] as const

/**
 * 25e / 48l：一次 ruleset 输入通知喂进按键计数器（`Gameplay.svelte` 的 `handleRulesetInput` 转调）。按下与松开都带通知里的谱面时刻，
 * 回放往回 seek 时计数器按它撤回（`KeyCounterStore.rewindTo`）。
 *   - 松开总是施加；osu 的合并松开（`kind: 'up'`，不指明动作）只在左右键都已松开时才发（`InputCapture.ts` 的 `activeClickActions.size === 0`、
 *     自动挡每一下之后的松开帧），所以两个键都松开——此前它指不出键，计数器的按下态会一直亮着。
 *   - 按下只在 `countPress` 为真时计（实况的暂停门由调用方给）。
 */
export function feedKeyCounter(store: Pick<KeyCounterStore, 'press' | 'release'>, mode: PlayModeId, event: RulesetInputEvent, countPress: boolean): void {
  if (event.type === 'release') {
    if (mode === 'osu' && event.action === undefined) {
      for (const id of OSU_BUTTON_IDS) store.release(id, event.timeMs)
      return
    }
    const id = keyCounterActionIdFor(mode, event.action)
    if (id !== null) store.release(id, event.timeMs)
    return
  }
  if (!countPress) return
  const id = keyCounterActionIdFor(mode, event.action)
  if (id !== null) store.press(id, event.timeMs)
}
