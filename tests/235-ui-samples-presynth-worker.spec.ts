// 235：界面音效预合成的计算在 Web Worker 里（`src/audio/ui/uiSamplePrewarm.ts` + `uiSynthWorker.ts`），主线程只把结果放进缓存。
//
// 判据：进到主菜单之后预合成跑完（完成标记）；主线程上属于预合成的每一片（begin / end 标记之间）都不超过 4 ms，
// 且走的是 Worker 路径（模式标记最后一个是 `worker`，没有中途退回 `idle`）。
// 232 的现状（主线程同步合成）最长一片 19–23 ms（远端读数），所以这条在 232 的实现上红。
// 4 ms 是票面（235）给的上限；Worker 路径下每片只是一次 `new Int16Array(buffer)` 加 Map 写入，实际在 0.1 ms 以下，留足余量给慢机器。
// 「Worker 路径与同步路径逐样本相等、Worker 失败退回空闲回调」在单测（`src/audio/ui/uiSamplePrewarm.test.mts`）里。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial } from './helpers/navigation'
import { PREWARM_MARKS } from '../src/audio/ui/uiSamplePrewarm.ts'

test.setTimeout(120_000)

/** 主线程上单片的上限（毫秒），票面 235。 */
const MAX_SLICE_MS = 4

interface PrewarmMark {
  name: string
  detail: string | null
  startTime: number
}

const MARK_NAMES: string[] = [PREWARM_MARKS.sliceBegin, PREWARM_MARKS.sliceEnd, PREWARM_MARKS.done, PREWARM_MARKS.mode]

async function readMarks(page: Page): Promise<PrewarmMark[]> {
  return page.evaluate(
    (names: string[]) =>
      performance
        .getEntriesByType('mark')
        .filter((e) => names.includes(e.name))
        .map((e) => ({ name: e.name, detail: (e as PerformanceMark).detail ?? null, startTime: e.startTime })),
    MARK_NAMES,
  )
}

test('预合成在 Worker 里：主线程上每个切片不超过 4 ms，且全程没有退回空闲回调', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)

  await expect
    .poll(async () => (await readMarks(page)).some((m) => m.name === PREWARM_MARKS.done), {
      message: '预合成没有合完全部样本',
      timeout: 60_000,
    })
    .toBe(true)

  const marks = await readMarks(page)
  const slices = marks.filter((m) => m.name === PREWARM_MARKS.sliceBegin || m.name === PREWARM_MARKS.sliceEnd)
  const begins = slices.filter((m) => m.name === PREWARM_MARKS.sliceBegin)
  expect(begins.length, '至少有一个切片').toBeGreaterThan(0)
  const sliceMs = begins.map((b, i) => slices[2 * i + 1]!.startTime - b.startTime)
  const longest = Math.max(...sliceMs)
  const longestId = begins[sliceMs.indexOf(longest)]!.detail
  const done = marks.find((m) => m.name === PREWARM_MARKS.done)!
  test.info().annotations.push({
    type: 'presynth-worker',
    description: `切片 ${begins.length} 个；首片起到完成 ${(done.startTime - begins[0]!.startTime).toFixed(0)} ms；切片合计 ${sliceMs.reduce((a, t) => a + t, 0).toFixed(2)} ms，最长 ${longest.toFixed(2)} ms（${longestId}）`,
  })

  expect(longest, `主线程上预合成的单片最长 ${longest.toFixed(2)} ms（${longestId}），超过 ${MAX_SLICE_MS} ms`).toBeLessThanOrEqual(MAX_SLICE_MS)

  const modes = marks.filter((m) => m.name === PREWARM_MARKS.mode).map((m) => m.detail)
  expect(modes.at(-1), `走的路径标记 ${JSON.stringify(modes)}：应是 Worker，且没有中途退回`).toBe('worker')
  expect(modes).not.toContain('idle')

  expect(errors).toEqual([])
})
