// #159 第 1 节：触屏设备的「流畅优先」画质档。官方没有对应物（官方客户端不在手机浏览器里）；本仓已有的画质相关设置只有帧率上限（`frameSync`，
// 浏览器里没有消费方）与故事板总开关（`showStoryboard`，含视频），都不改。这里只加一个触屏专用的开关（设置键 `touchPerformanceProfile`，缺省开），开着时：
//
//   - 游玩画布的分辨率（Pixi `resolution`）上限 2 倍像素比。依据：内置皮肤的矢量贴图按「512×384 的屏幕像素 + 最高 2x devicePixelRatio」光栅化
//     （`src/skin/svg/primitives.ts` 头注释），高于 2 的像素比（多数手机是 3）只多付 (3/2)² = 2.25 倍的填充像素，贴图本身并不更清楚；
//     手机 GPU 的填充率是 60 fps 的第一道瓶颈。
//   - 故事板视频不播（退回静态背景）：手机上 `<video>` 解码与每帧上传纹理很贵，且视频常常比谱面本身大。故事板的其余部分照 `showStoryboard`。
//
// 桌面（`input === 'desktop'`）上恒为原样：像素比不封顶、视频照 `showStoryboard`。

import { currentDeviceProfile, type InputProfile } from './deviceProfile.ts'
import { getSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

/** 触屏流畅档的像素比上限（依据见文件头）。 */
export const TOUCH_DPR_CAP = 2

/** 流畅档此刻是否生效：触屏且开关开着。 */
export function touchProfileActive(input: InputProfile, profileOn: boolean): boolean {
  return input === 'touch' && profileOn
}

/** 游玩画布的分辨率：流畅档生效时封顶到 `TOUCH_DPR_CAP`，否则就是设备像素比。像素比不是正数时按 1。 */
export function renderResolution(devicePixelRatio: number, input: InputProfile, profileOn: boolean): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1
  return touchProfileActive(input, profileOn) ? Math.min(dpr, TOUCH_DPR_CAP) : dpr
}

/** 故事板视频是否可以播：流畅档生效时不播。 */
export function backgroundVideoAllowed(input: InputProfile, profileOn: boolean): boolean {
  return !touchProfileActive(input, profileOn)
}

/** 浏览器里的当前值：设备像素比、设备档案与设置都在调用时读。 */
export function currentRenderResolution(): number {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  return renderResolution(dpr, currentDeviceProfile().input, getSetting(SETTINGS_SCHEMA.touchPerformanceProfile))
}

export function currentBackgroundVideoAllowed(): boolean {
  return backgroundVideoAllowed(currentDeviceProfile().input, getSetting(SETTINGS_SCHEMA.touchPerformanceProfile))
}
