// 329：开局偶发卡在加载。诊断里没有找到「游玩屏还在、停在 loading」的现场：失败的开局都是游玩屏已经消失、页面回到选歌页、屏上有失败通知。
// 旧的 `waitForGameplayPlaying` 在游玩屏消失之后仍会等满超时，报错里也看不到原因。这里用一个确定的失败夹具——首次 goto 之前拦住
// Pixi 环境分包 `browserAll-*.js`（`PixiApp.ts` 的 `app.init` 会动态 import 它）——让开局必然失败，要求辅助函数几秒内失败，并把屏上的通知文字带进报错。
//
// 两条用例：
//   · 点开始之前就开始等：只有调用之后新出现的通知才算失败；游玩屏挂上又消失，应当立即失败，报错里带上屏上的通知；
//   · 失败已经发生、屏上已有旧通知之后才调用：旧通知不算这一次的失败，游玩屏也不再出现，应当等到超时，而不是报通知失败。
// 重开时旧节点还在的误判，见 16d 的用例（那里有手动时钟，能把旧节点卸载与新的一局挂载之间的空档拉出来）。

import { expect, test, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { readGameplayNotices, waitForGameplayPlaying } from './helpers/gameplayReady'
import { gotoSongSelect } from './helpers/navigation'

/** 「几秒内失败」的上限，远小于辅助函数 20 s 的超时。 */
const FAIL_FAST_MAX_MS = 10_000

async function startWithPackageBlocked(page: Page): Promise<void> {
  await page.route('**/assets/browserAll-*.js', (route) => route.abort())
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
}

test.describe('329：开局失败时 waitForGameplayPlaying 快速失败', () => {
  test('点开始之前就开始等：游玩屏挂上又消失，立即失败，报错里带屏上的通知文字', async ({ page }) => {
    await startWithPackageBlocked(page)

    // 只有调用之后新出现的通知才算失败，所以先开始等、再点开始。
    const startedAt = Date.now()
    const waiting = waitForGameplayPlaying(page, 20_000).then(
      () => null,
      (err: unknown) => err,
    )
    await page.getByTestId('start-difficulty').first().click()
    const error = await waiting

    expect(error).toBeInstanceOf(Error)
    expect(Date.now() - startedAt).toBeLessThan(FAIL_FAST_MAX_MS)
    const shown = await readGameplayNotices(page)
    expect(shown.length).toBeGreaterThan(0)
    expect((error as Error).message).toContain(shown[0] ?? '')
  })

  test('失败已经发生、屏上已有旧通知之后才调用：旧通知不算这一次的失败，等到超时', async ({ page }) => {
    await startWithPackageBlocked(page)
    await page.getByTestId('start-difficulty').first().click()
    await expect.poll(() => readGameplayNotices(page), { timeout: 20_000 }).not.toHaveLength(0)

    const error = await waitForGameplayPlaying(page, 3_000).then(
      () => null,
      (err: unknown) => err,
    )

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('一直没有变成')
    expect((error as Error).message).not.toContain('新的错误通知')
  })
})
