// 107：HUD 的皮肤计划（`planHudSkin`）与旧版素材套件（`loadLegacyHudKit`）随「谱面皮肤」「谱面颜色」两个开关换层（48u 的两段式换层，HUD 是参与方，order 1）。
//
// 官方：`HUDOverlay` 挂在 `rulesetSkinProvider` 之下（`Player.cs:363-366`、`:484`），开关一变 `BeatmapSkinProvidingContainer` 触发 `SourceChanged`（`:44-46`），HUD 的皮肤化元素重新取图。
// 浏览器解码图片是异步的，所以分两段（已知偏离，见 `currentSkin.ts` 的 `SkinSwapParticipant`）：prepare 按目标开关下的皮肤快照算好计划并装好素材，期间 HUD 继续画旧的；
// commit 在同一个同步段里把整份（计划与套件成对，不会半新半旧）交给 HUD，与纹理桥、渲染器同一帧换上。

import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import type { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import type { HudMode } from './hudLayout.ts'
import { planHudSkin, type HudSkinPlan } from './hudSkinPlan.ts'
import { loadLegacyHudKit, type LegacyHudKit } from './legacyHudKit.ts'

export const NO_HUD_KIT: LegacyHudKit = { score: null, combo: null, health: null, keys: null }

export type HudPlan = HudSkinPlan<LegacySkinLayer>

export interface HudSkinState {
  readonly plan: HudPlan
  readonly kit: LegacyHudKit
}

/** 计划里有没有旧版件：有才要装素材套件。 */
export function planNeedsLegacyKit(plan: HudPlan): boolean {
  return plan.health.family === 'legacy' || plan.score.family === 'legacy' || plan.accuracy.family === 'legacy' || plan.combo.family === 'legacy' || plan.keyCounter.family === 'legacy'
}

/** 按计划装旧版素材套件。不抛：装不开就按「皮肤没给全」处理，各件回落内置外观。 */
export async function loadHudKitFor(skin: ComposedSkin, plan: HudPlan): Promise<LegacyHudKit> {
  if (!planNeedsLegacyKit(plan)) return NO_HUD_KIT
  try {
    return await loadLegacyHudKit(skin, {
      score: plan.score.family === 'legacy' || plan.accuracy.family === 'legacy',
      combo: plan.combo.family === 'legacy',
      health: plan.health.family === 'legacy' ? plan.healthLayer : null,
      keys: plan.keyCounter.family === 'legacy',
    })
  } catch {
    return NO_HUD_KIT
  }
}

/** 按一份皮肤（快照）算整份 HUD 皮肤状态：计划与素材套件。 */
export async function loadHudSkinState(skin: ComposedSkin, mode: HudMode): Promise<HudSkinState> {
  const plan = planHudSkin(skin, mode)
  return { plan, kit: await loadHudKitFor(skin, plan) }
}

export interface HudSkinSwap {
  /** 换层的预载：按 `staged` 算好并存下。装载抛错就让它抛（`registerSkinSwapParticipant` 的调用方只记告警、不拦提交），这一件保持旧外观。 */
  prepare(staged: ComposedSkin): Promise<void>
  /** 提交：取走为 `staged` 预载的状态（只能取一次）；没有预载好的返回 null（HUD 保持旧的）。 */
  take(staged: ComposedSkin): HudSkinState | null
  /** 这一轮作废：丢掉为 `staged` 预载的东西。 */
  abort(staged: ComposedSkin): void
}

export function createHudSkinSwap(mode: HudMode, load: (skin: ComposedSkin, mode: HudMode) => Promise<HudSkinState> = loadHudSkinState): HudSkinSwap {
  const prepared = new Map<ComposedSkin, HudSkinState>()
  return {
    async prepare(staged) {
      prepared.set(staged, await load(staged, mode))
    },
    take(staged) {
      const state = prepared.get(staged) ?? null
      prepared.delete(staged)
      return state
    },
    abort(staged) {
      prepared.delete(staged)
    },
  }
}
