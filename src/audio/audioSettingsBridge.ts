// 32b 号票：音量三档 / 失焦淡出 / 滚轮锁音量——`schema.ts` 头注释"bridge: 'singleton'"模式的
// 落地：应用启动壳层（`App.svelte`）调用一次 `startAudioSettingsBridge()`，此后设置变更与
// 窗口焦点变化都会自动灌进 `audioManager`，不需要任何屏幕自己订阅。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，修复轮 3 已用 `git show` 重新核实真实行号）：
//   `osu.Game/OsuGame.cs` `updateActiveState(bool isActive)`（"Inactive audio dimming" 区域，
//     方法本体约在 1690-1696 行）：
//       if (isActive) this.TransformBindableTo(inactiveVolumeFade, 1, 400, Easing.OutQuint);
//       else this.TransformBindableTo(inactiveVolumeFade, LocalConfig.Get<double>(OsuSetting.VolumeInactive), 4000, Easing.OutQuint);
//     ⇒ **失焦是 4000ms、回焦是 400ms，且都是 OutQuint 缓动，不是瞬时/线性**——这是本轮修复的核心
//     （F1）：修复轮 2 的实现走 `AudioManager.setTargetAtTime(v, now, 0.01)`（该常量注释原话
//     "10ms 听感上是瞬时的"），完全没有体现这两个时长与缓动，玩家 Alt-Tab 音量会瞬间掉到 25%。
//   `osu.Game/OsuGame.cs:1690` 前后的字段 `inactiveVolumeFade`：`this` 是 `OsuGame`（`Component`），
//     `AddAdjustment(AdjustableProperty.Volume, inactiveVolumeFade)` 把它接到 framework 的总音量
//     调整链上——对应本仓的 `master` 总线，不分别调 track/sample 两条子总线。
//   `osu.Game/Configuration/OsuConfigManager.cs:103`：`VolumeInactive` 的 `SetDefault` 默认 `0.25`
//     （本仓 `schema.ts` 的 `volumeInactive` 同默认值）。
//   `IsActive`（framework `GameHost.IsActive`）：Web 没有这一层，用 `document.hasFocus()` +
//     `visibilitychange`/`focus`/`blur` 事件近似同一信号。
//
// 失焦淡出只乘在 master 上：`effectiveMaster = masterSetting * (isActive ? 1 : volumeInactive)`，
// music/effect 两条子总线直接用设置值——与官方"总量调整叠在总线上、子总线相对总线的比例不变"
// 同一形状。**缓动本身**（本轮新增）：Web Audio 的 `setTargetAtTime` 是指数趋近，画不出 OutQuint
// 曲线；改用 `requestAnimationFrame` 逐帧采样 `outQuint(t)` 后调 `audioManager.setVolumes({master})`
// ——沿用既有 `setVolumes` API 而不是直接摸 `masterGain` 节点，保证 `__owAudioBusVolumes` 之类的
// 读数在渐变过程中始终反映"当前应该是多少"，不是绕过去的另一套状态。

import { audioManager } from './AudioManager.ts'
import { getSetting, subscribeSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { outQuint } from '../design/officialEasing.ts'

export interface AudioSettingsBridgeHandle {
  detach(): void
}

/** 纯函数版本，供单测直接核对"失焦淡出的目标值"（票面验收第 2 条），不需要拉起真实
 *  `AudioContext`/`document`。`isActive` 为假时目标值是 `masterSetting * volumeInactive`——
 *  官方 `Audio.AddAdjustment(Volume, inactiveVolumeFade)` 同一形状：一个乘法调整叠在总音量上，
 *  见本文件头注释出处。 */
export function computeEffectiveMaster(masterSetting: number, inactiveFactor: number, isActive: boolean, muted = false): number {
  if (muted) return 0
  return isActive ? masterSetting : masterSetting * inactiveFactor
}

// 38f 第二阶段（审查裁定 3）：静音是输出端的乘 0。官方 `osu.Game/Overlays/Volume/MasterVolumeMeter.cs:32-38`：
// `IsMuted` 变真时给 `AudioManager` 挂一个值为 0 的 `Volume` 调整、变假时摘掉；音量设置本身不变，也不持久化
// （`VolumeOverlay.cs:29` 的 `IsMuted` 是没有配置键的 `Bindable<bool>`）。这里同一形状：模块级的运行时标记，
// 不进设置存储、刷新页面即复位；每个启动着的桥订阅它，`computeEffectiveMaster` 多乘一个 0。
let outputMuted = false
const muteListeners = new Set<() => void>()

export function isOutputMuted(): boolean {
  return outputMuted
}

export function setOutputMuted(muted: boolean): void {
  if (outputMuted === muted) return
  outputMuted = muted
  for (const listener of muteListeners) listener()
}

/** 失焦淡出/回焦淡回：`osu.Game/OsuGame.cs` `updateActiveState` 的官方时长——见本文件头注释。 */
export const FOCUS_LOST_FADE_MS = 4000
export const FOCUS_GAIN_FADE_MS = 400

/** 纯函数：淡出/淡回过程中，经过 `elapsedMs` 后 `effectiveMaster` 应该是多少。`elapsedMs<=0` 返回
 *  起点、`elapsedMs>=durationMs` 返回终点（钳位，不外插）——供单测直接断"中点值与终点时刻"
 *  （票面验收第 2 条"目标值与时长按官方"）。 */
export function focusFadeValueAt(elapsedMs: number, fromValue: number, toValue: number, durationMs: number): number {
  if (elapsedMs <= 0) return fromValue
  if (elapsedMs >= durationMs) return toValue
  const t = outQuint(elapsedMs / durationMs)
  return fromValue + (toValue - fromValue) * t
}

/** 只应该被 `App.svelte`（壳层）调用一次。重复调用会挂多份监听——不做单例守卫是刻意的：
 *  测试需要能在隔离环境里反复 `startAudioSettingsBridge()`/`detach()`，守卫会让测试之间的清理
 *  互相干扰（同 `AudioManager` 类头注释"类本身也导出"的理由）。 */
export function startAudioSettingsBridge(): AudioSettingsBridgeHandle {
  let masterSetting = getSetting(SETTINGS_SCHEMA.volumeMaster)
  let inactiveFactor = getSetting(SETTINGS_SCHEMA.volumeInactive)
  let isActive = typeof document === 'undefined' || document.hasFocus()
  let currentEffectiveMaster = computeEffectiveMaster(masterSetting, inactiveFactor, isActive, outputMuted)

  // 修复轮 3（F1）：rAF 驱动的 OutQuint 渐变——见本文件头注释。`fadeRafId` 非空时说明有一段
  // 淡出/淡回正在进行，新的目标（设置变更、再一次焦点切换）会打断它、从"当前已经淡到的值"重新起跑。
  let fadeRafId: number | null = null

  function cancelFade(): void {
    if (fadeRafId !== null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(fadeRafId)
    fadeRafId = null
  }

  /** 立即把 `effectiveMaster` 设到目标值，不做渐变——用于淡出/淡回本身之外的其它音量变更
   *  （音乐/音效滑块、master 设置直接改、inactiveFactor 改），官方这些路径不经过
   *  `updateActiveState`，不套 OutQuint。 */
  function applyMasterImmediate(): void {
    cancelFade()
    currentEffectiveMaster = computeEffectiveMaster(masterSetting, inactiveFactor, isActive, outputMuted)
    audioManager.setVolumes({ master: currentEffectiveMaster })
  }

  /** 从当前值渐变到 `isActive` 对应的目标值，时长按官方 `FOCUS_LOST_FADE_MS`/`FOCUS_GAIN_FADE_MS`。 */
  function fadeToActiveState(): void {
    cancelFade()
    const fromValue = currentEffectiveMaster
    const toValue = computeEffectiveMaster(masterSetting, inactiveFactor, isActive, outputMuted)
    const durationMs = isActive ? FOCUS_GAIN_FADE_MS : FOCUS_LOST_FADE_MS
    if (fromValue === toValue || typeof requestAnimationFrame === 'undefined') {
      currentEffectiveMaster = toValue
      audioManager.setVolumes({ master: toValue })
      return
    }
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const step = (): void => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const elapsed = now - startTime
      const value = focusFadeValueAt(elapsed, fromValue, toValue, durationMs)
      currentEffectiveMaster = value
      audioManager.setVolumes({ master: value })
      if (elapsed >= durationMs) {
        fadeRafId = null
        return
      }
      fadeRafId = requestAnimationFrame(step)
    }
    fadeRafId = requestAnimationFrame(step)
  }

  applyMasterImmediate()
  audioManager.setVolumes({
    music: getSetting(SETTINGS_SCHEMA.volumeMusic),
    effect: getSetting(SETTINGS_SCHEMA.volumeEffect),
    hitsound: getSetting(SETTINGS_SCHEMA.volumeHitsound),
  })

  const unsubMaster = subscribeSetting(SETTINGS_SCHEMA.volumeMaster, (v) => {
    masterSetting = v
    applyMasterImmediate()
  })
  const unsubMusic = subscribeSetting(SETTINGS_SCHEMA.volumeMusic, (v) => audioManager.setVolumes({ music: v }))
  const unsubEffect = subscribeSetting(SETTINGS_SCHEMA.volumeEffect, (v) => audioManager.setVolumes({ effect: v }))
  const unsubHitsound = subscribeSetting(SETTINGS_SCHEMA.volumeHitsound, (v) => audioManager.setVolumes({ hitsound: v }))
  const unsubInactive = subscribeSetting(SETTINGS_SCHEMA.volumeInactive, (v) => {
    inactiveFactor = v
    applyMasterImmediate()
  })

  muteListeners.add(applyMasterImmediate)

  function onFocusChange(): void {
    const next = typeof document === 'undefined' || document.hasFocus()
    if (next === isActive) return
    isActive = next
    fadeToActiveState()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocusChange)
    window.addEventListener('blur', onFocusChange)
    document.addEventListener('visibilitychange', onFocusChange)
  }

  return {
    detach(): void {
      cancelFade()
      muteListeners.delete(applyMasterImmediate)
      unsubMaster()
      unsubMusic()
      unsubEffect()
      unsubHitsound()
      unsubInactive()
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocusChange)
        window.removeEventListener('blur', onFocusChange)
        document.removeEventListener('visibilitychange', onFocusChange)
      }
    },
  }
}
