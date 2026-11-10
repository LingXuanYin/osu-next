// 46j 端到端：系统「减少动效」偏好不改变界面动效（票 46j；决策地图 Q8 裁定 (3)）。
//
// 每屏一条用例，比法见 tests/helpers/reducedMotion46j.ts 头注释。本文件放暂停层与失败层、工具栏、设置页三屏；
// 主菜单按钮与 logo 在 05f 的 U12，结算页在 46g 的减弱动效那条。

import { test, expect, type Page } from '@playwright/test'
import { DEFAULT_FIXTURE, loaderOsz, openLibraryWith, startFromSelect } from './helpers/loader16b'
import { failerOsz } from './helpers/failFixtures'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { readBothPreferences, readSettingsBreath, readToolbarBreath, settleButtonTransitions } from './helpers/reducedMotion46j'

/** 按钮上的过渡读数：字距（悬停时到 1.4 px，过渡中是中间值）、`::before` 的不透明度、`::after` 的宽度。 */
interface ButtonAt {
  readonly letterSpacing: string
  readonly beforeOpacity: string
  readonly afterWidth: string
}

/** 悬停之后按这些 CSS 过渡的 currentTime（毫秒）读。最长的过渡是 300 ms。 */
const BUTTON_STEPS_MS = [60, 150, 300] as const

/**
 * 先把指针移开、等上一次悬停留下的过渡落定，再悬停 `hoverTestId`，然后对 `rootTestId` 下所有按钮的 CSS 过渡统一定到同一个 currentTime 读一次。
 * 悬停之后过渡是实时进行的：第一次读就在同一段脚本里 pause 并定格，之后的读数只改 currentTime。
 * 起点必须是静止态：正在走的过渡被打断时，新过渡从它当下的值起步，那个值取决于真实时间（第一次绿跑：quit 按钮 ::before 差 0.0025）。
 */
async function readHoveredButtons(page: Page, rootTestId: string, hoverTestId: string): Promise<ButtonAt[][]> {
  await page.mouse.move(2, 2)
  await settleButtonTransitions(page, rootTestId)
  await page.getByTestId(hoverTestId).hover({ force: true })
  const out: ButtonAt[][] = []
  for (const ms of BUTTON_STEPS_MS) {
    out.push(
      await page.evaluate(
        ({ rootTestId, ms }) => {
          const root = document.querySelector(`[data-testid="${rootTestId}"]`) as HTMLElement
          const buttons = Array.from(root.querySelectorAll<HTMLElement>('.menu-button'))
          // 先冲掉挂起的样式变化再定格：过渡是在样式冲刷时生成的，晚于下面的 pin 生成的过渡不会被定格，
          // 之后按真实时间走，两次运行的读数就对不上（46j 第一次绿跑：失败层 quit 按钮在 60 ms 处差了 0.0015 px）。
          void document.documentElement.offsetWidth
          for (const anim of document.getAnimations()) {
            const target = (anim.effect as KeyframeEffect | null)?.target
            if (target && buttons.some((b) => b.contains(target))) {
              anim.pause()
              anim.currentTime = ms
            }
          }
          return buttons.map((b) => ({
            letterSpacing: getComputedStyle(b.querySelector('.label') as HTMLElement).letterSpacing,
            beforeOpacity: getComputedStyle(b, '::before').opacity,
            afterWidth: getComputedStyle(b, '::after').width,
          }))
        },
        { rootTestId, ms },
      ),
    )
  }
  return out
}

/** 游玩中按 Escape 暂停，悬停「重试」。开局之后 20 s 才有第一个圆，按到暂停层出现为止（与 21b-1 的 pauseAgainAfterResume 同一写法）。 */
async function readPauseMenu(page: Page): Promise<ButtonAt[][]> {
  await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
  await startFromSelect(page)
  await waitForGameplayPlaying(page)
  const menu = page.getByTestId('pause-menu')
  await expect(async () => {
    if ((await menu.count()) === 0) await page.keyboard.press('Escape')
    await expect(menu).toBeVisible({ timeout: 300 })
  }).toPass({ timeout: 10_000, intervals: [300] })
  return readHoveredButtons(page, 'pause-menu', 'pause-restart')
}

/** 失败层：一局不按，等它失败，悬停「重试」。 */
async function readFailMenu(page: Page): Promise<ButtonAt[][]> {
  await openLibraryWith(page, failerOsz())
  await startFromSelect(page)
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 30_000 })
  return readHoveredButtons(page, 'fail-menu', 'fail-retry')
}

test('暂停层与失败层：系统减少动效时，按钮的悬停过渡照常播（与 no-preference 同一时刻读数相等）', async ({ browser }, testInfo) => {
  test.setTimeout(300_000)
  const { reduce, noPreference } = await readBothPreferences(browser, testInfo, async (page) => ({
    pause: await readPauseMenu(page),
    fail: await readFailMenu(page),
  }))
  expect(reduce.pause, '暂停层：悬停按钮的过渡读数应与 no-preference 相等').toEqual(noPreference.pause)
  expect(reduce.fail, '失败层：悬停按钮的过渡读数应与 no-preference 相等').toEqual(noPreference.fail)
  // 非空洞：no-preference 下悬停中的按钮字距确实在过渡（否则两边都定在终态也会相等）。
  expect(new Set(noPreference.pause.map((step) => step[1].letterSpacing)).size, '暂停层：悬停按钮的字距应随过渡变化').toBeGreaterThan(1)
  expect(new Set(noPreference.fail.map((step) => step[0].letterSpacing)).size, '失败层：悬停按钮的字距应随过渡变化').toBeGreaterThan(1)
})

test('工具栏：系统减少动效时，点唱机按钮的拍点呼吸照常播（与 no-preference 同一时刻读数相等）', async ({ browser }, testInfo) => {
  test.setTimeout(180_000)
  const { reduce, noPreference } = await readBothPreferences(browser, testInfo, readToolbarBreath)
  expect(reduce, '点唱机按钮的不透明度读数应与 no-preference 相等').toEqual(noPreference)
  expect(new Set(noPreference).size, 'no-preference 下不透明度应随拍变化（否则两边都静止也会相等）').toBeGreaterThan(1)
})

test('设置页：系统减少动效时，背景光晕的拍点呼吸照常播（与 no-preference 同一时刻读数相等）', async ({ browser }, testInfo) => {
  test.setTimeout(180_000)
  const { reduce, noPreference } = await readBothPreferences(browser, testInfo, readSettingsBreath)
  expect(reduce, '设置页背景光晕的不透明度读数应与 no-preference 相等').toEqual(noPreference)
  expect(new Set(noPreference).size, 'no-preference 下不透明度应随拍变化（否则两边都静止也会相等）').toBeGreaterThan(1)
})
