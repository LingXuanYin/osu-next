// 117：主菜单按官方屏幕单位缩放（`--u`，`src/screens/menu/menuUnit.ts`）。量主菜单几何的存量 spec 把「s = 1 时的 px」乘上它。
//
// u = min(W/1024, (H − 40·s1)/768)、s1 = min(W/1024, H/768)（官方 `ScalingContainer` + 工具栏，推导见 `src/screens/songSelectLayout.ts` 头注释）。
// 这里从页面读产品写在 `:root` 上的 `--u`（px 形式），读不到时按公式独立重算。

import type { Page } from '@playwright/test'

/** 按视口独立重算屏幕单位（不 import 产品常量）。 */
export function screenUnitFor(width: number, height: number): number {
  const s1 = Math.min(width / 1024, height / 768)
  return Math.min(width / 1024, (height - 40 * s1) / 768)
}

/** 当前视口的屏幕单位（1280×720 时 0.888671875）。 */
export async function readScreenUnit(page: Page): Promise<number> {
  const vp = page.viewportSize()
  if (!vp) throw new Error('取不到视口尺寸')
  return screenUnitFor(vp.width, vp.height)
}

/**
 * 131：主菜单 Initial 态（工具栏收起）屏上的屏幕单位。官方屏幕层顶部让出的是工具栏此刻的实际高度（`OsuGame.cs:183`、`:1722`），收起时为 0，
 * 所以单位 = min(W/1024, H/768) = s1，不是工具栏全显时的 u。工具栏滑入之后（TopLevel）才是 `readScreenUnit`。
 */
export function initialScreenUnitFor(width: number, height: number): number {
  return Math.min(width / 1024, height / 768)
}

/** 131：当前视口下主菜单 Initial 态的屏幕单位（1280×720 时 0.9375）。 */
export async function readInitialScreenUnit(page: Page): Promise<number> {
  const vp = page.viewportSize()
  if (!vp) throw new Error('取不到视口尺寸')
  return initialScreenUnitFor(vp.width, vp.height)
}

/** 让共享 logo 几层容器的变换停在恒等（节拍 / 振幅 / 悬停都不动），逐像素量频谱条几何之前调用（`SharedLogo.svelte` 的测试钩子）。 */
export async function holdLogoMotion(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owLogoMotionHold?: (on: boolean) => void }).__owLogoMotionHold?.(true))
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
}
