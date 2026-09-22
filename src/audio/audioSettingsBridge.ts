// 32b 号票：音量三档 / 失焦淡出 / 滚轮锁音量——`schema.ts` 头注释"bridge: 'singleton'"模式的
// 落地：应用启动壳层（`App.svelte`）调用一次 `startAudioSettingsBridge()`，此后设置变更与
// 窗口焦点变化都会自动灌进 `audioManager`，不需要任何屏幕自己订阅。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，逐行核对）：
//   `osu.Game/OsuGame.cs:457`：`Audio.AddAdjustment(AdjustableProperty.Volume, inactiveVolumeFade)`——
//     失焦时给**总音量**（`AdjustableProperty.Volume` = framework `AudioManager.Volume`，对应
//     本仓的 `master` 总线）叠一个可撤销的调整因子，不是分别调 track/sample 两条子总线。
//   `osu.Game/OsuGame.cs:210`/`osu.Game/Configuration/OsuConfigManager.cs:103`：
//     `VolumeInactive` 的 `SetDefault` 默认 `0.25`（本仓 `schema.ts` 的 `volumeInactive` 同默认值，
//     已在该文件头注释核对过）。
//   `updateActiveState`（`OsuGame.cs`，`IsActive.BindValueChanged` 触发）：`IsActive` 由 framework
//     窗口的 focus/visibility 决定——本仓用 `document.hasFocus()` + `visibilitychange`/`focus`/
//     `blur` 事件近似同一信号（Web 没有 framework 那层 `GameHost.IsActive`）。
//
// 失焦淡出只乘在 master 上：`effectiveMaster = masterSetting * (isActive ? 1 : volumeInactive)`，
// music/effect 两条子总线直接用设置值——与官方"总量调整叠在总线上、子总线相对总线的比例不变"
// 同一形状（Web Audio 的 masterGain 是 musicGain/effectGain 的共同父节点，天然满足这个乘法关系，
// 不需要在这里对 music/effect 分别打折）。

import { audioManager } from './AudioManager.ts'
import { getSetting, subscribeSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

export interface AudioSettingsBridgeHandle {
  detach(): void
}

/** 纯函数版本，供单测直接核对"失焦淡出的目标值"（票面验收第 2 条），不需要拉起真实
 *  `AudioContext`/`document`。`isActive` 为假时目标值是 `masterSetting * volumeInactive`——
 *  官方 `Audio.AddAdjustment(Volume, inactiveVolumeFade)` 同一形状：一个乘法调整叠在总音量上，
 *  见本文件头注释出处。 */
export function computeEffectiveMaster(masterSetting: number, inactiveFactor: number, isActive: boolean): number {
  return isActive ? masterSetting : masterSetting * inactiveFactor
}

/** 只应该被 `App.svelte`（壳层）调用一次。重复调用会挂多份监听——不做单例守卫是刻意的：
 *  测试需要能在隔离环境里反复 `startAudioSettingsBridge()`/`detach()`，守卫会让测试之间的清理
 *  互相干扰（同 `AudioManager` 类头注释"类本身也导出"的理由）。 */
export function startAudioSettingsBridge(): AudioSettingsBridgeHandle {
  let masterSetting = getSetting(SETTINGS_SCHEMA.volumeMaster)
  let inactiveFactor = getSetting(SETTINGS_SCHEMA.volumeInactive)
  let isActive = typeof document === 'undefined' || document.hasFocus()

  function applyMaster(): void {
    audioManager.setVolumes({ master: computeEffectiveMaster(masterSetting, inactiveFactor, isActive) })
  }

  applyMaster()
  audioManager.setVolumes({ music: getSetting(SETTINGS_SCHEMA.volumeMusic), effect: getSetting(SETTINGS_SCHEMA.volumeEffect) })

  const unsubMaster = subscribeSetting(SETTINGS_SCHEMA.volumeMaster, (v) => {
    masterSetting = v
    applyMaster()
  })
  const unsubMusic = subscribeSetting(SETTINGS_SCHEMA.volumeMusic, (v) => audioManager.setVolumes({ music: v }))
  const unsubEffect = subscribeSetting(SETTINGS_SCHEMA.volumeEffect, (v) => audioManager.setVolumes({ effect: v }))
  const unsubInactive = subscribeSetting(SETTINGS_SCHEMA.volumeInactive, (v) => {
    inactiveFactor = v
    applyMaster()
  })

  function onFocusChange(): void {
    const next = typeof document === 'undefined' || document.hasFocus()
    if (next === isActive) return
    isActive = next
    applyMaster()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocusChange)
    window.addEventListener('blur', onFocusChange)
    document.addEventListener('visibilitychange', onFocusChange)
  }

  return {
    detach(): void {
      unsubMaster()
      unsubMusic()
      unsubEffect()
      unsubInactive()
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocusChange)
        window.removeEventListener('blur', onFocusChange)
        document.removeEventListener('visibilitychange', onFocusChange)
      }
    },
  }
}
