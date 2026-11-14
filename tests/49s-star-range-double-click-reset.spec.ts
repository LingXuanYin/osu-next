// 49s：星级范围滑块双击端点复位到默认值。
//
// 官方（`pinned-b11b274d`）：`ShearedSliderBar.cs:102-112` 的端点 `OnDoubleClicked = () => { if (!Current.Disabled) Current.SetDefault(); }`，`ShearedNub.cs:216-221` 的 `OnDoubleClick`
// 在端点上触发它；默认值 `OsuConfigManager.cs:49-50`（`DisplayStarsMinimum` 0、`DisplayStarsMaximum` 10.1）。复位只动被双击的那一端，另一端经 `ShearedRangeSlider.cs:167-168` 的联动保持
// （下界回 0 ⇒ 上界 = max(0.1, 上界) 不变；上界回 10.1 ⇒ 下界 = min(10.0, 下界) 不变）。
//
// 走真实指针：拖端点到约 3.0 / 6.0，再双击端点；读原生 range 的值（键盘 / 读屏用的那个）、端点上的字、列表里真的剩下哪些难度，以及刷新之后读回的设置。
// 夹具借 34d 的星级拉得开的四个难度。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { reloadToSongSelect } from './helpers/navigation'
import { buildOsz34d, starsOf34d, type Set34d } from './helpers/search34d'
import { openLibrary } from './helpers/songSelect43m'
import { openSongSelectOptions } from './helpers/songSelect43d'
import { difficultyRow } from './helpers/songSelect43o'
import { dismissNotifications, holdConfirm } from './helpers/songSelect43v'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(90_000)

/** 四个难度的星级拉得开：两份在 4 星以下、一份在 4 与 10.1 之间、一份在 10.1 以上。 */
const STAR_SET: Set34d = {
  key: '49sstars',
  setId: 876493,
  title: '49s Stars Title',
  artist: '49s Stars Artist',
  creator: 'Cr-49s',
  diffs: [
    { version: '49s-E', mode: 'osu', spacing: 600, objects: 20 },
    { version: '49s-N', mode: 'osu', spacing: 300, objects: 40 },
    { version: '49s-H', mode: 'osu', spacing: 150, objects: 120, jump: true },
    { version: '49s-X', mode: 'osu', spacing: 100, objects: 150, jump: true },
  ],
}

type Bound = 'lower' | 'upper'
const nubOf = (page: Page, bound: Bound) => page.locator(`.ss-star-range-nub[data-bound="${bound}"]`)
const inputOf = (page: Page, bound: Bound) => page.getByTestId(`star-range-${bound}`)

/** 端点移动有 250 ms 的缓动（官方 `ShearedSliderBar.cs:202`）：量位置之前等页面上的动画走完。 */
async function animationsDone(page: Page): Promise<void> {
  await page.getByTestId('star-range').evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined))))
}

/** 真实指针：按在端点中心、拖到「该端点行程的 `fraction`」处再松开。 */
async function dragNub(page: Page, bound: Bound, fraction: number): Promise<void> {
  await animationsDone(page)
  const track = await page.getByTestId('star-range-track').boundingBox()
  const nub = await nubOf(page, bound).boundingBox()
  if (!track || !nub) throw new Error('找不到星级滑块')
  const y = nub.y + nub.height / 2
  await page.mouse.move(nub.x + nub.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(track.x + nub.width / 2 + (track.width - nub.width) * fraction, y, { steps: 12 })
  await page.mouse.up()
}

/** 真实指针双击端点中心。 */
async function doubleClickNub(page: Page, bound: Bound): Promise<void> {
  await animationsDone(page)
  const box = await nubOf(page, bound).boundingBox()
  if (!box) throw new Error(`找不到 ${bound} 端点`)
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
}

/** 列表里应当剩下的版本名：星级在 [lower, upper] 之内（两端闭；上界 10.1 是不限）。 */
function expectedVersions(stars: ReadonlyMap<string, number>, lower: number, upper: number): string[] {
  return [...stars].filter(([, star]) => star >= lower && (upper >= 10.1 || star <= upper)).map(([version]) => version)
}

async function expectListShows(page: Page, stars: ReadonlyMap<string, number>, shown: readonly string[]): Promise<void> {
  await expect(page.getByTestId('search-match-count')).toHaveText(`${shown.length} 个匹配`)
  for (const version of stars.keys()) await expect(difficultyRow(page, version), version).toHaveCount(shown.includes(version) ? 1 : 0)
}

test('双击下端点：下限回 0、上限不动、列表按新区间筛选；双击上端点：上限回「∞」；刷新后读回的是复位后的值', async ({ page }) => {
  const errors = collectPageErrors(page)
  const stars = await starsOf34d(STAR_SET)
  // 前提：两份在 4 星以下、一份在 4 与 10 之间、一份在 10.1 以上，否则分不出下限 3 与复位的差别。
  expect(stars.get('49s-N')!).toBeLessThan(3.9)
  expect(stars.get('49s-E')!).toBeLessThan(stars.get('49s-N')!)
  expect(stars.get('49s-H')!).toBeGreaterThan(4.1)
  expect(stars.get('49s-X')!).toBeGreaterThan(10.1)
  await openLibrary(page, [buildOsz34d(STAR_SET)], 4)
  await dismissNotifications(page)

  // 拖下限到约 3.0、上限到约 6.0。
  await dragNub(page, 'lower', 3 / 10)
  await dragNub(page, 'upper', 6 / 10.1)
  const lowerV = Number(await inputOf(page, 'lower').inputValue())
  const upperV = Number(await inputOf(page, 'upper').inputValue())
  expect(Math.abs(lowerV - 3), `下限 ${lowerV}`).toBeLessThanOrEqual(0.2)
  expect(Math.abs(upperV - 6), `上限 ${upperV}`).toBeLessThanOrEqual(0.2)
  await expectListShows(page, stars, expectedVersions(stars, lowerV, upperV))
  expect(expectedVersions(stars, lowerV, upperV), '前提：这个区间筛掉了低星与超高星的难度').not.toEqual(expectedVersions(stars, 0, upperV))

  // 双击下端点：下限 0，上限还是 upperV，列表按 [0, upperV] 筛。
  await doubleClickNub(page, 'lower')
  await expect(inputOf(page, 'lower')).toHaveValue('0')
  await expect(nubOf(page, 'lower')).toContainText('0.0')
  await expect(inputOf(page, 'upper'), '另一端不变').toHaveValue(String(upperV))
  await expect(nubOf(page, 'upper')).toContainText(upperV.toFixed(1))
  await expectListShows(page, stars, expectedVersions(stars, 0, upperV))

  // 刷新：读回的是复位后的值（下限默认、上限仍是拖到的那个）。
  await reloadToSongSelect(page)
  await expect(inputOf(page, 'lower')).toHaveValue('0')
  await expect(inputOf(page, 'upper')).toHaveValue(String(upperV))

  // 双击上端点：上限回 10.1，端点上写「∞」，四份都在。
  await doubleClickNub(page, 'upper')
  await expect(inputOf(page, 'upper')).toHaveValue('10.1')
  await expect(nubOf(page, 'upper')).toContainText('∞')
  await expect(inputOf(page, 'lower')).toHaveValue('0')
  await expectListShows(page, stars, expectedVersions(stars, 0, 10.1))
  await reloadToSongSelect(page)
  await expect(inputOf(page, 'lower')).toHaveValue('0')
  await expect(inputOf(page, 'upper')).toHaveValue('10.1')
  await expect(nubOf(page, 'upper')).toContainText('∞')
  expect(errors).toEqual([])
  // 拔线：`StarRangeSlider.svelte` 去掉 `ondblclick` ⇒ 双击之后下限仍是 lowerV，`toHaveValue('0')` 红；
  //   复位时两端都写默认值 ⇒ 「另一端不变」红；复位不走 `onchange` ⇒ 列表与刷新后的读数红。
})

test('只有双击在端点上才复位：在轨道的空处双击，只是第一下点按把最近的端点跳过去，不再复位', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openLibrary(page, [buildOsz34d(STAR_SET)], 4)
  await dismissNotifications(page)
  await dragNub(page, 'lower', 3 / 10)
  await dragNub(page, 'upper', 6 / 10.1)
  await animationsDone(page)
  const track = (await page.getByTestId('star-range-track').boundingBox())!
  const lowerNub = (await nubOf(page, 'lower').boundingBox())!
  const upperNub = (await nubOf(page, 'upper').boundingBox())!
  // 两个端点之间、靠近下端点那一侧的空处：点按落在下界的一侧（中点及其左侧归下界），跳到指针处。
  const x = lowerNub.x + lowerNub.width + ((upperNub.x - lowerNub.x - lowerNub.width) * 0.25)
  const y = track.y + track.height / 2
  await page.mouse.dblclick(x, y)
  await animationsDone(page)
  const lowerV = Number(await inputOf(page, 'lower').inputValue())
  expect(lowerV, `下限跳到指针处，读到 ${lowerV}，不是默认值 0`).toBeGreaterThan(3.2)
  expect(Number(await inputOf(page, 'upper').inputValue()), '上限没动').toBeLessThan(10.1)
  expect(errors).toEqual([])
})

test('滑块禁用时（库是空的）双击端点，值不变', async ({ page }) => {
  const errors = collectPageErrors(page)
  const stars = await starsOf34d(STAR_SET)
  await openLibrary(page, [buildOsz34d(STAR_SET)], 4)
  await dismissNotifications(page)
  await dragNub(page, 'lower', 3 / 10)
  await dragNub(page, 'upper', 6 / 10.1)
  const lowerV = await inputOf(page, 'lower').inputValue()
  const upperV = await inputOf(page, 'upper').inputValue()
  expect(Number(lowerV)).toBeGreaterThan(2.7)
  expect(Number(upperV)).toBeLessThan(6.3)
  await expectListShows(page, stars, expectedVersions(stars, Number(lowerV), Number(upperV)))

  // 删掉唯一的集合：库空 ⇒ 筛选栏整条禁用（`controlsDisabled`），滑块带着刚才的值留在那里。
  // 走页脚「选项」里的「删除整份谱面集」：它删的是当前选中的集合，不依赖集合面板此刻有没有挂载在可见范围里（星级区间筛过之后列表只剩两行）。
  await openSongSelectOptions(page)
  await page.getByTestId('options-delete-set').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('empty-library')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('song-select-controls')).toHaveClass(/is-disabled/)
  await expect(inputOf(page, 'lower')).toBeDisabled()
  await expect(inputOf(page, 'lower')).toHaveValue(lowerV)
  await expect(inputOf(page, 'upper')).toHaveValue(upperV)

  await doubleClickNub(page, 'lower')
  await doubleClickNub(page, 'upper')
  await page.waitForTimeout(300)
  await expect(inputOf(page, 'lower'), '禁用：双击下端点不复位').toHaveValue(lowerV)
  await expect(inputOf(page, 'upper'), '禁用：双击上端点不复位').toHaveValue(upperV)
  await reloadToSongSelect(page)
  await expect(inputOf(page, 'lower')).toHaveValue(lowerV)
  await expect(inputOf(page, 'upper')).toHaveValue(upperV)
  expect(errors).toEqual([])
  // 拔线：`onDoubleClick` 去掉 `disabled` 的判断 ⇒ 禁用时双击也复位，两条 `toHaveValue` 红。
})
