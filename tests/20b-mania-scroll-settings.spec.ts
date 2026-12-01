// 20b B 段：mania 滚动速度、滚动方向、长条按住高光、时值染色的端到端（票面「B 段」）。
//
// 真实入口：选歌页工具栏「设置」→ 「规则集 → osu!mania」三个控件 → 导入 `.osz` → 开局；游玩中调速走真实按键 F3 / F4。
// 读数：`window.__owManiaScroll()`（渲染器里的只读钩子，字段见 `ManiaScrollReading`）：读的是渲染器写进 Pixi 的时间跨度、位置、符号、颜色，
// 不是设置值本身。方向与染色另配一条像素证据（截图里找该颜色的像素，质心要落在读数的 y 上），
// 防止「读数对、画面没动」。
//
// 期望值全部在本文件手写（出处写在各用例里），不 import 生产模块的公式：
//   时间跨度 = 11485 / 速度 × (768 − 判定线位置) / (768 − 124.8)，内置外观（20j，Argon）判定线位置取官方回落 110（`Stage.HIT_TARGET_POSITION`）→ ×658/643.2（官方 `DrawableManiaRuleset.cs:168-176`、`:183`）；
//   Down 判定线 628、Up 140（768 框架：舞台上下各留 30，`ManiaArgonSkinTransformer.cs`），音符 y = 判定线 ∓ (物件时刻 − 现在) / 时间跨度 × 598；
//
// **拔线**（副本里做，见 .tmp/20b-b-evidence/）：写死时间跨度 → 速度用例红；方向写死 Down → 方向用例红；
// 高光 alpha 恒 1 / 栅格改 100 → 高光用例红；染色恒开或恒关 → 染色用例红；F3/F4 去掉写回 → 刷新后读回默认，红。

import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { gotoSongSelect } from './helpers/navigation'
import { pauseOnce, seekPaused } from './helpers/catch19f-page'
import { NOTE, buildOsz20b, closeSettings, geometryOf, importOszAndStart, logicalYAt, openSettings, readScroll, setScrollSpeed } from './helpers/maniaScroll20b'

test.setTimeout(180_000)

const close = (actual: number, expected: number, tol: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}：实际 ${actual}，期望 ${expected}（容差 ${tol}）`).toBeLessThanOrEqual(tol)
}

// ---- 滚动速度 ----

test('滚动速度：设置页改成 20，游玩读数的时间跨度与音符位置都是速度 20 的（不是 8）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await setScrollSpeed(page, 20)
  await expect(page.getByTestId('settings-mania-scroll-speed-value')).toHaveText('574ms（速度 20.0）')
  await closeSettings(page)
  await importOszAndStart(page, buildOsz20b('fixture-20b-speed20'))
  await pauseOnce(page)
  const g = await geometryOf(page)
  await seekPaused(page, 1000)
  const r = await readScroll(page)
  expect(r.speed).toBe(20)
  close(r.timeRangeMs, 587.4635, 1e-3, '时间跨度')
  const tap = r.taps.find((t) => t.index === 0)!
  close(tap.y, g.yOf(logicalYAt('down', 20, NOTE.tapBlue, r.trackTimeMs)), 0.01, '速度 20 的单点 y')
  // 同一时刻速度 8 的位置不是这里：两个速度下音符的 y 不同（拔线：时间跨度写死 → 这条与上一条同时红）。
  const at8 = g.yOf(logicalYAt('down', 8, NOTE.tapBlue, r.trackTimeMs))
  expect(Math.abs(tap.y - at8), '速度 20 与速度 8 的单点 y 应当明显不同').toBeGreaterThan(20)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
