// 84：设置变更提示条（OSD）整块按外层单位 s1 等比（票面 `.scratch/rebuild/issues/84-tray-osd-unscaled.md`）。
//
// 官方 `OnScreenDisplay` 经 `OsuGame.cs:1202-1203` 加进外层 `ScalingContainer(Everything)` 的游戏内容里，
// 所以提示条里任一长度 = 官方单位数 × s1，s1 = min(W/1024, H/768)（`OsuGame.cs:940-942`）。官方单位数：
//   · 高 110、圆角 20（`OnScreenDisplay.cs:30`、`:44`）；最小宽 240（`Toast.cs:27`）；
//   · 描述字号 14 粗、值字号 24 细、附注字号 12 粗（`Toast.cs:56-95`）；
//   · 灯 25 × 5、圆角 3、灯间距 5（`TrackedSettingToast.cs:66-77`、`:136-200`）。
// 期望值都是「官方单位数 × 手算的 s1」，不 import 被测代码；取 `getComputedStyle`（不受进出场 scaleY 影响），容差 ±1 px。
// 触发：Ctrl+F7 循环帧率上限，提示条有五盏灯（`38f-global-actions` T7），灯间距因而可读。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'

test.setTimeout(120_000)

type Viewport = { width: number; height: number }
const BASE: Viewport = { width: 1024, height: 768 }
const NARROW: Viewport = { width: 390, height: 844 }
const VIEWPORTS: readonly Viewport[] = [BASE, NARROW, { width: 1920, height: 1080 }, { width: 2560, height: 1440 }]
const TOL = 1

const s1Of = (vp: Viewport): number => Math.min(vp.width / 1024, vp.height / 768)
const label = (vp: Viewport): string => `${vp.width}×${vp.height}`

async function setViewport(page: Page, vp: Viewport): Promise<void> {
  await page.setViewportSize(vp)
  await expect
    .poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s1'))), { message: `${label(vp)}：:root 的 --s1` })
    .toBeCloseTo(s1Of(vp), 6)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

type Reading = { name: string; got: number; want: number; min?: boolean }

async function readGeometry(page: Page, s1: number): Promise<Reading[]> {
  await page.keyboard.press('Control+F7')
  await expect(page.getByTestId('osd-toast-light')).toHaveCount(5)
  const got = await page.evaluate(() => {
    const q = (testid: string): Element => {
      const el = document.querySelector(`[data-testid="${testid}"]`)
      if (!el) throw new Error(`找不到 ${testid}`)
      return el
    }
    const px = (v: string): number => parseFloat(v)
    const box = getComputedStyle(q('osd-toast'))
    const light = getComputedStyle(q('osd-toast-light'))
    return {
      boxH: px(box.height),
      boxW: px(box.width),
      boxRadius: px(box.borderTopLeftRadius),
      desc: px(getComputedStyle(q('osd-toast-title')).fontSize),
      value: px(getComputedStyle(q('osd-toast-value')).fontSize),
      extra: px(getComputedStyle(q('osd-toast-shortcut')).fontSize),
      lightW: px(light.width),
      lightH: px(light.height),
      lightRadius: px(light.borderTopLeftRadius),
      lightGap: px(getComputedStyle(q('osd-toast-lights')).columnGap),
    }
  })
  return [
    { name: '提示条高', got: got.boxH, want: 110 * s1 },
    { name: '提示条宽（下限）', got: got.boxW, want: 240 * s1, min: true },
    { name: '提示条圆角', got: got.boxRadius, want: 20 * s1 },
    { name: '描述字号', got: got.desc, want: 14 * s1 },
    { name: '值字号', got: got.value, want: 24 * s1 },
    { name: '附注字号', got: got.extra, want: 12 * s1 },
    { name: '灯宽', got: got.lightW, want: 25 * s1 },
    { name: '灯高', got: got.lightH, want: 5 * s1 },
    { name: '灯圆角', got: got.lightRadius, want: 3 * s1 },
    { name: '灯间距', got: got.lightGap, want: 5 * s1 },
  ]
}

function offenders(readings: readonly Reading[]): string[] {
  return readings
    .filter((r) => (r.min ? r.got < r.want - TOL : Math.abs(r.got - r.want) > TOL))
    .map((r) => `${r.name}：读到 ${r.got.toFixed(2)} px，期望 ${r.min ? '≥ ' : ''}${r.want.toFixed(2)} px`)
}

// 先红：84 之前提示条全是固定 px：390×844（s1 = 0.381）下仍高 110（期望 41.9）、灯仍 25 × 5；1920×1080 / 2560×1440 下仍是 1024×768 的大小；
// 1024×768 下与官方一致（绿）。
test('等比：提示条的几何与字号 = 官方单位数 × s1（四个视口，±1 px）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize(BASE)
  await gotoSongSelect(page)
  const bad: string[] = []
  for (const vp of VIEWPORTS) {
    await setViewport(page, vp)
    for (const line of offenders(await readGeometry(page, s1Of(vp)))) bad.push(`${label(vp)}（s1 = ${s1Of(vp).toFixed(4)}）${line}`)
  }
  expect(bad, '不等比的锚点（容差 ±1 px）').toEqual([])
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
