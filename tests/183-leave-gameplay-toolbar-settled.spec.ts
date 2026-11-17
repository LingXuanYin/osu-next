// 183：`leaveGameplay`（tests/helpers/jukeboxFlow.ts）返回时，选歌页上工具栏的滑入已经走完。
//
// 从游玩退回选歌页时工具栏是收起的，选歌页一露面它才开始 500 ms OutQuint 滑入，屏幕舞台每帧跟着缩放平移（`App.svelte` 的 `applyToolbarOffset`；官方 `OsuGame.cs:183`、`:1722-1723`）。
// 慢时段里滑入的起步会被长帧推迟（178：49m-B 偶发红，上界读回 10.1），用例此后按位置读几何、按坐标点鼠标就落在滑动中的舞台上。
// 43y / 43s / 28b-2 / 38g 都经 `leaveGameplay` 回到选歌页，它们的后续步骤现在读的都是 Playwright 的 locator（点击自带「位置稳定」等待），不依赖这条；
// 但谁以后按位置读几何，不该再各自去等一遍。所以 `leaveGameplay` 返回前等 `toolbarSlideDone`，本条钉住这个契约。
//
// 造法（同 178）：退出时工具栏的滑入动画一出现就暂停，1.5 s 后放行——等于「滑入起步被推迟」。`leaveGameplay` 若在选歌页露面时就返回，
// 此刻舞台还带着缩放平移，下面的断言红；等到滑入走完才返回，断言绿。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { clickStart, importSets, leaveGameplay, type TestSet } from './helpers/jukeboxFlow'

const SET: TestSet = { setId: 818301, title: '183 退出游玩', audioSeconds: 40, lastObjectMs: 30_000 }

/** 舞台此刻的缩放 / 平移（`.screen-fit` 的计算样式；恒等时都是 `none`）。 */
const stageTransform = (page: Page): Promise<{ scale: string; translate: string }> =>
  page.getByTestId('screen-fit').evaluate((el) => ({ scale: getComputedStyle(el).scale, translate: getComputedStyle(el).translate }))

test('183 leaveGameplay 返回时工具栏滑入已走完：滑入起步被推迟 1.5 s 也一样（屏幕舞台恢复恒等）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const rows = await importSets(page, [SET])
  await clickStart(page, rows, SET)
  await waitForGameplayPlaying(page)

  // 退出时：工具栏的位移动画一出现就暂停，1.5 s 后放行。
  await page.evaluate(() => {
    const tick = (): void => {
      const toolbar = document.querySelector('[data-testid="toolbar"]')
      const slide = toolbar?.getAnimations().find((a) => a.playState === 'running' && a.effect instanceof KeyframeEffect && a.effect.getKeyframes().some((k) => 'translate' in k))
      if (slide) {
        slide.pause()
        setTimeout(() => slide.play(), 1500)
        return
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

  await leaveGameplay(page)
  expect(await stageTransform(page), '`leaveGameplay` 返回时屏幕舞台已恢复恒等（工具栏滑入走完）').toEqual({ scale: 'none', translate: 'none' })
  expect(errors).toEqual([])
})
