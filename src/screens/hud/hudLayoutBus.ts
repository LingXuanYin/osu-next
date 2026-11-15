// 39i：主 HUD 把「这一局用不用旧版容器」告诉别处。排行榜（40 号票的组件）由游玩屏建、经 `children` 放进 `ArgonHud` 的主件层（48j），
// 位置却由主 HUD 的布局决定（旧版容器里的排行榜，`LegacySkin.cs:409-414` 与各玩法变换器；47x：默认 Argon 下按玩法），所以两边经这一个小仓共享。
// `ArgonHud` 挂载时写（在渲染排行榜之前）、卸载时清；排行榜只读。

import { writable } from 'svelte/store'
import type { HudMode } from './hudLayout.ts'

export interface HudLayoutState {
  readonly mode: HudMode
  /** 主 HUD 用旧版皮肤的默认容器（`HudSkinPlan.legacyLayout`）。 */
  readonly legacyLayout: boolean
  /** 玩法的旧版容器被提供（`HudSkinPlan.rulesetProvided`）。 */
  readonly rulesetProvided: boolean
  /** 旧版连击那一行的高（官方 `combo.DrawHeight`，官方单位）；连击是内置外观或还没装好时为 null。 */
  readonly comboHeight: number | null
  /** 旧版连击的素材还在装：osu / taiko 的排行榜位置要等它。 */
  readonly comboPending: boolean
}

export const hudLayoutState = writable<HudLayoutState | null>(null)
