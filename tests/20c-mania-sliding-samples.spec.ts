// 20c：mania 滑条行是长条（滑行音、屏上长条），类型 128 不出滑行音；CS 11 的按键计数器与判定核心列数（E4）。20c-2 只写、只过类型检查，20c-3 在浏览器里跑过。
//
// 夹具与读法见 `helpers/maniaSliding20c.ts`：滑条行（列 2，起 500、止 2500）+ 类型 128 长条（列 0，起 3000、止 3600）；E4 用 `mania-dual-stage-cs11.osu`。
// 循环源用 `AudioBufferSourceNode` 补丁读（照 `gameplay-hitsound-loops.spec.ts:17-45`，那份 spec 不改）。
// 每条用例末尾的「拔线」写明改哪一处会让它红；拔线结论在 20c-3 端到端跑过（结果见 20c-3 交付报告）。

import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitUntilTrackTime } from './helpers/gameplayReady'
import {
  HOLD_COLUMN,
  HOLD_END_MS,
  HOLD_KEY,
  HOLD_START_MS,
  SLIDER_COLUMN,
  SLIDER_END_MS,
  SLIDER_KEY,
  SLIDER_START_MS,
  installLoopSourceCapture,
  readColumnObjects,
  readCs11Reading,
  readLoopStarts,
  readLoopStops,
  readVisibleObjects,
  startCs11WithKeyCounter,
  startManiaSlidingFixture,
} from './helpers/maniaSliding20c'

test('E1：按住滑条来的长条，循环源开始；松手后停止', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installLoopSourceCapture(page)
  await installTrackTimeCapture(page)
  await startManiaSlidingFixture(page)

  // 前提：列 2 是长条并且播放滑行音（否则下面的断言没有意义）。
  const sliderRow = (await readColumnObjects(page)).find((o) => o.column === SLIDER_COLUMN)
  expect(sliderRow?.kind, '前提不成立：滑条行应为长条').toBe('hold')
  expect(sliderRow?.playSlidingSamples, '前提不成立：滑条行应播放滑行音').toBe(true)

  // 头在 SLIDER_START_MS，按在头的判定窗里（晚了头会判 miss，长条不再按住，循环音也就不会开始）。
  await waitUntilTrackTime(page, SLIDER_START_MS + 10)
  await page.keyboard.down(SLIDER_KEY)
  await waitUntilTrackTime(page, SLIDER_START_MS + 500)
  const startsWhileHeld = await readLoopStarts(page)
  expect(startsWhileHeld.length, '按住滑条来的长条，循环源没有开始').toBeGreaterThan(0)

  // 松手在尾之前（尾在 SLIDER_END_MS），长条判提前松开，isHolding 变假，循环源停止。
  const stopsBeforeRelease = (await readLoopStops(page)).length
  await waitUntilTrackTime(page, SLIDER_START_MS + 800)
  await page.keyboard.up(SLIDER_KEY)
  await waitUntilTrackTime(page, SLIDER_START_MS + 1000)
  const stopsAfterRelease = (await readLoopStops(page)).length
  expect(stopsAfterRelease, '松手后循环源没有停止').toBeGreaterThan(stopsBeforeRelease)

  expect(errors, `E1 有页面错误:\n${errors.join('\n')}`).toEqual([])
  // 拔线：转谱把滑条行改回单点（kind tap）⇒ 前提断言红；`emitSlidingLoops` 不发循环事件 ⇒ 「循环源没有开始」红。
})

test('E2：按住类型 128 的长条，没有循环源开始', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installLoopSourceCapture(page)
  await installTrackTimeCapture(page)
  await startManiaSlidingFixture(page)

  // 前提：列 0 是长条，并且不播放滑行音（类型 128 的 playSlidingSamples 为假）。
  const holdRow = (await readColumnObjects(page)).find((o) => o.column === HOLD_COLUMN)
  expect(holdRow?.kind, '前提不成立：类型 128 应为长条').toBe('hold')
  expect(holdRow?.playSlidingSamples, '前提不成立：类型 128 不应播放滑行音').toBe(false)

  // 滑条在 SLIDER_END_MS 之前就结束了，所以这个窗口里出现的任何循环源都来自类型 128。
  await waitUntilTrackTime(page, HOLD_START_MS - 100)
  const startsBefore = (await readLoopStarts(page)).length
  // 按在头的判定窗里（头在 HOLD_START_MS），松在尾的判定窗里（尾在 HOLD_END_MS）。
  await waitUntilTrackTime(page, HOLD_START_MS + 10)
  await page.keyboard.down(HOLD_KEY)
  await waitUntilTrackTime(page, HOLD_START_MS + 300)
  await waitUntilTrackTime(page, HOLD_END_MS - 10)
  await page.keyboard.up(HOLD_KEY)
  await waitUntilTrackTime(page, HOLD_END_MS + 200)
  const startsAfter = (await readLoopStarts(page)).length
  expect(startsAfter - startsBefore, '按住类型 128 的长条，不应有循环源开始').toBe(0)

  expect(errors, `E2 有页面错误:\n${errors.join('\n')}`).toEqual([])
  // 拔线：转谱把类型 128 的 `playSlidingSamples` 恒置真（`columnObjects.ts` 的 maniaHold 分支）⇒ 按住时出现循环源 ⇒ 这里红。
})

test('E3：滑条来的长条在屏上是长条，长度 2000 ms', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startManiaSlidingFixture(page)

  // 时刻取在头之前 200 ms：长条已经在屏上（approach 范围内），还没有判定，读数里 visible 不会因为判 miss 被收起。
  await waitUntilTrackTime(page, SLIDER_START_MS - 200)

  // 判定核心：列 2 是长条，止减起 = 2000 ms（官方 `ConvertSlider.cs:41-46`，允许 2 ms）。
  const sliderRow = (await readColumnObjects(page)).find((o) => o.column === SLIDER_COLUMN)
  expect(sliderRow?.kind, '滑条行在判定核心里应为长条').toBe('hold')
  const lengthMs = (sliderRow?.tailTime ?? Number.NaN) - (sliderRow?.headTime ?? Number.NaN)
  expect(Math.abs(lengthMs - (SLIDER_END_MS - SLIDER_START_MS)), `长条长度 ${lengthMs} ms 应为 ${SLIDER_END_MS - SLIDER_START_MS} ms`).toBeLessThanOrEqual(2)

  // 屏上：渲染读数里列 2 有一个长条，并且可见。
  const visible = await readVisibleObjects(page)
  expect(visible, '钩子 __owVisibility 应存在').not.toBeNull()
  const onScreen = (visible ?? []).find((o) => o.kind === 'hold' && o.column === SLIDER_COLUMN)
  expect(onScreen, '屏上没有列 2 的长条').toBeDefined()
  expect(onScreen?.visible, '屏上的列 2 长条不可见').toBe(true)

  expect(errors, `E3 有页面错误:\n${errors.join('\n')}`).toEqual([])
  // 拔线：转谱把滑条行改回单点（kind tap）⇒ 判定核心的 kind 断言与屏上的断言都红。
})

test('E4：CS 11 原生谱（双舞台）进游玩后，按键计数器 10 行（key0–key9）、判定核心 10 列、物件落在 0–9 列', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startCs11WithKeyCounter(page)

  const reading = await readCs11Reading(page)
  expect(reading.keyCounterActions, '按键计数器的行（应为 CS 11 的有效列数 10，即两个舞台各 5 列）').toEqual(
    Array.from({ length: 10 }, (_, i) => `key${i}`),
  )
  expect(reading.stageColumns, '判定核心的有效列数（ruleset.stageSplit.effectiveTotalColumns）').toBe(10)
  expect(reading.usedColumns, '判定核心里物件实际落在的列').toEqual(Array.from({ length: 10 }, (_, i) => i))

  expect(errors, `E4 有页面错误:\n${errors.join('\n')}`).toEqual([])
  // 拔线：`Gameplay.svelte` 的 `keyCounterActionIds` 列数改回 `totalColumnsFromCircleSize` ⇒ 计数器变成 11 行（key0–key10）⇒ 第一条断言红。
})
