// 25e：把 ruleset 输入通知（`RulesetInputEvent.action`，各模式自己的动作值）换成按键计数器的动作 id。
// 计数器的行 id 见 `Gameplay.svelte` 的 `keyCounterActionIds`：osu `leftButton`/`rightButton`（对应 ruleset 的 `primary`/`secondary`，
// `InputCapture.ts` 头注释）、taiko 与 catch 的动作名原样、mania `key${列号}`。
// 返回 `null` = 这次通知指不出是哪个键（osu 没带动作的按下：自动挡旧帧、旧回放、理论上的多键同时新激活），计数器不记。

import type { RulesetId } from '../beatmap/types.ts'

export function keyCounterActionIdFor(mode: RulesetId, action: unknown): string | null {
  switch (mode) {
    case 'osu':
      return action === 'primary' ? 'leftButton' : action === 'secondary' ? 'rightButton' : null
    case 'mania':
      return typeof action === 'number' ? `key${action}` : null
    default:
      return typeof action === 'string' ? action : null
  }
}
