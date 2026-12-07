// #198：导入的旧版皮肤「对齐 lazer / 对齐 stable」开关（所有者裁定）。
//
// - 用户设置 `legacySkinFidelity`：`'lazer' | 'stable'`，缺省 `'stable'`，存在设置单例里（`SETTINGS_SCHEMA.legacySkinFidelity`），持久化走设置桥。
// - 派生值 `stableLegacyActive`：「当前皮肤是玩家导入的旧版皮肤」且「设置为 stable」。内置皮肤下恒为 false。
//   菜单光标、UI 音效、结算页、暂停与失败遮罩、开场倒数、评级徽章这些「只有 stable 才从旧皮肤读」的部件，各处只读这一个派生值，不自己拼条件。
// - `activeStableLegacyLayer()`：派生值为真时返回玩家导入的那一层（只查这一层，不落内置兜底，也不看谱面层），否则 `null`。
//   部件拿它查图、查音效；查不到就回退本仓原生的组件与音效。
//
// 「对齐 lazer」时这些部件保持本仓的 lazer 原生 UI；lazer 正式流程本来就读旧皮肤的部分（游玩元素等）不看这个开关。

import { readable, type Readable } from 'svelte/store'
import { SETTINGS_SCHEMA, type LegacySkinFidelity } from '../settings/schema.ts'
import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'
import { currentSkin, onSkinChanged } from './currentSkin.ts'
import type { LegacySkinLayer } from './import/LegacySkinLayer.ts'

export type { LegacySkinFidelity }

export const DEFAULT_LEGACY_SKIN_FIDELITY: LegacySkinFidelity = 'stable'

/** 读回来的值先过这里：旧版本、被改坏的值一律按缺省 stable。 */
export function readStoredFidelity(raw: unknown): LegacySkinFidelity {
  return raw === 'lazer' || raw === 'stable' ? raw : DEFAULT_LEGACY_SKIN_FIDELITY
}

/** 用户设置（只读订阅）。读的是设置单例，`setLegacySkinFidelity` 之后同步更新。 */
export const legacySkinFidelity: Readable<LegacySkinFidelity> = readable<LegacySkinFidelity>(DEFAULT_LEGACY_SKIN_FIDELITY, (set) => {
  set(readStoredFidelity(getSetting(SETTINGS_SCHEMA.legacySkinFidelity)))
  return subscribeSetting(SETTINGS_SCHEMA.legacySkinFidelity, (value) => set(readStoredFidelity(value)))
})

/** 改设置（设置页的开关调它）。即时生效；落盘由设置桥防抖写回。 */
export function setLegacySkinFidelity(value: LegacySkinFidelity): void {
  setSetting(SETTINGS_SCHEMA.legacySkinFidelity, value)
}

/** 派生值要的皮肤来源：玩家导入的旧版皮肤层（内置皮肤时 `null`），与「皮肤换了」的通知。 */
export interface FidelitySkinSource {
  userLegacyLayer(): LegacySkinLayer | null
  onSkinChanged(listener: () => void): () => void
}

export interface LegacyFidelity {
  /** 「当前皮肤是导入的旧皮肤」且「设置为 stable」。换皮肤、改设置都同步更新。 */
  readonly stableLegacyActive: Readable<boolean>
  /** 同一个值的同步读法（非 Svelte 代码、事件处理器里用）。 */
  isStableLegacyActive(): boolean
  /** 派生值为真时是玩家导入的那一层，否则 `null`。 */
  activeStableLegacyLayer(): LegacySkinLayer | null
}

/** 按注入的皮肤来源造一份。生产单例见下方；单测注入假来源。 */
export function createLegacyFidelity(source: FidelitySkinSource): LegacyFidelity {
  function activeStableLegacyLayer(): LegacySkinLayer | null {
    if (readStoredFidelity(getSetting(SETTINGS_SCHEMA.legacySkinFidelity)) !== 'stable') return null
    return source.userLegacyLayer()
  }
  function isStableLegacyActive(): boolean {
    return activeStableLegacyLayer() !== null
  }
  const stableLegacyActive = readable<boolean>(false, (set) => {
    const update = (): void => set(isStableLegacyActive())
    update()
    const offSetting = subscribeSetting(SETTINGS_SCHEMA.legacySkinFidelity, update)
    const offSkin = source.onSkinChanged(update)
    return () => {
      offSetting()
      offSkin()
    }
  })
  return { stableLegacyActive, isStableLegacyActive, activeStableLegacyLayer }
}

/** `currentSkin` 的玩家层：`legacyLayers()` 按「谱面层、玩家层」的顺序排，玩家层有的话总在最后（`ComposedSkin.legacyLayers`）。 */
function currentUserLegacyLayer(): LegacySkinLayer | null {
  if (!currentSkin.hasUserSkin()) return null
  const layers = currentSkin.legacyLayers()
  return layers.length > 0 ? layers[layers.length - 1] : null
}

const production = createLegacyFidelity({ userLegacyLayer: currentUserLegacyLayer, onSkinChanged })

export const stableLegacyActive = production.stableLegacyActive
export const isStableLegacyActive = production.isStableLegacyActive
export const activeStableLegacyLayer = production.activeStableLegacyLayer
