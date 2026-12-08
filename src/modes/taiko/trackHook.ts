// #159：测试钩子 `window.__owTaikoTrack()`——taiko 轨道此刻的方向与屏幕上的真实位置（读 Pixi 场景图的世界变换，不是公式的副本），
// 以及触屏鼓区挂没挂。只在 `__OW_TEST_HOOKS__` 为真时由渲染器安装（`TaikoPlayfieldRenderer.ts` 构造函数），调用时才分配。

import type { TaikoTrackDirection } from './trackFrame.ts'

export interface TaikoTrackSnapshot {
  readonly direction: TaikoTrackDirection
  /** 渲染器收到的画布尺寸（CSS 像素）。 */
  readonly canvas: { readonly width: number; readonly height: number }
  /** 判定圈圆心在画布上的位置。 */
  readonly hitTarget: { readonly x: number; readonly y: number }
  /** 车道宽（横跨轨道，像素）。 */
  readonly laneWidth: number
  /** 这一帧在场的打击音符：圆心在画布上的位置。 */
  readonly hits: readonly { readonly index: number; readonly time: number; readonly x: number; readonly y: number }[]
  /** 输入鼓面画没画（纵向且有触屏鼓区时不画）。 */
  readonly inputDrumVisible: boolean
  /** 触屏鼓区层挂没挂（`attachInput` 时按游玩屏的 `setTouchLayout` 或测试开关定）。 */
  readonly touchDrumMounted: boolean
  /** 最近一次 `render()` 的游玩时间。 */
  readonly trackTimeMs: number
}

type HookWindow = { __owTaikoTrack?: () => TaikoTrackSnapshot }

/** 装钩子，返回成对的卸载函数（只在钩子仍是自己装的那个时才删）。非浏览器环境什么也不做。 */
export function installTaikoTrackHook(read: () => TaikoTrackSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owTaikoTrack = read
  return () => {
    if (w.__owTaikoTrack === read) delete w.__owTaikoTrack
  }
}
