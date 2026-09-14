// 28b-fix 号：`SamplePlayer.setAlwaysPlayFirstComboBreak`/`setPanLevel` 落到设置——两个方法此前
// 零调用（票面第 5 条）。纯胶水层，不碰 DOM/Svelte，方便脱离组件单测（`node --test`）；真正的
// "进屏读一次 + 订阅"由 `Gameplay.svelte`（本票拥有）的 `onMount`/清理函数调用，遵循
// `src/settings/store.ts` 头注释"订阅前先 `getSetting` 读一遍当前值"的既有约定。
//
// 为什么挂在 `Gameplay.svelte` 而不是"应用启动壳层"（`schema.ts` 对 `bridge:'singleton'` 键的
// 一般性约定）：`samplePlayer` 单例产生声音的唯一场景就是游玩中——这两个设置在游玩屏之外没有任何
// 可观察效果，挂在这里等价于挂在启动壳层，但不需要碰 `App.svelte`（38 号票第三修复轮当前独占,
// CLAUDE.md 并发锁）。

import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting, subscribeSetting } from '../settings/store.ts'

/** `SamplePlayer` 真正被这个模块用到的那一小片形状——测试可以传一个假实现，不需要真的
 *  `new SamplePlayer()`。 */
export interface HitSoundSettingsTarget {
  setAlwaysPlayFirstComboBreak(enabled: boolean): void
  setPanLevel(level: number): void
}

/** 进屏读一遍当前设置灌入 `target` + 订阅后续变更。返回取消订阅函数——组件卸载时必须调用，
 *  否则每次重新挂载 `Gameplay.svelte` 都会在全局设置单例上多攒一个指向已卸载实例的监听器
 *  （`target` 虽然是同一个 `samplePlayer` 单例、调用本身无害，但监听器只增不减仍然是内存泄漏）。 */
export function applyHitSoundSettings(target: HitSoundSettingsTarget): () => void {
  target.setAlwaysPlayFirstComboBreak(getSetting(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak))
  target.setPanLevel(getSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel))

  const unsubscribeCombo = subscribeSetting(SETTINGS_SCHEMA.alwaysPlayFirstComboBreak, (enabled) => target.setAlwaysPlayFirstComboBreak(enabled))
  const unsubscribePan = subscribeSetting(SETTINGS_SCHEMA.hitSoundPositionalLevel, (level) => target.setPanLevel(level))

  return () => {
    unsubscribeCombo()
    unsubscribePan()
  }
}
