// #198：结算页与评级徽章读的「此刻该用哪一层旧皮肤」。值 = `activeStableLegacyLayer()`（`src/skin/legacyFidelity.ts`，条件只在那里拼），
// 不是 stable 或不是导入的皮肤时为 `null`。`stableLegacyActive` 变了、或者换了一套导入的皮肤（派生值仍为真、但层换了）都会重算。

import { readable, type Readable } from 'svelte/store'
import { onSkinChanged } from '../../../skin/currentSkin.ts'
import { activeStableLegacyLayer, stableLegacyActive } from '../../../skin/legacyFidelity.ts'
import type { LegacySkinLayer } from '../../../skin/import/LegacySkinLayer.ts'

export const stableLegacyLayer: Readable<LegacySkinLayer | null> = readable<LegacySkinLayer | null>(null, (set) => {
  const update = (): void => set(activeStableLegacyLayer())
  const offActive = stableLegacyActive.subscribe(update)
  const offSkin = onSkinChanged(update)
  return () => {
    offActive()
    offSkin()
  }
})
