// #159：界面版式的手机分支。哪块屏要换竖屏 / 横屏手机的排法，一律从这里读：
// 判据是视口尺寸（`deviceProfile` 的宽高与方向），与全局单位换成移动端目标的判据（`design/screenUnits.ts` 的 `isPhoneViewport`）是同一个，
// 所以 CSS 里按 `data-phone-layout` 换的版式与 `--u` / `--s1` 的数值永远同时切换。桌面视口（短边 ≥ 500 px）一律 `null`：桌面版式不动。
//
// 为什么用 `deviceProfile` 而不是各组件自己写 `@media`：主菜单的 logo 直径、按钮宽、选歌页的列宽在脚本里也要按同一分支算，
// 一个判据只写一处，脚本与样式不会一边切了另一边没切（媒体查询的阈值与脚本的阈值写两份，迟早漂移）。

import { derived, type Readable } from 'svelte/store'
import { deviceProfile, type DeviceProfile } from '../platform/deviceProfile.ts'
import { isPhoneViewport } from '../design/screenUnits.ts'

/** 手机版式：竖屏、横屏；不是手机视口时为 `null`。 */
export type PhoneLayout = 'portrait' | 'landscape' | null

/** 设备档案 → 手机版式（纯函数）。 */
export function phoneLayoutOf(p: Pick<DeviceProfile, 'orientation' | 'viewportWidth' | 'viewportHeight'>): PhoneLayout {
  if (!isPhoneViewport(p.viewportWidth, p.viewportHeight)) return null
  return p.orientation
}

/** 当前窗口的手机版式（只读订阅）。 */
export const phoneLayout: Readable<PhoneLayout> = derived(deviceProfile, phoneLayoutOf)

/**
 * #159：触屏点按目标（主要可点控件的点击热区不小于 44 × 44 CSS px、主菜单按钮文字不小于 12 px）是否打开。判据是输入方式（`deviceProfile.input`），
 * 不是视口：平板横屏与手机一样要放大热区，桌面鼠标一律不动。各屏的根节点按它写 `data-touch`。
 */
export function touchTargetsOf(p: Pick<DeviceProfile, 'input'>): boolean {
  return p.input === 'touch'
}

/** 当前窗口要不要放大点按目标（只读订阅）。 */
export const touchTargets: Readable<boolean> = derived(deviceProfile, touchTargetsOf)

/**
 * #159：模式提示条（`platform/ModeFitBanner.svelte`，工具栏之下的那一条）在场时，把自己占的高（条高 + 上下间隔）用 `setProperty` 写在根元素上的变量名，摘掉时 `removeProperty`。
 * 选歌页与漫游台的竖屏顶部区读它（`var(--mode-fit-banner-h, 0px)`），排在横幅之下；没写时为 0，版式不变。
 */
export const MODE_FIT_BANNER_HEIGHT_VAR = '--mode-fit-banner-h'
