// 245：选歌页挂起的淡出恰好在「恢复的两帧之间」走完，选歌页不能停在 dormant。
//
// 恢复分两帧（177，`SongSelect.svelte` 的挂起 / 恢复 effect）：第一帧 `wake()` 撤 `dormant`，第二帧撤 `receding` 并起淡入。
// 挂起的淡出走完时（`animation.finished.then`）会把 `dormant` 立起来。回来得早（过渡屏点返回，淡出的 300 ms 还没走完）时，
// 淡出若恰好在两帧之间走完，`dormant` 在 `wake()` 之后才立起，第二帧撤了 `receding`、起淡入，但谁也不会再撤 `dormant`：
// 根节点带着 `is-dormant`（`visibility: hidden`、`pointer-events: none`、冻住的宽高）一直藏着，玩家看到的是「从过渡屏返回后选歌页不出来」
// （16b:84 远端偶发红的现象，票面 245）。
//
// 读法：不靠真实时钟碰运气——选歌页挂起之后把那条淡出动画 `pause()` 住（留在途中），点返回，
// 页内在 `data-suspended` 落下之后的下一个 rAF（排在恢复第一帧的 rAF 之后、同一帧里）把这条动画 `finish()`，
// 它的 `finished` 回调就落在「两帧之间」。之后选歌页必须露面：`is-dormant` 摘掉、可见、不透明度回到 1。
//
// 拔线：把 `finished.then` 里「已经不在挂起 / 被盖」的守卫去掉 → 本条红。

import { expect, test } from '@playwright/test'
import { DEFAULT_FIXTURE, advanceLoaderClock, installDifficultyDelayHook, installFocusStub, installLoaderClock, loaderOsz, loaderRoot, openLibraryWith, startFromSelect } from './helpers/loader16b'
import { collectPageErrors } from './helpers/pageErrors'

test.setTimeout(90_000)
test.use({ viewport: { width: 1280, height: 720 } })

test('245：挂起的淡出在恢复两帧之间走完，选歌页仍然露面', async ({ page }) => {
  await installLoaderClock(page)
  await installFocusStub(page)
  await installDifficultyDelayHook(page)
  const errors = collectPageErrors(page)
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))

  const root = page.getByTestId('song-select')
  await startFromSelect(page)
  await expect(loaderRoot(page)).toBeVisible()
  await expect(root).toHaveAttribute('data-suspended', 'true')

  // 把挂起的淡出（31 个关键帧、根节点上、`fill: forwards`）停在途中；并布好「恢复第一帧之后、第二帧之前」把它走完的钩子。
  const armed = await root.evaluate((el) => {
    const fade = el.getAnimations().find((a) => a.effect instanceof KeyframeEffect && a.effect.getKeyframes().length === 31 && a.playState === 'running')
    if (!fade) return false
    fade.pause()
    const observer = new MutationObserver(() => {
      if (el.getAttribute('data-suspended') !== 'false') return
      observer.disconnect()
      // 与 `SongSelect` 的恢复第一帧同一帧、排在它的 rAF 之后：`wake()` 已经跑过，第二帧还没到。
      requestAnimationFrame(() => fade.finish())
    })
    observer.observe(el, { attributes: true, attributeFilter: ['data-suspended'] })
    return true
  })
  expect(armed, '挂起的淡出动画在途中').toBe(true)

  await page.getByTestId('loader-back').click()
  await advanceLoaderClock(page, 400)

  await expect(root).toBeVisible({ timeout: 10_000 })
  await expect(root).not.toHaveClass(/is-dormant/)
  await expect.poll(async () => root.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 5_000 }).toBeGreaterThan(0.99)
  await expect(loaderRoot(page)).toHaveCount(0)
  expect(errors).toEqual([])
})
