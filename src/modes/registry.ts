// `ModeRuleset`/`ModeRenderer` 的唯一构造点，镜像 `src/difficulty/registry.ts` 的既有写法：
// `mode → 具体实现`。游玩屏只应该从这里拿实例，不直接 `new`/import 任何模式子类。

import type { Container } from 'pixi.js'
import type { RulesetId } from '../beatmap/types.ts'
import { OsuRuleset } from './osu/OsuRuleset.ts'
import { OsuPlayfieldRenderer } from './osu/OsuPlayfieldRenderer.ts'
import type { ModeRuleset } from './types.ts'
import type { ModeRenderer } from '../engine/ModeRenderer.ts'

/** 唯一构造点：其它模式（taiko/catch/mania）落地后在这里补分支，不在别处 `new` 具体实现。 */
export function createModeRuleset(mode: RulesetId): ModeRuleset {
  switch (mode) {
    case 'osu':
      return new OsuRuleset()
    default:
      throw new Error(`no ModeRuleset registered for mode "${mode}" yet`)
  }
}

/** 渲染器的唯一构造点，与 `createModeRuleset` 成对——两者必须传入相同的 `mode`，游玩屏不需要
 *  也不应该自己判断"这个渲染器认不认识那个 ruleset"。 */
export async function createModeRenderer(mode: RulesetId, stage: Container, initialWidth: number, initialHeight: number): Promise<ModeRenderer> {
  switch (mode) {
    case 'osu':
      return OsuPlayfieldRenderer.create(stage, initialWidth, initialHeight)
    default:
      throw new Error(`no ModeRenderer registered for mode "${mode}" yet`)
  }
}
