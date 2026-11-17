// 99：结算页有谱面背景（官方 `ResultsScreen : ScreenWithBeatmapBackground`，`ResultsScreen.cs:40`）。
//
// 官方（`pinned-b11b274d`）：`ResultsScreen.cs:42` `BACKGROUND_BLUR = 10`；`OnEntering`（`:395-406`）`b.BlurAmount.Value = BACKGROUND_BLUR; b.FadeColour(OsuColour.Gray(0.5f), 250)`；
// `ScreenWithBeatmapBackground.cs:12-14` 背景是谱面的 `BackgroundScreenBeatmap`；`OsuScreen.cs:97` 视差系数缺省 1。
//
// 本 spec 钉的是用户看得到的结果：结算页（刚打完一局）与成绩详情页（排行榜点开的同一个组件）都有背景层，背景图在，模糊 10、亮度 0.5，
// 在视差容器（`data-parallax="background"`）里、不挡指针、在内容之下；指针一动背景的变换随之变（视差系数 1，`parallax.test.mts` 钉数值）。
//
// 拔线：`Results.svelte` 去掉背景层 ⇒ 所有 `results-background` 断言红；`App.svelte` 不把背景字节传给结算页 ⇒ 没有 `img.bg-img`，红；
//       模糊或亮度写错 ⇒ filter 读数红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { DEFAULT_FIXTURE, installFocusStub, loaderOsz, openLibraryWith, reloadAndSelectFirst, seedReplayScore, startFromSelect, type LoaderFixture } from './helpers/loader16b'

test.setTimeout(180_000)
test.use({ viewport: { width: 1280, height: 720 } })

/** 谱面：音轨 8 s，第一个物件在 2 s，共 4 个，带一张纯色背景图（`loaderOsz` 的 `bg.png`）。 */
const MAP: LoaderFixture = { ...DEFAULT_FIXTURE, setId: 949900, title: '99 Results Background', audioSeconds: 8, objectMs: 2_000, objectCount: 4, background: true }

async function selectAutoplay(page: Page): Promise<void> {
  await openSongSelectMods(page)
  const clear = page.getByTestId('mod-deselect-all')
  if (await clear.isEnabled()) await clear.click()
  await page.getByTestId('mod-chip-at').click()
  await expect(page.getByTestId('mod-chip-at')).toHaveClass(/active/)
  await closeSongSelectMods(page)
}

interface Reading {
  readonly hasImage: boolean
  readonly imageBackgroundOk: boolean
  readonly filter: string
  readonly inParallax: boolean
  readonly pointerEvents: string
  readonly belowContent: boolean
}

/** 背景层此刻的读数：`results-background` 在、里面有图、filter、是否在视差容器里、不接收指针事件、画在结算内容之下。 */
async function readBackground(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="results-background"]') as HTMLElement | null
    if (!root) throw new Error('没有 results-background')
    const stage = root.querySelector('.bg-stage') as HTMLElement
    const img = root.querySelector('img.bg-img') as HTMLImageElement | null
    const card = document.querySelector('[data-testid="results-card"]') as HTMLElement
    const rootBox = root.getBoundingClientRect()
    // 画在结算内容之下：临时让背景层接收指针事件，在成绩卡的中心取最上面的元素——不是背景层里的东西、而是卡里的东西。
    const cardBox = card.getBoundingClientRect()
    const previous = root.style.pointerEvents
    root.style.pointerEvents = 'auto'
    const topmost = document.elementFromPoint(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
    root.style.pointerEvents = previous
    return {
      hasImage: img !== null,
      imageBackgroundOk: rootBox.width >= innerWidth - 1 && rootBox.height >= innerHeight - 1,
      filter: getComputedStyle(stage).filter,
      inParallax: root.querySelector('[data-parallax="background"]') !== null,
      pointerEvents: getComputedStyle(root).pointerEvents,
      belowContent: topmost !== null && !root.contains(topmost) && card.contains(topmost),
    }
  })
}

async function expectBackground(page: Page, where: string): Promise<void> {
  await expect(page.getByTestId('results-background'), `${where}：有背景层`).toHaveCount(1)
  // 进场 250 ms 过渡之后落到 blur 10 / brightness 0.5（官方 `BACKGROUND_BLUR` 与 `Gray(0.5)`）。
  await expect.poll(async () => (await readBackground(page)).filter, { message: `${where}：filter`, timeout: 10_000 }).toMatch(/blur\(10px\)/)
  const r = await readBackground(page)
  expect(r.filter, `${where}：亮度 0.5`).toMatch(/brightness\(0\.5\)/)
  expect(r.hasImage, `${where}：谱面背景图在`).toBe(true)
  expect(r.imageBackgroundOk, `${where}：盖满视口`).toBe(true)
  expect(r.inParallax, `${where}：在视差容器里`).toBe(true)
  expect(r.pointerEvents, `${where}：不挡指针`).toBe('none')
  expect(r.belowContent, `${where}：在结算内容之下`).toBe(true)
}

test('刚打完一局的结算页：谱面背景模糊 10、亮度 0.5，在视差容器里；指针移动时背景随视差变换', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await openLibraryWith(page, loaderOsz(MAP))
  await selectAutoplay(page)
  await startFromSelect(page)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 90_000 })
  await expectBackground(page, '结算页')

  // 视差：指针从一角移到另一角，背景内容的变换随之变（视差开关默认开；官方系数 1、amount 0.02，数值见 parallax.test.mts）。
  const transformOf = () => page.getByTestId('results-background-parallax').evaluate((el) => (el as HTMLElement).style.transform)
  await page.mouse.move(40, 40)
  await expect.poll(transformOf, { timeout: 5_000 }).not.toBe('')
  const before = await transformOf()
  await page.mouse.move(1240, 680, { steps: 8 })
  await expect.poll(transformOf, { message: '指针移动之后背景的视差变换变了', timeout: 5_000 }).not.toBe(before)
  expect(errors).toEqual([])
})

test('成绩详情页（排行榜点开的同一个 Results）：同样有谱面背景', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await openLibraryWith(page, loaderOsz({ ...MAP, setId: 949901, title: '99 Results Background Detail' }))
  await seedReplayScore(page, [])
  await reloadAndSelectFirst(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1, { timeout: 20_000 })
  await page.getByTestId('score-row').first().click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
  await expectBackground(page, '成绩详情页')
  expect(errors).toEqual([])
})
