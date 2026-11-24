// 301：全局模式切换音（官方 `ToolbarRulesetSelector.cs:115-139`）：`Current.ValueChanged` 上播放；首次设值不播；换模式即播，自动切换（导入后、选中别的模式的谱面）同样播。
// 发声的回调由调用方注入（工具栏传入 `uiSounds.play`），这里不碰音频，单测可直接数次数。

import type { RulesetId } from '../beatmap/types.ts'
import { globalRuleset } from '../modes/globalRuleset.ts'
import { RULESET_SWITCH_SAMPLE_MS } from '../audio/ui/uiSamples.ts'

/** 换模式时压低音乐的余量（ms）：压低盖住整段切换音，样本放完才回到原音量。 */
export const RULESET_SWITCH_DUCK_MARGIN_MS = 40

/**
 * 换模式时压低音乐的时长（ms）：切换音样本的时长加余量，四个模式同一个值。
 * 官方的 500 / 750（`ToolbarRulesetSelector.cs:137-138`）是各模式自己的采样的时长（OnlineID 3 的 mania 采样更长），本仓只有一个样本，不照抄。
 */
export const RULESET_SWITCH_DUCK_MS = RULESET_SWITCH_SAMPLE_MS + RULESET_SWITCH_DUCK_MARGIN_MS

/** 订阅全局模式变化，每次变化调用一次 `onSwitch(新模式)`。订阅的瞬间取的是当前值，不调用。返回取消订阅函数。 */
export function subscribeRulesetSwitchSound(onSwitch: (next: RulesetId) => void): () => void {
  let primed = false
  return globalRuleset.subscribe((next) => {
    if (!primed) {
      primed = true
      return
    }
    onSwitch(next)
  })
}
