// 232：界面音效样本在启动之后的空闲期预合成（`src/audio/ui/uiSamplePrewarm.ts`，接线在 `src/App.svelte`）。
//
// 判据（接线，单测管不到的那一截）：进到主菜单之后，预合成在空闲期把 `UI_SAMPLE_IDS` 全部切片合完；每个样本一对起止标记（`PREWARM_MARKS`，detail 是样本 id），
// 起止严格成对、不交错；设置抽屉的展开、收起两个排在最前（230 原先只在抽屉挂载时预合成这两个）。
// 切片时长只记进 annotations，不设阈值：读数随机器与负载变。没接线时一个切片都没有，本用例在 60 s 内红。
// 「一个空闲回调只合成一个样本、命中缓存、取消、超时强制」在单测（`src/audio/ui/uiSamplePrewarm.test.mts`）里。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial } from './helpers/navigation'
import { UI_SAMPLE_IDS } from '../src/audio/ui/uiSamples.ts'
import { PREWARM_MARKS } from '../src/audio/ui/uiSamplePrewarm.ts'

test.setTimeout(120_000)

interface SliceMark {
  name: string
  detail: string | null
  startTime: number
}

async function readSliceMarks(page: Page): Promise<SliceMark[]> {
  return page.evaluate(
    ({ begin, end }) =>
      performance
        .getEntriesByType('mark')
        .filter((e) => e.name === begin || e.name === end)
        .map((e) => ({ name: e.name, detail: (e as PerformanceMark).detail ?? null, startTime: e.startTime })),
    { begin: PREWARM_MARKS.sliceBegin, end: PREWARM_MARKS.sliceEnd },
  )
}

test('启动后空闲期预合成：全部样本切片合完，起止严格成对，设置抽屉的两个排最前', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)

  await expect
    .poll(async () => (await readSliceMarks(page)).filter((m) => m.name === PREWARM_MARKS.sliceEnd).length, {
      message: '预合成没有合完全部样本（没有接线，或者空闲期一直等不到）',
      timeout: 60_000,
    })
    .toBe(UI_SAMPLE_IDS.length)

  const marks = await readSliceMarks(page)
  expect(marks.map((m) => m.name)).toEqual(UI_SAMPLE_IDS.flatMap(() => [PREWARM_MARKS.sliceBegin, PREWARM_MARKS.sliceEnd]))

  const begins = marks.filter((m) => m.name === PREWARM_MARKS.sliceBegin)
  expect(begins.map((m) => m.detail).slice(0, 2)).toEqual(['settingsPopIn', 'overlayPopOut'])
  expect(new Set(begins.map((m) => m.detail))).toEqual(new Set(UI_SAMPLE_IDS))

  const slices = begins.map((b, i) => ({ id: b.detail ?? '?', ms: marks[2 * i + 1]!.startTime - b.startTime }))
  const longest = slices.reduce((a, s) => (s.ms > a.ms ? s : a))
  const total = slices.reduce((a, s) => a + s.ms, 0)
  test.info().annotations.push({
    type: 'presynth-slices',
    description: `切片 ${slices.length} 个，合计 ${total.toFixed(1)} ms；最长 ${longest.ms.toFixed(2)} ms（${longest.id}）；首个 ${slices[0]!.id} ${slices[0]!.ms.toFixed(2)} ms`,
  })

  expect(errors).toEqual([])
})
