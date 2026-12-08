// #159 移动端适配的共用接缝：判断输入方式（触屏 / 桌面）与屏幕方向（竖 / 横），纯函数可单测；`deviceProfile` 是浏览器里的只读订阅。
// 各处界面与玩法只从这里读，不各自查 `matchMedia`。

import { get, readable, type Readable } from 'svelte/store'

/** 输入方式。`touch`：主指针是粗指针（手指）且没有任何精确指针；其余一律 `desktop`。 */
export type InputProfile = 'touch' | 'desktop'

/** 屏幕方向：高于宽为竖屏，否则横屏。 */
export type Orientation = 'portrait' | 'landscape'

/** 判定输入方式所需的原始信号。由 `readDeviceSignals` 从浏览器读出，单测里直接给。 */
export interface DeviceSignals {
  /** `matchMedia('(pointer: coarse)').matches`：主指针是粗指针（手指）。 */
  readonly coarsePointer: boolean
  /** `matchMedia('(any-pointer: fine)').matches`：有任何精确指针（鼠标、触控板、手写笔）。 */
  readonly anyFinePointer: boolean
  /** `navigator.maxTouchPoints`。 */
  readonly maxTouchPoints: number
}

/** 设备档案：输入方式、屏幕方向与视口尺寸。 */
export interface DeviceProfile {
  readonly input: InputProfile
  readonly orientation: Orientation
  readonly viewportWidth: number
  readonly viewportHeight: number
}

const COARSE_POINTER_QUERY = '(pointer: coarse)'
const ANY_FINE_POINTER_QUERY = '(any-pointer: fine)'

/**
 * 粗指针且没有任何精确指针才是触屏。带触屏的笔记本有精确指针（触控板、鼠标），算桌面。
 * `maxTouchPoints` 只留作信号，不参与判断：带触屏的笔记本上它也是正数，拿它判会把这类机器误判成触屏。
 */
export function classifyInputProfile(s: DeviceSignals): InputProfile {
  return s.coarsePointer && !s.anyFinePointer ? 'touch' : 'desktop'
}

/** 高于宽为竖屏；宽不小于高（含正方形）为横屏。 */
export function classifyOrientation(width: number, height: number): Orientation {
  return height > width ? 'portrait' : 'landscape'
}

export function computeDeviceProfile(s: DeviceSignals, width: number, height: number): DeviceProfile {
  return {
    input: classifyInputProfile(s),
    orientation: classifyOrientation(width, height),
    viewportWidth: width,
    viewportHeight: height,
  }
}

/** 没有 `matchMedia` 的环境返回 `undefined`，调用方按 false 处理。 */
function mediaQuery(win: Window, query: string): MediaQueryList | undefined {
  return typeof win.matchMedia === 'function' ? win.matchMedia(query) : undefined
}

/** 从浏览器窗口读信号。`matchMedia` 不存在时两项媒体查询都为 false。 */
export function readDeviceSignals(win: Window): DeviceSignals {
  return {
    coarsePointer: mediaQuery(win, COARSE_POINTER_QUERY)?.matches ?? false,
    anyFinePointer: mediaQuery(win, ANY_FINE_POINTER_QUERY)?.matches ?? false,
    maxTouchPoints: win.navigator.maxTouchPoints,
  }
}

/** 缺省档案：桌面、横屏、1280×720。没有 `window` 时（单测、非浏览器环境）用它。 */
export const DESKTOP_LANDSCAPE_DEFAULT: DeviceProfile = {
  input: 'desktop',
  orientation: 'landscape',
  viewportWidth: 1280,
  viewportHeight: 720,
}

/**
 * 按给定窗口造设备档案的只读订阅。订阅时先取一次当前值；窗口尺寸、方向、指针类型变化时重算。
 * `win` 为 undefined（非浏览器环境）时停在缺省值，不挂任何监听。
 */
export function createDeviceProfileStore(win: Window | undefined): Readable<DeviceProfile> {
  return readable<DeviceProfile>(DESKTOP_LANDSCAPE_DEFAULT, (set) => {
    if (win === undefined) return () => undefined
    const target: Window = win
    const refresh = (): void => {
      set(computeDeviceProfile(readDeviceSignals(target), target.innerWidth, target.innerHeight))
    }
    refresh()
    const coarse = mediaQuery(target, COARSE_POINTER_QUERY)
    const fine = mediaQuery(target, ANY_FINE_POINTER_QUERY)
    target.addEventListener('resize', refresh)
    target.addEventListener('orientationchange', refresh)
    coarse?.addEventListener('change', refresh)
    fine?.addEventListener('change', refresh)
    return () => {
      target.removeEventListener('resize', refresh)
      target.removeEventListener('orientationchange', refresh)
      coarse?.removeEventListener('change', refresh)
      fine?.removeEventListener('change', refresh)
    }
  })
}

/** 当前窗口的设备档案（只读订阅）。非浏览器环境（单测、服务端）停在缺省值。 */
export const deviceProfile = createDeviceProfileStore(typeof window === 'undefined' ? undefined : window)

/** 同步读一次当前设备档案（给事件处理等不便订阅的地方用）。 */
export function currentDeviceProfile(): DeviceProfile {
  return get(deviceProfile)
}
