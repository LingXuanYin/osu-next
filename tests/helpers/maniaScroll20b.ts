// 20b：mania 滚动速度 / 方向 / 时值染色 / 长条高光的端到端共用件（夹具、设置页操作、读数）。
//
// 读数钩子：`window.__owManiaScroll()`（渲染器里的只读钩子，字段见 `ManiaScrollReading`）。
// 设置一律走设置页（真实入口）：选歌页工具栏「设置」→ 「规则集 → osu!mania」小节的三个控件。

import { selectOption } from './dropdown'
import { expect, type Page } from '@playwright/test'
import type { ManiaScrollReading } from '../../src/modes/mania/ManiaPlayfieldRenderer.ts'
import { disableBreakLighten } from './catch19f-page'
import { waitForGameplayPlaying } from './gameplayReady'
import { waitForSkipOverlayClear } from './skipIntroFixtures'
import { waitForStartClickable } from './skin39c-catch'
import { parkPointerOffLoaderColumn } from './loaderPointer'
export * from './maniaScroll20b-fixtures'

export type { ManiaScrollReading }

/** 选歌页导入 `.osz` 并开局（真实入口）。 */
export async function importOszAndStart(page: Page, osz: Buffer): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await disableBreakLighten(page) // 之后的 `pauseOnce` 等 dim 到 0.7（见 `disableBreakLighten` 的说明）
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'fixture-20b.osz', mimeType: 'application/octet-stream', buffer: osz })
  const startButton = page.getByTestId('start-difficulty').first()
  await waitForStartClickable(page, startButton)
  await startButton.click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
  await waitForSkipOverlayClear(page)
}

// ---- 设置页（真实入口） ----

export async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  // 96：`toBeVisible` 在滑入第一帧就成立（抽屉 600 ms OutQuint，`SettingsPanel.cs:175-209`）；再等滑完（播完后回到 `transform: none`，同 17e 的 openSettings），之后按坐标点抽屉内的东西才不会点到滑动中的位置。
  await expect(page.locator('.settings-overlay'), '设置抽屉滑入停稳').toHaveCSS('transform', 'none')
}

export async function closeSettings(page: Page): Promise<void> {
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

export async function setScrollSpeed(page: Page, speed: number): Promise<void> {
  await page.getByTestId('settings-mania-scroll-speed').fill(String(speed))
}

export async function setScrollDirection(page: Page, direction: 'down' | 'up'): Promise<void> {
  await selectOption(page.getByTestId('settings-mania-scroll-direction'), direction)
}

export async function setTimingColouring(page: Page, on: boolean): Promise<void> {
  await page.getByTestId('settings-mania-timing-colouring-toggle').setChecked(on)
}

// ---- 读数 ----

export async function readScroll(page: Page): Promise<ManiaScrollReading> {
  const reading = await page.evaluate(() => {
    const fn = (window as unknown as { __owManiaScroll?: () => unknown }).__owManiaScroll
    return fn ? fn() : null
  })
  expect(reading, '渲染器应当已经把 window.__owManiaScroll 装上').not.toBeNull()
  return reading as ManiaScrollReading
}

/** 官方时间跨度（`DrawableManiaRuleset.cs:168-176`、`:183`）：11485 / 速度 × (768 − 判定线位置) / (768 − 124.8)；内置外观（20j，Argon）判定线位置取官方回落 `Stage.HIT_TARGET_POSITION` = 110，倍速 1。 */
export function timeRangeFor(speed: number): number {
  return (11485 / speed) * (658 / 643.2)
}

export interface Geometry {
  /** 画布像素 / 逻辑单位。 */
  readonly gs: number
  /** 逻辑 y 换算成画布 y（舞台内坐标）。 */
  readonly yOf: (logicalY: number) => number
}

/** 逻辑 768 框架 → 舞台 CSS 像素（`createLayout`：gameScale = min(W/1024, H/768)，垂直居中）。 */
export async function geometryOf(page: Page): Promise<Geometry> {
  const box = await page.getByTestId('playfield-stage').evaluate((el) => ({ width: (el as HTMLElement).clientWidth, height: (el as HTMLElement).clientHeight }))
  const gs = Math.min(box.width / 1024, box.height / 768)
  const offsetY = (box.height - 768 * gs) / 2
  return { gs, yOf: (logicalY: number) => offsetY + logicalY * gs }
}

// 内置外观（20j，Argon）：舞台上下各留 30（`ManiaArgonSkinTransformer.cs` 的 StagePaddingTop / Bottom），判定线在 Stage.HIT_TARGET_POSITION = 110 处：
// Down 768 − 30 − 110 = 628，Up 30 + 110 = 140，滚动长度 = 判定线到舞台内容框另一边 = 598。
export const DOWN_HIT_LINE = 628
export const UP_HIT_LINE = 140
export const SCROLL_LENGTH = 598

/** 时刻 t 的某个物件时刻在给定方向、给定速度下的逻辑 y：判定线 ∓ (物件时刻 − t) / 时间跨度 × 598。 */
export function logicalYAt(direction: 'down' | 'up', speed: number, objectMs: number, nowMs: number): number {
  const relative = (objectMs - nowMs) / timeRangeFor(speed)
  return direction === 'down' ? DOWN_HIT_LINE - relative * SCROLL_LENGTH : UP_HIT_LINE + relative * SCROLL_LENGTH
}
