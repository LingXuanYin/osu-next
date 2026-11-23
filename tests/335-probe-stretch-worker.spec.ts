// 335 核对用的一次性探针（不是验收）：时间伸缩 worker 的脚本 404 时，DT 开局屏上显示什么。只记录，不断言。

import { test, expect } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { readGameplayNotices } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'

test('探针：时间伸缩 worker 404 + DT 开局', async ({ page }, testInfo) => {
  // 记下 worker 的 error 事件形状：是不是 ErrorEvent、message 是什么（404 与运行时异常能不能靠它区分）
  await page.addInitScript(() => {
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('error', (e: Event) => {
          const w = window as unknown as { __owProbeStretch?: unknown[] }
          ;(w.__owProbeStretch ??= []).push({ ctor: e.constructor.name, hasMessage: 'message' in e, message: (e as ErrorEvent).message ?? null, url: String(url) })
        })
      }
    } as unknown as typeof Worker
  })
  await page.route('**/assets/timeStretchWorker-*.js', (route) => route.abort())
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-dt').click()
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect.poll(() => readGameplayNotices(page), { timeout: 30_000 }).not.toHaveLength(0)
  const texts = await readGameplayNotices(page)
  testInfo.annotations.push({ type: 'probe-stretch-404', description: JSON.stringify(texts) })
  const evt = await page.evaluate(() => (window as unknown as Record<string, unknown>).__owProbeStretch ?? null)
  testInfo.annotations.push({ type: 'probe-stretch-evt', description: JSON.stringify(evt) })
})
