// Autoplay 生成的唯一分发点——镜像 `src/modes/registry.ts` 的写法：`mode → 具体生成器`。
//
// **调用方（`Gameplay.svelte`）只应该认识这一个函数，不直接 import 任何具体模式的生成器**——
// 这条不变量与 16 号票"游玩屏不认识任何具体模式"同源：把 `switch` 收在这里，是本模块（`src/
// replay/`）唯一需要向下转型成具体 `ModeRuleset` 子类型的地方。`ruleset` 参数类型仍然是
// `ModeRuleset` 接口，向下转型只发生在这个函数内部，调用方不需要也不应该知道。

import { isArcadeMode, type PlayModeId } from '../../modes/playMode.ts'
import { arcadeAutoplayFrames } from '../../arcade/registry.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import type { OsuRuleset } from '../../modes/osu/OsuRuleset.ts'
import type { TaikoRuleset } from '../../modes/taiko/TaikoRuleset.ts'
import type { CatchRuleset } from '../../modes/catch/CatchRuleset.ts'
import type { ManiaRuleset } from '../../modes/mania/ManiaRuleset.ts'
import { generateOsuAutoplayFrames } from './osu.ts'
import { generateTaikoAutoplayFrames } from './taiko.ts'
import { generateCatchAutoplayFrames } from './catch.ts'
import { generateManiaAutoplayFrames } from './mania.ts'
import type { ReplayFrame } from '../types.ts'

/** `ruleset` 必须已经 `loadBeatmap()` 过，且必须是 `mode` 对应的具体实现——与
 *  `createModeRuleset(mode)` 的产出配对，调用方（`Gameplay.svelte`）本来就是这么用的
 *  （先 `createModeRuleset(mode)` 再 `loadBeatmap()`），这里不重复校验运行期类型。
 *  `rateAt`：谱面时刻上的 mod 速率（不含用户倍速），不传就是 1。官方只有 osu! 的生成器读它（`OsuAutoGeneratorBase.cs:58-73`），这里也只交给 osu!。 */
export function generateAutoplayFrames(mode: PlayModeId, ruleset: ModeRuleset, rateAt: (trackTimeMs: number) => number = () => 1): ReplayFrame[] {
  // #160：街机模式先分派给街机注册表；官方模式照旧走下面的穷举。
  if (isArcadeMode(mode)) return arcadeAutoplayFrames(mode, ruleset)
  switch (mode) {
    case 'osu':
      return generateOsuAutoplayFrames(ruleset as OsuRuleset, rateAt)
    case 'taiko':
      return generateTaikoAutoplayFrames(ruleset as TaikoRuleset)
    case 'catch':
      return generateCatchAutoplayFrames(ruleset as CatchRuleset)
    case 'mania':
      return generateManiaAutoplayFrames(ruleset as ManiaRuleset)
    default: {
      const _exhaustive: never = mode
      throw new Error(`no autoplay generator registered for mode "${String(_exhaustive)}"`)
    }
  }
}
