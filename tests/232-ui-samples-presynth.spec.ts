// 232：界面音效样本在启动之后的空闲期预合成（`src/audio/ui/uiSamplePrewarm.ts`，接线在 `src/App.svelte`）。
//
// 判据（接线，单测管不到的那一截）：进到主菜单之后，预合成在真实浏览器的空闲期里跑完，并发出完成标记（队列走完才发）；
// 切片的起止标记严格成对、不交错、同一个样本不重复；设置抽屉的展开、收起两个排在最前（230 原先只预合成这两个）。
// 切片数不要求等于样本数：样本若在预合成轮到它之前已经被播放合成过，缓存里已有，预合成就跳过它。
// 时长只记进 annotations，不设阈值：读数随机器与负载变。没接线时没有完成标记，本用例在 60 s 内红。
// 「一个空闲回调只合成一个样本、命中缓存、取消、超时强制、完成标记只发一次」在单测（`src/audio/ui/uiSamplePrewarm.test.mts`）里。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial } from './helpers/navigation'
import { UI_SAMPLE_IDS } from '../src/audio/ui/uiSamples.ts'
import { PREWARM_FIRST, PREWARM_MARKS } from '../src/audio/ui/uiSamplePrewarm.ts'

test.setTimeout(120_000)

interface PrewarmMark {
  name: string
  detail: string | null
  startTime: number
}

const PREWARM_MARK_NAMES: string[] = [PREWARM_MARKS.sliceBegin, PREWARM_MARKS.sliceEnd, PREWARM_MARKS.done]

async function readPrewarmMarks(page: Page): Promise<PrewarmMark[]> {
  return page.evaluate(
    (names: string[]) =>
      performance
        .getEntriesByType('mark')
        .filter((e) => names.includes(e.name))
        .map((e) => ({ name: e.name, detail: (e as PerformanceMark).detail ?? null, startTime: e.startTime })),
    PREWARM_MARK_NAMES,
  )
}

test('启动后空闲期预合成：完成标记发出，切片起止严格成对，设置抽屉的两个排最前', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)

  await expect
    .poll(async () => (await readPrewarmMarks(page)).some((m) => m.name === PREWARM_MARKS.done), {
      message: '预合成没有合完全部样本（没有接线，或者空闲期一直等不到）',
      timeout: 60_000,
    })
    .toBe(true)

  const marks = await readPrewarmMarks(page)
  const done = marks.find((m) => m.name === PREWARM_MARKS.done)!
  const slices = marks.filter((m) => m.name !== PREWARM_MARKS.done)
  const begins = slices.filter((m) => m.name === PREWARM_MARKS.sliceBegin)
  expect(begins.length, '至少合成了一个样本').toBeGreaterThan(0)

  // 起止严格成对：begin、end、begin、end……
  expect(slices.map((m) => m.name)).toEqual(slices.map((_, i) => (i % 2 === 0 ? PREWARM_MARKS.sliceBegin : PREWARM_MARKS.sliceEnd)))
  // 完成标记在最后一个切片结束之后
  expect(done.startTime).toBeGreaterThanOrEqual(slices.at(-1)!.startTime)

  const ids = begins.map((m) => m.detail)
  expect(new Set(ids).size, '同一个样本不重复合成').toBe(ids.length)
  for (const id of ids) expect(UI_SAMPLE_IDS, `切片的样本 id ${id} 不在样本表里`).toContain(id)
  expect(ids.slice(0, PREWARM_FIRST.length), '设置抽屉的展开、收起排在最前').toEqual([...PREWARM_FIRST])

  const sliceMs = begins.map((b, i) => slices[2 * i + 1]!.startTime - b.startTime)
  const total = sliceMs.reduce((a, t) => a + t, 0)
  test.info().annotations.push({
    type: 'presynth',
    description: `切片 ${begins.length} 个（样本表 ${UI_SAMPLE_IDS.length} 个）；首片起到完成 ${(done.startTime - begins[0]!.startTime).toFixed(0)} ms；切片本身合计 ${total.toFixed(1)} ms，最长 ${Math.max(...sliceMs).toFixed(2)} ms`,
  })

  expect(errors).toEqual([])
})
