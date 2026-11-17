// 163：点 logo 之后，（a）点击处理本身，（b）200 ms 后工具栏第一次出现那一帧，里面「读几何 / 读计算样式」强制出来的样式重算与布局要小。
//
// 官方 `ButtonSystem.cs` 点 logo 后 200 ms 才 `toolbar.Show()`，时机不改（c-perfx 的 155 / 本票 brief）。本仓的出现是 `App.svelte` `applyToolbarStep` 的 `setTimeout` 里
// 把 `toolbarVisibility` 置为可见 → `Toolbar.svelte` 起 `translate` / `opacity` 两条位移轨（`overlayMotion.ts` 的 `animateProp`）→
// `App.svelte` 的 rAF 循环逐帧读位移进度去重排舞台。哪一步在这一帧里强制了样式与布局，只能量出来。
// （169 之前工具栏在这一刻才第一次挂上；169 起常驻挂载、收起时是隐藏态，出现那一帧不再有整棵新子树要算，见 `169-toolbar-always-mounted.spec.ts`。）
//
// 量法与读数的含义见 `helpers/toolbarShowProbe.ts`。点 logo 之后只看两个窗口：
//   click：派发点击 → 同一任务里 Svelte 的刷新微任务跑完（点击处理本身；brief 目标暖档 ≤ 30 ms，改前远端读数 14–32 ms，已达标，没有可改的）；
//   show：点击后 150–600 ms（工具栏出现那一帧及之后的位移动画），读窗内强制耗时合计。
// 读数写进 annotation `163` 与 `OW_ARTIFACT_DIR`；判据只拦粗的回归。
//
// 读法（报告 163 节的结论）：改前这个窗口里的强制读合计 40–65 ms，其中约一半是工具栏出现路径自己读的（`showForced`：`getComputedStyle` / `getAnimations`），
// 另一半是共享 logo 每帧读几何（`logoReads`）。把前者全部去掉（试过，`showForced` 降到 0）后，同一份脏样式（新挂上的工具栏子树 + 舞台重排）的重算
// 由紧随其后的第一次读承担，`logoReads` 等量涨上去，合计与 `maxGap` 不变：这条路试过、没有收益、已撤回。所以这里判合计，不单判 `showForced`。

import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { clickAndRead, freshPage, recordReading, toInitial, type Reading } from './helpers/toolbarShowProbe'

test.use({ storageState: parallaxOffAtBoot })

/** 单次判据：只拦粗的回归（ms）。 */
const CLICK_BOUND_MS = 80
/** 窗口内强制读合计（`showForced` + `logoReads`）：改前远端 ×6 读到 29–65 ms，这里只拦粗的回归。 */
const SHOW_FORCED_BOUND_MS = 150

function record(name: string, reading: Reading): void {
  recordReading(test.info(), '163', name, reading)
}

test.describe('163 点 logo：点击处理与工具栏第一次出现的强制样式 / 布局', () => {
  test('cold：新浏览器里第一次点 logo', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toInitial(page)
    const reading = await clickAndRead(page)
    record('cold', reading)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    expect(reading.click, `点击处理：${JSON.stringify(reading)}`).toBeLessThan(CLICK_BOUND_MS)
    expect(reading.showForced + reading.logoReads, `工具栏出现窗口内强制读合计：${JSON.stringify(reading.calls)}`).toBeLessThan(SHOW_FORCED_BOUND_MS)
    expect(errors).toEqual([])
  })

  test('warm：同一浏览器先走一遍展开，再在新上下文里点 logo', async ({ browser }) => {
    const first = await freshPage(browser, test.info())
    await toInitial(first)
    await clickAndRead(first)
    await first.context().close()

    const page = await freshPage(browser, test.info())
    const errors = collectPageErrors(page)
    await toInitial(page)
    const reading = await clickAndRead(page)
    record('warm', reading)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    expect(reading.click, `点击处理：${JSON.stringify(reading)}`).toBeLessThan(CLICK_BOUND_MS)
    expect(reading.showForced + reading.logoReads, `工具栏出现窗口内强制读合计：${JSON.stringify(reading.calls)}`).toBeLessThan(SHOW_FORCED_BOUND_MS)
    expect(errors).toEqual([])
    await page.context().close()
  })
})
