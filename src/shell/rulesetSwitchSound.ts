// 301：全局模式切换音（官方 `ToolbarRulesetSelector.cs:115-139`）：`Current.ValueChanged` 上播放；首次设值不播；换模式即播，自动切换（导入后、选中别的模式的谱面）同样播。
// 发声的回调由调用方注入（工具栏传入 `uiSounds.play`），这里不碰音频，单测可直接数次数。

import type { PlayModeId } from '../modes/playMode.ts'
import { playMode } from '../arcade/shell/playModeStore.ts'
import { RULESET_SWITCH_SAMPLE_MS } from '../audio/ui/uiSamples.ts'

/** 换模式时压低音乐的余量（ms）：压低盖住整段切换音，样本放完才回到原音量。 */
export const RULESET_SWITCH_DUCK_MARGIN_MS = 40

/**
 * 换模式时压低音乐的时长（ms）：切换音样本的时长加余量，四个模式同一个值。
 * 官方（`ToolbarRulesetSelector.cs:136-138`）播完采样后调用 `DuckMomentarily(unduckDelay, DuckDuration = 0)`，`unduckDelay` 是压低后保持的时长：
 * mania（OnlineID 3）750、其余 500，与采样时长无关。本仓只有一个样本，保持时长取样本时长加余量，不照抄 500 / 750。
 */
export const RULESET_SWITCH_DUCK_MS = RULESET_SWITCH_SAMPLE_MS + RULESET_SWITCH_DUCK_MARGIN_MS

/** 订阅全局模式变化，每次变化调用一次 `onSwitch(新模式)`。订阅的瞬间取的是当前值，不调用。返回取消订阅函数。
 *  #160: subscribes to `playMode` (the official ruleset or the arcade mode on top of it), so switching into, out of and
 *  between arcade modes sounds too. */
export function subscribeRulesetSwitchSound(onSwitch: (next: PlayModeId) => void): () => void {
  let primed = false
  return playMode.subscribe((next) => {
    if (!primed) {
      primed = true
      return
    }
    onSwitch(next)
  })
}
