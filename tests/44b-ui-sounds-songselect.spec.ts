// 44 段 B：选歌页的界面音效——随机的转盘声 / 选中声 / 错误音、轮播激活音与键盘遍历音、开始游玩确认音、详情标签、Mods 浮层
// （各列进场音、mod 开关音、收起音）、Options 弹层、H 表的悬停与点击、排行榜进场 swish、星级范围滑块的刻度音。
//
// 运行：node tools/local/e2e.mjs 44b 42450 --gpu tests/44b-ui-sounds-songselect.spec.ts
//
// 读数：只读钩子 `window.__owUiSounds()`（`tests/helpers/uiSounds44.ts`）。它记的是「被要求播放」的每一次触发，不测音质，只断言触发条件与计数。
// 官方出处（`pinned-b11b274d`）与「行 → 断言 → 拔线」对照在 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/segB/rules-segB.md`；
// 公式与节流常量的单测在 `src/screens/songSelectSounds.test.mts`。这里只证明接线：每个出声点真的接到了产品的事件上，官方不出声的地方真的没响。
// 每条用例对应对照表里的一行（或一组同构的行），接线一拔就红；同一条用例里不放两个互相独立的接线，这样每一行的拔线结果各自可读。
//
// 夹具：三个集合（Aa / Bb / Cc）各三个难度，与 43h 同一套布局（标题排序、不分组；空选随机钉成 0 ⇒ AaFirst）；随机源 `__ow35cRandom` 钉成可控队列。
// 期望值取官方常量（音高 ±2% / ±1%、转盘声 1 + 面板数 / 200、列序号公式、30 ms 共用时间戳……），不 import 产品代码。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { selectOption } from './helpers/dropdown'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { clickUnlessSelected, selectDifficulty } from './helpers/songSelect43o'
import { blurToBody } from './helpers/songSelect43l'
import { closeSongSelectMods, openSongSelectMods, openSongSelectOptions } from './helpers/songSelect43d'
import { byTag, clearUiSounds, playsOf, readUiSounds, uiSoundsAfterSettle, waitForUiSounds, type UiSoundEvent } from './helpers/uiSounds44'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(150_000)

// ───────────────────────────────────────────────────────────────────────────────────────────
// 夹具与工具
// ───────────────────────────────────────────────────────────────────────────────────────────

const ARTIST = '44b-agent'
type SetKey = 'Aa' | 'Bb' | 'Cc'
const SET_IDS: Record<SetKey, number> = { Aa: 844201, Bb: 844202, Cc: 844203 }
const ORDINALS = ['First', 'Second', 'Third'] as const

function buildOsu(opts: { title: string; version: string; setId: number; x: number }): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:${opts.title}
TitleUnicode:${opts.title}
Artist:${ARTIST}
ArtistUnicode:${ARTIST}
Creator:${ARTIST}
Version:${opts.version}
Source:44b source
Tags:44b sounds
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${opts.x},100,300,5,0,0:0:0:0:
`
}

/** 0.5 秒静音 WAV。 */
function silentWav(): Uint8Array {
  const dataBytes = 22050 * 2
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true)
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true)
  view.setUint32(12, 0x20746d66, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true)
  view.setUint32(28, 44100 * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x61746164, true)
  view.setUint32(40, dataBytes, true)
  return bytes
}

function setOsz(key: SetKey, difficulties: number = 3): { name: string; mimeType: string; buffer: Buffer } {
  const files: Record<string, Uint8Array> = { 'audio.wav': silentWav() }
  ORDINALS.slice(0, difficulties).forEach((ord, i) => {
    const osu = buildOsu({ title: `${key} 44b`, version: `${key}${ord}`, setId: SET_IDS[key], x: 100 + 40 * i })
    files[`${key.toLowerCase()}${i + 1}.osu`] = new TextEncoder().encode(osu)
  })
  return { name: `44b-${key}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** 带队列与计数的随机源（`addInitScript`：先于页面脚本挂上；与 43h 同一个手法）。 */
async function pinRandomQueue(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = globalThis as { __ow35cRandom?: () => number; __ow44bCalls?: number; __ow44bQueue?: number[] }
    w.__ow44bCalls = 0
    w.__ow44bQueue = []
    w.__ow35cRandom = () => {
      w.__ow44bCalls = (w.__ow44bCalls ?? 0) + 1
      return w.__ow44bQueue?.shift() ?? 0
    }
  })
}

async function queueRandom(page: Page, ...values: number[]): Promise<void> {
  await page.evaluate((vs) => {
    ;(globalThis as { __ow44bQueue?: number[] }).__ow44bQueue!.push(...vs)
  }, values)
}

async function randomCalls(page: Page): Promise<number> {
  return page.evaluate(() => (globalThis as { __ow44bCalls?: number }).__ow44bCalls ?? 0)
}

async function frames(page: Page, n = 2): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count
        const tick = (): void => {
          left -= 1
          if (left <= 0) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    n,
  )
}

/** 空库进选歌页 → 一次批量导入 Aa / Bb / Cc ⇒ 空选随机 1 次（钉 0）⇒ AaFirst。 */
async function startWithThreeSets(page: Page): Promise<void> {
  await pinRandomQueue(page)
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles([setOsz('Aa'), setOsz('Bb'), setOsz('Cc')])
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible()
  await expect(page.getByTestId('random-button')).toBeEnabled()
  await expect.poll(() => randomCalls(page)).toBe(1)
  await expectActive(page, 'AaFirst')
}

const activeRow = (page: Page): Locator => page.locator('.ss-row.active')

async function expectActive(page: Page, version: string): Promise<void> {
  await frames(page)
  await expect(activeRow(page)).toHaveCount(1)
  await expect(activeRow(page)).toContainText(version)
}

const randomButton = (page: Page): Locator => page.getByTestId('random-button')

const events = async (page: Page): Promise<UiSoundEvent[]> => [...(await readUiSounds(page)).events]
const tagged = async (page: Page, tag: string): Promise<UiSoundEvent[]> => byTag(await events(page), tag)

/** 把指针挪到没有任何被测控件的空白处（右下角的页脚空档），并等过 20 ms 的全局悬停节流，让随后的进入是真的「进入」。 */
async function parkPointer(page: Page): Promise<void> {
  await page.mouse.move(640, 700)
  await page.waitForTimeout(60)
}

/** 悬停一个控件，返回它这一次引起的、带该来源标记的悬停触发（`hover:*`）。 */
async function hoverOf(page: Page, target: Locator, tag: string): Promise<UiSoundEvent[]> {
  await parkPointer(page)
  await clearUiSounds(page)
  await target.hover()
  await page.waitForTimeout(120)
  return playsOf(await tagged(page, tag)).filter((e) => e.sample.startsWith('hover:'))
}

/** 嵌在另一个有悬停音的控件里的控件（色块条在集合面板里）：先让指针进外层（外层的悬停音占用时间戳），等过 60 ms，再移到内层，返回内层这一次的悬停触发。 */
async function hoverWithin(page: Page, outer: Locator, inner: Locator, tag: string): Promise<UiSoundEvent[]> {
  await parkPointer(page)
  const box = (await outer.boundingBox())!
  await page.mouse.move(box.x + 6, box.y + 6)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await inner.hover()
  await page.waitForTimeout(120)
  return playsOf(await tagged(page, tag)).filter((e) => e.sample.startsWith('hover:'))
}

/** 点击一个控件（先悬停，等过 100 ms，再点——人手的悬停与点击之间不会小于 30 ms，E14 的共用时间戳才不会吞掉开关音），返回点击瞬间之后带该来源标记的全部触发。 */
async function clickOf(page: Page, target: Locator, tag: string): Promise<UiSoundEvent[]> {
  await parkPointer(page)
  await target.hover()
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  await target.click()
  await page.waitForTimeout(120)
  return await tagged(page, tag)
}

/** 在一个（可能是禁用态的）控件上按下再抬起——禁用的原生按钮 Playwright 的 `click()` 不肯点，这里用真实鼠标事件。返回带该来源标记的触发。 */
async function mouseClickAt(page: Page, target: Locator, tag: string): Promise<UiSoundEvent[]> {
  await parkPointer(page)
  await clearUiSounds(page)
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(120)
  return await tagged(page, tag)
}

const selectClicks = (list: readonly UiSoundEvent[]): UiSoundEvent[] => list.filter((e) => e.sample.startsWith('select:') || e.sample === 'selectDisabled')

function expectHoverPitch(e: UiSoundEvent): void {
  expect(e.pitch).toBeGreaterThanOrEqual(0.98)
  expect(e.pitch).toBeLessThan(1.02)
}

function expectClickPitch(e: UiSoundEvent): void {
  expect(e.pitch).toBeGreaterThanOrEqual(0.99)
  expect(e.pitch).toBeLessThan(1.01)
}

/** 悬停 + 点击一个启用的控件：悬停音（样本集 `set`，音高 ±2%）一条，点击音（音高 ±1%）一条；`hoverOnly` 时点击音没有。 */
async function expectHoverAndClick(page: Page, target: Locator, tag: string, set: 'default' | 'button', hoverOnly = false): Promise<void> {
  const hover = await hoverOf(page, target, tag)
  expect(hover, `${tag} 悬停`).toHaveLength(1)
  expect(hover[0]!.sample).toBe(`hover:${set}`)
  expectHoverPitch(hover[0]!)
  const click = selectClicks(await clickOf(page, target, tag))
  if (hoverOnly) {
    expect(click, `${tag} 只悬停的控件点击无声`).toEqual([])
    return
  }
  expect(click, `${tag} 点击`).toHaveLength(1)
  expect(click[0]!.sample).toBe(`select:${set}`)
  expectClickPitch(click[0]!)
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// E1 / E2 随机（`BeatmapCarousel.cs:976-1018,1114-1166`；`SongSelect.cs:364-375`）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E1 Next：首次（无选中项）无声；Next 播转盘声（音高 1 + 面板数 / 200）再播选中声', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  // 导入后的空选随机（`SongSelect.cs:610-615`）之前没有选中项：官方 `:1013` 要求随机前后都有选中项才播，所以一声都没有。
  const afterImport = await events(page)
  expect(afterImport.filter((e) => ['carousel-spin', 'carousel-random-select', 'random-error'].includes(e.tag))).toEqual([])

  // AaFirst → CcFirst（0.5 ⇒ 集合池 [Bb, Cc] 取 Cc）。
  await clearUiSounds(page)
  await queueRandom(page, 0.5)
  await randomButton(page).click()
  await expect.poll(() => randomCalls(page)).toBe(2)
  await expectActive(page, 'CcFirst')
  await page.waitForTimeout(100)
  const spin = await tagged(page, 'carousel-spin')
  const pick = await tagged(page, 'carousel-random-select')
  expect(spin).toHaveLength(1)
  expect(spin[0]!.sample).toBe('carouselSpin')
  // 音高 = 1 + 面板数 / 200：面板数是正整数（AaFirst 与 CcFirst 隔着好几个面板，远小于 200 个）。
  const panels = (spin[0]!.pitch - 1) * 200
  expect(Math.abs(panels - Math.round(panels)), `面板数应为整数，实际 ${panels}`).toBeLessThan(1e-6)
  expect(Math.round(panels)).toBeGreaterThanOrEqual(2)
  expect(Math.round(panels)).toBeLessThanOrEqual(8)
  expect(pick).toHaveLength(1)
  expect(pick[0]!.sample).toBe('carouselRandom')
  expect(pick[0]!.pitch).toBe(1)
  expect(spin[0]!.seq, '先转盘声再选中声').toBeLessThan(pick[0]!.seq)
  expect(await tagged(page, 'random-error')).toEqual([])
  expect(errors).toEqual([])
})

test('E1 倒带：历史里有一项时 Shift+点击回到它，同样播转盘声与选中声', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await queueRandom(page, 0.5)
  await randomButton(page).click()
  await expect.poll(() => randomCalls(page)).toBe(2)
  await expectActive(page, 'CcFirst')

  await clearUiSounds(page)
  await randomButton(page).click({ modifiers: ['Shift'] })
  await expectActive(page, 'AaFirst')
  await page.waitForTimeout(100)
  const spin = await tagged(page, 'carousel-spin')
  expect(spin).toHaveLength(1)
  const panels = (spin[0]!.pitch - 1) * 200
  expect(Math.abs(panels - Math.round(panels))).toBeLessThan(1e-6)
  expect(Math.round(panels)).toBeGreaterThanOrEqual(2)
  expect(await tagged(page, 'carousel-random-select')).toHaveLength(1)
  expect(await tagged(page, 'random-error')).toEqual([])
  expect(errors).toEqual([])
})

test('E2 倒带：历史已空 ⇒ 一声错误音，选中项不动，没有转盘声', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await clearUiSounds(page)
  await randomButton(page).click({ modifiers: ['Shift'] })
  await frames(page, 3)
  await expectActive(page, 'AaFirst')
  const list = await tagged(page, 'random-error')
  expect(list).toHaveLength(1)
  expect(list[0]!.sample).toBe('error')
  expect(await tagged(page, 'carousel-spin')).toEqual([])
  expect(await tagged(page, 'carousel-random-select')).toEqual([])
  expect(errors).toEqual([])
})

test('E2 Next：只有一个集合（当前项）没有别的候选 ⇒ 一声错误音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await pinRandomQueue(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(setOsz('Aa', 1))
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible()
  await expect(randomButton(page)).toBeEnabled()
  await expectActive(page, 'AaFirst')
  await clearUiSounds(page)
  await randomButton(page).click()
  await frames(page, 3)
  await expectActive(page, 'AaFirst')
  const list = await tagged(page, 'random-error')
  expect(list).toHaveLength(1)
  expect(list[0]!.sample).toBe('error')
  expect(await tagged(page, 'carousel-spin')).toEqual([])
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E3 / E4 / E13 轮播激活音、键盘遍历音、开始游玩确认音
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E3 激活音：集合面板 select-expand、难度面板 select-difficulty、分组标题 select-group；不节流（同一时刻连点两次各响一次）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)

  await clearUiSounds(page)
  await page.getByTestId('beatmap-set').filter({ hasText: 'Bb 44b' }).click()
  await expectActive(page, 'BbFirst')
  let list = await tagged(page, 'carousel-activate:set')
  expect(list).toHaveLength(1)
  expect(list[0]!.sample).toBe('carouselExpand')

  await clearUiSounds(page)
  await selectDifficulty(page, { set: 'Bb 44b', version: 'BbSecond' })
  list = await tagged(page, 'carousel-activate:beatmap')
  expect(list).toHaveLength(1)
  expect(list[0]!.sample).toBe('carouselDifficulty')

  // 不节流：同一个任务里连续激活两次（官方 `:728` 的检查恒为真），各响一次。
  await clearUiSounds(page)
  await page.evaluate(() => {
    const set = [...document.querySelectorAll<HTMLElement>('[data-testid="beatmap-set"]')].find((el) => el.textContent?.includes('Cc 44b'))!
    set.click()
    set.click()
  })
  await page.waitForTimeout(100)
  list = await tagged(page, 'carousel-activate:set')
  expect(list, '同一时刻激活两次：各响一次（官方实际不节流）').toHaveLength(2)

  // 点分组标题：select-group 一次；点击音只此一个（Panel 的 `HoverSounds` 只悬停）。
  await selectOption(page.getByTestId('group-select'), 'artist')
  await expect(page.getByTestId('group-header')).toHaveCount(1)
  await clearUiSounds(page)
  await page.getByTestId('group-header').click()
  await page.waitForTimeout(100)
  list = await tagged(page, 'carousel-activate:group')
  expect(list).toHaveLength(1)
  expect(list[0]!.sample).toBe('carouselGroup')
  expect(selectClicks(await tagged(page, 'carousel-panel:group'))).toEqual([])
  expect(errors).toEqual([])
})

test('E4 键盘遍历音：只移光标（Home / End）播 select-difficulty，各隔 100 ms 都响；Enter 与走到下一个难度是激活（E3），不是遍历音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await blurToBody(page)

  // End：光标跳到最后一项（Cc 集合面板，不激活）⇒ 遍历音一声。
  await clearUiSounds(page)
  await page.keyboard.press('End')
  await frames(page, 3)
  let traversal = await tagged(page, 'carousel-traversal')
  expect(traversal).toHaveLength(1)
  expect(traversal[0]!.sample).toBe('carouselDifficulty')
  expect(await tagged(page, 'carousel-activate:set')).toEqual([])

  // 100 ms 之后的 Home：第二声（距上一次 ≥ 20 ms）。
  await page.waitForTimeout(100)
  await page.keyboard.press('Home')
  await frames(page, 3)
  traversal = await tagged(page, 'carousel-traversal')
  expect(traversal).toHaveLength(2)

  // Enter：激活光标所在的项（Aa 集合面板）⇒ E3 一次，遍历音不再增加（键盘激活走 E3，不走 E4）。
  await clearUiSounds(page)
  await page.keyboard.press('Enter')
  await frames(page, 3)
  expect(await tagged(page, 'carousel-activate:set')).toHaveLength(1)
  expect(await tagged(page, 'carousel-traversal')).toEqual([])

  // ↓ 从选中的 AaFirst 走到 AaSecond：官方 `Carousel.cs:623-625` 对难度面板直接激活，不播遍历音（`:626-632` 只在不激活时播）。
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  await page.keyboard.press('ArrowDown')
  await frames(page, 3)
  expect(await tagged(page, 'carousel-activate:beatmap')).toHaveLength(1)
  expect(await tagged(page, 'carousel-traversal')).toEqual([])
  expect(errors).toEqual([])
})

test('E13 开始游玩确认音：同一时刻连点两次「开始」只响一次（已在载入中不再播）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await clearUiSounds(page)
  await page.evaluate(() => {
    const start = document.querySelector<HTMLElement>('.ss-row.active [data-testid="start-difficulty"]')!
    start.click()
    start.click()
  })
  await waitForUiSounds(page, (e) => e.tag === 'confirm-selection')
  await page.waitForTimeout(400)
  const confirms = await tagged(page, 'confirm-selection')
  expect(confirms).toHaveLength(1)
  expect(confirms[0]!.sample).toBe('confirmSelection')
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E17 详情标签（`BeatmapDetailsArea.WedgeSelector.cs:105,112,121`）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E17 标签选中音：用户切换才播，点已选中的标签不播', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await clearUiSounds(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('ranking-tab')).toHaveAttribute('aria-selected', 'true')
  let picks = await tagged(page, 'details-tab-select')
  expect(picks).toHaveLength(1)
  expect(picks[0]!.sample).toBe('select:tab')

  await clearUiSounds(page)
  await page.getByTestId('ranking-tab').click()
  await page.waitForTimeout(120)
  expect(await tagged(page, 'details-tab-select')).toEqual([])

  await page.getByTestId('details-tab').click()
  await expect(page.getByTestId('details-tab')).toHaveAttribute('aria-selected', 'true')
  picks = await tagged(page, 'details-tab-select')
  expect(picks).toHaveLength(1)
  expect(errors).toEqual([])
})

test('E17 标签悬停：tab 样本集的悬停音（音高 ±2%）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  const hover = await hoverOf(page, page.getByTestId('ranking-tab'), 'details-tab')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:tab')
  expectHoverPitch(hover[0]!)
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E15 / 收起音 / E14（`ModSelectOverlay.cs:43-44,495-533`、`ModSelectPanel.cs:187-216`）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E15 Mods 各列进场音：预设列加每个未被过滤的类型列各一声（音高 / 音量 / 延迟 / 声像按列序号），弹出没有专属样本', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await clearUiSounds(page)
  await openSongSelectMods(page)
  const typeCount = await page.evaluate(() => new Set([...document.querySelectorAll('.ss-mod-chip')].map((c) => c.getAttribute('data-type'))).size)
  expect(typeCount).toBeGreaterThanOrEqual(3)

  const columns = (await events(page))
    .filter((e) => /^mod-column:\d+$/.test(e.tag))
    .sort((a, b) => Number(a.tag.split(':')[1]) - Number(b.tag.split(':')[1]))
  // 预设列（官方第一列，序号 0）+ 每个类型列各一条。
  expect(columns).toHaveLength(1 + typeCount)
  columns.forEach((e, k) => {
    expect(e.tag).toBe(`mod-column:${k}`)
    expect(e.sample).toBe('modColumnPopIn')
    // 官方 `ModSelectOverlay.cs:524-529`：progress = min(1, k / 5)；音量 = max(progress, 0.2)；音高 = 1.3 − progress × 0.3 + [0, 0.1)。
    const progress = Math.min(1, k / 5)
    expect(e.volume).toBeCloseTo(Math.max(progress, 0.2), 9)
    expect(e.pitch).toBeGreaterThanOrEqual(1.3 - progress * 0.3 - 1e-9)
    expect(e.pitch).toBeLessThan(1.3 - progress * 0.3 + 0.1)
    // 延迟随各列进场动画的错开：序号 k 延迟 30·k ms，预设列是 0（`ModSelectOverlay.cs:497-499`，49c 起预设列占序号 0；`modOverlayMotion.ts`）。
    expect(e.delayMs).toBe(30 * k)
    expect(e.pan).toBeGreaterThanOrEqual(-1)
    expect(e.pan).toBeLessThanOrEqual(1)
  })
  // 预设列在最左：声像最偏左。
  for (const e of columns.slice(1)) expect(e.pan).toBeGreaterThan(columns[0]!.pan)
  expect(await tagged(page, 'mod-overlay-pop-out')).toEqual([])
  expect(errors).toEqual([])
})

test('Mods 浮层收起音：收起播一声专属样本，弹出时没有，收起时各列进场音不再响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await openSongSelectMods(page)
  await clearUiSounds(page)
  await closeSongSelectMods(page)
  const outs = await tagged(page, 'mod-overlay-pop-out')
  expect(outs).toHaveLength(1)
  expect(outs[0]!.sample).toBe('modOverlayPopOut')
  expect((await events(page)).filter((e) => /^mod-column:/.test(e.tag))).toEqual([])
  expect(errors).toEqual([])
})

test('E14 mod 开关音：开 / 关；EZ → HR 只响被点的 HR 的开音；与悬停音共用 30 ms 时间戳；「全部取消」只响一声；条目只悬停不响点击音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await openSongSelectMods(page)
  const ez = page.getByTestId('mod-chip-ez')
  const hr = page.getByTestId('mod-chip-hr')

  // 开：EZ 激活 ⇒ 一声开音；条目是 `HoverSounds`（只悬停），没有点击音。
  let toggles = (await clickOf(page, ez, 'mod-toggle')).filter((e) => e.kind === 'play')
  expect(toggles).toHaveLength(1)
  expect(toggles[0]!.sample).toBe('checkOn')
  await expect(ez).toHaveAttribute('aria-pressed', 'true')
  expect(selectClicks(await tagged(page, 'mod-chip'))).toEqual([])

  // EZ → HR：HR 与 EZ 互斥，EZ 被顶掉；只响被点的 HR 的开音。
  toggles = (await clickOf(page, hr, 'mod-toggle')).filter((e) => e.kind === 'play')
  expect(toggles).toHaveLength(1)
  expect(toggles[0]!.sample).toBe('checkOn')
  await expect(hr).toHaveAttribute('aria-pressed', 'true')
  await expect(ez).toHaveAttribute('aria-pressed', 'false')

  // 关：再点 HR ⇒ 一声关音。
  toggles = (await clickOf(page, hr, 'mod-toggle')).filter((e) => e.kind === 'play')
  expect(toggles).toHaveLength(1)
  expect(toggles[0]!.sample).toBe('checkOff')

  // 共用 30 ms 时间戳：同一个任务里先悬停（占用时间戳）再点击，开关音被吞（官方 `ModSelectPanel.cs:205`），mod 照样切换。
  await parkPointer(page)
  await clearUiSounds(page)
  await page.evaluate(() => {
    const chip = document.querySelector<HTMLElement>('[data-testid="mod-chip-hr"]')!
    chip.dispatchEvent(new PointerEvent('pointerenter', { buttons: 0 }))
    chip.click()
  })
  await expect(hr).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(120)
  expect(await tagged(page, 'mod-chip'), '悬停音响了').toHaveLength(1)
  expect(await tagged(page, 'mod-toggle'), '30 ms 内的开关音被共用时间戳吞掉').toEqual([])

  // 「全部取消」：HR 与 DT 同时变，只响一声关音。
  await page.waitForTimeout(100)
  await page.getByTestId('mod-chip-dt').click()
  await expect(page.getByTestId('mod-chip-dt')).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(100)
  const deselect = (await clickOf(page, page.getByTestId('mod-deselect-all'), 'mod-toggle')).filter((e) => e.kind === 'play')
  expect(deselect).toHaveLength(1)
  expect(deselect[0]!.sample).toBe('checkOff')
  await expect(hr).toHaveAttribute('aria-pressed', 'false')
  expect(errors).toEqual([])
})

test('H Mods 浮层里的 mod 条目（官方 ModPanel : HoverSounds）：悬停音（default 样本集，音高 ±2%）；点击音没有（开关音是 E14）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await openSongSelectMods(page)
  const hover = await hoverOf(page, page.getByTestId('mod-chip-ez'), 'mod-chip')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:default')
  expectHoverPitch(hover[0]!)
  expect(errors).toEqual([])
})

test('E14 浮层关着时 mod 变化不响（官方样本播放被禁用）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hr').click()
  await expect(page.getByTestId('mod-chip-hr')).toHaveAttribute('aria-pressed', 'true')
  await closeSongSelectMods(page)
  await expect(page.getByTestId('footer-mods-summary')).toHaveClass(/is-visible/)
  await clearUiSounds(page)
  await page.getByTestId('footer-mods').click({ button: 'right' })
  await expect(page.getByTestId('footer-mods-summary')).not.toHaveClass(/is-visible/)
  await page.waitForTimeout(150)
  expect(await tagged(page, 'mod-toggle')).toEqual([])
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E22 Options 弹层（`OsuPopover.cs:53-54,64,74`）与 C14 Options 里的按钮
// ───────────────────────────────────────────────────────────────────────────────────────────
test('E22 Options 弹层弹出：一声（overlay-pop-in），收起的那一声此时还没有', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await clearUiSounds(page)
  await openSongSelectOptions(page)
  const pops = await tagged(page, 'options-popover-open')
  expect(pops).toHaveLength(1)
  expect(pops[0]!.sample).toBe('overlayPopIn')
  expect(await tagged(page, 'options-popover-close')).toEqual([])
  expect(errors).toEqual([])
})

test('E22 Options 弹层收起：一声（overlay-pop-out）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await openSongSelectOptions(page)
  await clearUiSounds(page)
  await page.getByTestId('footer-options-close').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  const pops = await tagged(page, 'options-popover-close')
  expect(pops).toHaveLength(1)
  expect(pops[0]!.sample).toBe('overlayPopOut')
  expect(errors).toEqual([])
})

test('C14 Options 里的按钮：通用按钮（OsuButton 缺省 `HoverClickSounds(Button)`），button 样本集悬停加点击；每个动作按钮都有', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await openSongSelectOptions(page)
  const ids = ['footer-import', 'footer-import-directory', 'options-delete-set', 'options-start', 'options-played', 'options-clear-scores', 'options-hide']
  for (const id of ids) {
    const hover = await hoverOf(page, page.getByTestId(id), 'options-action')
    expect(hover, `${id} 悬停`).toHaveLength(1)
    expect(hover[0]!.sample).toBe('hover:button')
  }
  const click = selectClicks(await clickOf(page, page.getByTestId('options-played'), 'options-action'))
  expect(click).toHaveLength(1)
  expect(click[0]!.sample).toBe('select:button')
  expectClickPitch(click[0]!)
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// H 表：页脚按钮、斜切按钮、斜切开关、轮播面板、可点击标签、色块条
// ───────────────────────────────────────────────────────────────────────────────────────────
for (const [testid, tag] of [
  ['footer-mods', 'footer-mods'],
  ['random-button', 'footer-random'],
  ['footer-options', 'footer-options'],
] as const) {
  test(`H 页脚按钮 ${testid}：悬停加点击（default 样本集，悬停 ±2%、点击 ±1%）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startWithThreeSets(page)
    await expectHoverAndClick(page, page.getByTestId(testid), tag, 'default')
    expect(errors).toEqual([])
  })
}

for (const [testid, tag] of [
  ['sort-direction', 'sort-direction'],
] as const) {
  test(`H 斜切按钮 ${testid}：悬停加点击（default 样本集）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startWithThreeSets(page)
    await expectHoverAndClick(page, page.getByTestId(testid), tag, 'default')
    expect(errors).toEqual([])
  })
}

for (const [testid, open] of [
  ['footer-mods-close', 'mods'],
  ['footer-options-close', 'options'],
] as const) {
  test(`H 斜切按钮 ${testid}（浮层里的关闭钮）：悬停加点击（default 样本集）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startWithThreeSets(page)
    if (open === 'mods') await openSongSelectMods(page)
    else await openSongSelectOptions(page)
    await expectHoverAndClick(page, page.getByTestId(testid), testid, 'default')
    expect(errors).toEqual([])
  })
}

test('H 斜切按钮 mod-deselect-all（Mods 页脚的「全部取消」）：没有选中 mod 时是禁用态——悬停不响、点击播禁用样本；有选中时悬停加点击', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await openSongSelectMods(page)
  const deselect = page.getByTestId('mod-deselect-all')
  await expect(deselect).toBeDisabled()
  expect(await hoverOf(page, deselect, 'mod-deselect-all')).toEqual([])
  const disabled = selectClicks(await mouseClickAt(page, deselect, 'mod-deselect-all'))
  expect(disabled).toHaveLength(1)
  expect(disabled[0]!.sample).toBe('selectDisabled')

  await page.getByTestId('mod-chip-ez').click()
  await expect(deselect).toBeEnabled()
  await page.waitForTimeout(120)
  await expectHoverAndClick(page, deselect, 'mod-deselect-all', 'default')
  expect(errors).toEqual([])
})

for (const [testid, tag] of [
  ['random-button', 'footer-random'],
  ['footer-mods', 'footer-mods'],
] as const) {
  test(`H 空库：禁用的页脚 ${testid} 悬停不响、点击播禁用样本`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await expect(page.getByTestId('empty-library')).toBeVisible()
    const target = page.getByTestId(testid)
    await expect(target).toBeDisabled()
    expect(await hoverOf(page, target, tag), `${testid} 禁用悬停不响`).toEqual([])
    const click = selectClicks(await mouseClickAt(page, target, tag))
    expect(click, `${testid} 禁用点击`).toHaveLength(1)
    expect(click[0]!.sample).toBe('selectDisabled')
    expect(errors).toEqual([])
  })
}

test('H 空库的导入按钮（通用按钮，button 样本集）：悬停加点击', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  const importButton = page.getByTestId('empty-library-import')
  const hover = await hoverOf(page, importButton, 'empty-library-import')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:button')
  await parkPointer(page)
  await importButton.hover()
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), importButton.click()])
  expect(chooser).toBeTruthy()
  const click = selectClicks(await tagged(page, 'empty-library-import'))
  expect(click).toHaveLength(1)
  expect(click[0]!.sample).toBe('select:button')
  expect(errors).toEqual([])
})

// 轮播面板（`Panel.cs:166` `HoverSounds`）：只悬停；点击音走 E3，不重复
for (const kind of ['set', 'beatmap', 'group'] as const) {
  test(`H 轮播面板 ${kind}：只悬停（default 样本集），点击不另外播点击音`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startWithThreeSets(page)
    let target: Locator
    if (kind === 'set') target = page.getByTestId('beatmap-set').filter({ hasText: 'Bb 44b' })
    else if (kind === 'beatmap') target = page.getByTestId('beatmap-row').filter({ hasText: 'AaSecond' })
    else {
      await selectOption(page.getByTestId('group-select'), 'artist')
      target = page.getByTestId('group-header')
    }
    await expectHoverAndClick(page, target, `carousel-panel:${kind}`, 'default', true)
    expect(errors).toEqual([])
  })
}

test('H 斜切开关「Selected Mods」（官方 ShearedToggleButton，C2）悬停：只悬停音（default 样本集），无点击音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await page.getByTestId('ranking-tab').click()
  const filter = page.getByTestId('selected-mods-filter')
  await expect(filter).toBeVisible()
  const hover = await hoverOf(page, filter, 'selected-mods-filter')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:default')
  expect(selectClicks(await clickOf(page, filter, 'selected-mods-filter'))).toEqual([])
  expect(errors).toEqual([])
})

test('H 斜切开关「Selected Mods」（C2）切换：每次 Active 变化播开 / 关音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await page.getByTestId('ranking-tab').click()
  const filter = page.getByTestId('selected-mods-filter')
  await expect(filter).toBeVisible()
  let toggles = await clickOf(page, filter, 'selected-mods-filter-toggle')
  expect(toggles).toHaveLength(1)
  expect(toggles[0]!.sample).toBe('checkOn')
  toggles = await clickOf(page, filter, 'selected-mods-filter-toggle')
  expect(toggles).toHaveLength(1)
  expect(toggles[0]!.sample).toBe('checkOff')
  expect(errors).toEqual([])
})

for (const testid of ['selected-title', 'selected-artist', 'metadata-source', 'metadata-tag'] as const) {
  test(`C17 元数据区可点击标签 ${testid}：悬停加点击（default 样本集）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startWithThreeSets(page)
    const target = testid === 'metadata-source' ? page.getByTestId('metadata-source').getByRole('button') : page.getByTestId(testid).first()
    await expect(target).toBeVisible()
    await expectHoverAndClick(page, target, 'metadata-link', 'default')
    expect(errors).toEqual([])
  })
}

test('色块条（官方 SpreadDisplay = OsuAnimatedButton，Button 样本集）：未展开时禁用——悬停不响、点击播禁用样本且仍激活面板', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  const bbSet = page.getByTestId('beatmap-set').filter({ hasText: 'Bb 44b' })
  const spread = bbSet.getByTestId('set-spread')
  await expect(spread).toHaveCount(1)
  await expect(bbSet).toHaveAttribute('aria-expanded', 'false')
  expect(await hoverWithin(page, bbSet, spread, 'set-spread')).toEqual([])
  const click = await clickOf(page, spread, 'set-spread')
  expect(selectClicks(click)).toHaveLength(1)
  expect(selectClicks(click)[0]!.sample).toBe('selectDisabled')
  expect(await tagged(page, 'carousel-activate:set'), '点击落到面板上仍是激活').toHaveLength(1)
  await expect(bbSet).toHaveAttribute('aria-expanded', 'true')
  expect(errors).toEqual([])
})

test('色块条已展开：真按钮，悬停与点击都是 button 样本集；点它进「仅看这一集」，点击不冒泡成面板激活', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  const aaSet = page.getByTestId('beatmap-set').filter({ hasText: 'Aa 44b' })
  const spread = aaSet.getByTestId('set-spread')
  await expect(aaSet).toHaveAttribute('aria-expanded', 'true')
  const hover = await hoverWithin(page, aaSet, spread, 'set-spread')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:button')
  const click = selectClicks(await clickOf(page, spread, 'set-spread'))
  expect(click).toHaveLength(1)
  expect(click[0]!.sample).toBe('select:button')
  await expect(page.getByTestId('scope-banner')).toBeVisible()
  expect(await tagged(page, 'carousel-activate:set')).toEqual([])
  expect(errors).toEqual([])
})

async function enterScope(page: Page): Promise<void> {
  await page.getByTestId('beatmap-set').filter({ hasText: 'Aa 44b' }).getByTestId('set-spread').click()
  await expect(page.getByTestId('scope-banner')).toBeVisible()
  await page.waitForTimeout(200)
}

test('提示条本体（官方 ScopedBeatmapSetDisplay : OsuClickableContainer）：悬停加点击；点本体播一次本体的点击音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await enterScope(page)
  const title = page.getByTestId('scope-banner-title')
  const hover = await hoverOf(page, title, 'scope-banner')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:default')
  const click = await clickOf(page, title, 'scope-banner')
  expect(selectClicks(click)).toHaveLength(1)
  expect(selectClicks(click)[0]!.sample).toBe('select:default')
  await expect(page.getByTestId('scope-banner')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('提示条里的「返回」（ShearedButton）：自己悬停加点击；点它只响它自己，本体不再响第二声', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await enterScope(page)
  const back = page.getByTestId('scope-banner-back')
  const hover = await hoverWithin(page, page.getByTestId('scope-banner'), back, 'scope-banner-back')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:default')
  const click = await clickOf(page, back, 'scope-banner-back')
  expect(selectClicks(click)).toHaveLength(1)
  expect(selectClicks(await tagged(page, 'scope-banner')), '「返回」的点击不再触发本体的点击音').toEqual([])
  await expect(page.getByTestId('scope-banner')).toHaveCount(0)
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// C4 星级范围滑块（`OsuSliderBar.cs:52-84`、`ShearedSliderBar.cs:114`）
// ───────────────────────────────────────────────────────────────────────────────────────────
const notchesOf = async (page: Page): Promise<UiSoundEvent[]> => playsOf(await tagged(page, 'star-range-notch'))

test('C4 刻度音：值变一下播一声（音高 0.99 + [0, 0.02) + 归一化值 × 0.2，0 或 1 再降 0.5）；值没变不响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  const lower = page.getByTestId('star-range-lower')
  const upper = page.getByTestId('star-range-upper')

  // 下界 0 → 2.5：归一化 0.25 ⇒ 音高 ∈ [0.99 + 0.05, 0.99 + 0.05 + 0.02)。
  await clearUiSounds(page)
  await lower.fill('2.5')
  let list = await notchesOf(page)
  expect(list).toHaveLength(1)
  expect(list[0]!.sample).toBe('notchTick')
  expect(list[0]!.pitch).toBeGreaterThanOrEqual(1.04)
  expect(list[0]!.pitch).toBeLessThan(1.06)

  // 值没变：不响。
  await page.waitForTimeout(80)
  await lower.fill('2.5')
  await page.waitForTimeout(80)
  expect(await notchesOf(page)).toHaveLength(1)

  // 回到 0（归一化 0）：音高再降 0.5 ⇒ ∈ [0.49, 0.51)。
  await lower.fill('0')
  await page.waitForTimeout(80)
  list = await notchesOf(page)
  expect(list).toHaveLength(2)
  expect(list[1]!.pitch).toBeGreaterThanOrEqual(0.49)
  expect(list[1]!.pitch).toBeLessThan(0.51)

  // 上界 10.1 → 5（归一化 50 / 101 ≈ 0.495）：∈ [1.089, 1.109)；再回 10.1（归一化 1）：∈ [0.69, 0.71)。
  await clearUiSounds(page)
  await upper.fill('5')
  await page.waitForTimeout(80)
  await upper.fill('10.1')
  await page.waitForTimeout(80)
  list = await notchesOf(page)
  expect(list).toHaveLength(2)
  expect(list[0]!.pitch).toBeGreaterThanOrEqual(1.089)
  expect(list[0]!.pitch).toBeLessThan(1.11)
  expect(list[1]!.pitch).toBeGreaterThanOrEqual(0.69)
  expect(list[1]!.pitch).toBeLessThan(0.71)
  expect(errors).toEqual([])
})

test('C4 刻度音节流：同一个任务里连改两次（官方距上一次不超过 30 ms 不播）只响一次', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  await clearUiSounds(page)
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="star-range-lower"]')!
    for (const v of ['3', '3.5']) {
      input.value = v
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  await page.waitForTimeout(100)
  expect(await notchesOf(page)).toHaveLength(1)
  expect(errors).toEqual([])
})

test('C4 滑条悬停：悬停音（default 样本集）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  const hover = await hoverOf(page, page.getByTestId('star-range-track'), 'star-range')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:default')
  expectHoverPitch(hover[0]!)
  expect(errors).toEqual([])
})

test('C4 滑条点击：点击（不拖）播点击音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  const track = page.getByTestId('star-range-track')
  const box = (await track.boundingBox())!
  const y = box.y + box.height / 2
  await parkPointer(page)
  await page.mouse.move(box.x + box.width * 0.5, y)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(120)
  const clicks = playsOf(await tagged(page, 'star-range-click'))
  expect(clicks).toHaveLength(1)
  expect(clicks[0]!.sample).toBe('select:default')
  expectClickPitch(clicks[0]!)
  expect(errors).toEqual([])
})

test('C4 滑条拖动：按住拖过 10 px 以上不播点击音（官方拖动之后不触发点击），刻度音照响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startWithThreeSets(page)
  const track = page.getByTestId('star-range-track')
  const box = (await track.boundingBox())!
  const y = box.y + box.height / 2
  await parkPointer(page)
  await page.mouse.move(box.x + box.width * 0.3, y)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await page.mouse.move(box.x + box.width * 0.3, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.3 + 60, y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(120)
  expect(playsOf(await tagged(page, 'star-range-click'))).toEqual([])
  expect((await notchesOf(page)).length, '拖动改了值，刻度音照响').toBeGreaterThanOrEqual(1)
  expect(errors).toEqual([])
})

test('C4 禁用的星级滑块（空库）：悬停不响，点击播禁用样本，没有刻度音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await expect(page.getByTestId('empty-library')).toBeVisible()
  const track = page.getByTestId('star-range-track')
  expect(await hoverOf(page, track, 'star-range')).toEqual([])
  const click = await mouseClickAt(page, track, 'star-range-click')
  expect(click).toHaveLength(1)
  expect(click[0]!.sample).toBe('selectDisabled')
  expect(await notchesOf(page)).toEqual([])
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// E5 排行榜进场 swish（`BeatmapLeaderboardWedge.cs:315-358`）与成绩卡的悬停加点击
// ───────────────────────────────────────────────────────────────────────────────────────────
interface SeedScore {
  id: string
  totalScore: number
  accuracy: number
  highestCombo: number
  rank: number
  mods: string[]
  playedAt: number
}

async function seedScores(page: Page, scores: SeedScore[]): Promise<void> {
  const meta = await page.evaluate(
    () =>
      new Promise<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string } | null>((resolve) => {
        const request = indexedDB.open('osu-web-library-meta')
        request.onsuccess = () => {
          const read = request.result.transaction('meta', 'readonly').objectStore('meta').getAll()
          read.onsuccess = () => {
            const sets = read.result as Array<{ sets: Array<{ title: string; artist: string; version: string; beatmapMd5: string; mode: string }> }>
            resolve(sets[0]?.sets[0] ?? null)
          }
        }
        request.onerror = () => resolve(null)
      }),
  )
  if (!meta) throw new Error('导入后读不到库元数据')
  await page.evaluate(
    async ({ meta, scores }) => {
      const open = (dbName: string, storeName: string): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open(dbName, 1)
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const put = (db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(value, key)
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      const recordsDb = await open('osu-web-scores', 'records')
      const replaysDb = await open('osu-web-scores-replays', 'replays')
      for (const score of scores) {
        const record = { beatmapMd5: meta.beatmapMd5, mode: meta.mode, title: meta.title, artist: meta.artist, version: meta.version, ...score }
        await put(recordsDb, 'records', record.id, record)
        await put(replaysDb, 'replays', record.id, { formatVersion: 1, mode: meta.mode, mods: record.mods, frames: [] })
      }
      recordsDb.close()
      replaysDb.close()
    },
    { meta, scores },
  )
}

/** 单集单难度库 + `count` 条成绩，选中那一行，停在详情页（还没切到排行榜标签）。 */
async function libraryWithScores(page: Page, count: number): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(setOsz('Aa', 1))
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible()
  const now = Date.now()
  await seedScores(
    page,
    Array.from({ length: count }, (_, i) => ({
      id: `b-${String(i).padStart(2, '0')}`,
      totalScore: 1_000_000 - i * 13_337,
      accuracy: 0.99 - i * 0.004,
      highestCombo: 1200 - i * 17,
      rank: 3,
      mods: [],
      playedAt: now - (i + 1) * 86_400_000,
    })),
  )
  await reloadToSongSelect(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await expect(page.getByTestId('ranking-tab')).toBeVisible()
}

// 进场 swish 的等待不靠固定墙钟（47c）：每张卡的 swish 是页内 `setTimeout`（首张 200 ms，之后每张 +30 ms），负载下定时器会晚到，
// 固定等一段再读会在没到齐时就读（V44 红 :1157，只到 2 声）。所以读之前：先轮询触发记录到条数到齐，
// 判「恰好 N 声」的用例再等页内时钟越过最后一个理论触发时刻加余量，让多出来的触发有机会出现。
const SWISH_FIRST_DELAY_MS = 200 // 官方进场延迟 200 ms
const SWISH_STEP_MS = 30 // 之后每张 +30 ms
// 等条数到齐的上限：到齐只需要 200 + 30 × (卡数 − 1) ms（本夹具 < 1 s），10 s 是它的十倍以上，足够盖住 02k 段 B 在 16 个忙等进程下读到的长尾；
// 只有产品真的不响时才会走到上限，那时红在这里并带着当时的日志。整条用例上限 150 s，放得下。
const SWISH_COUNT_TIMEOUT_MS = 10_000
// 条数到齐、页内时钟也越过最后一个理论触发时刻之后再留的余量：沿用原来固定等待留的余量（数量用例 400 ms、取消用例 300 ms，取大）。
// 到齐之后才出现的触发只可能是没取消的旧定时器或重复触发，它们的理论时刻都不晚于最后一个理论时刻，晚到的部分由这段余量兜。
const SWISH_STRAY_MARGIN_MS = 400

/** 第 `cards` 张（序号 cards − 1）的理论触发时刻：起点（页内 `performance.now()` 时基，与 `atMs` 同一时基）+ 200 + 30 × (cards − 1)。 */
function swishLastDueAt(startMs: number, cards: number): number {
  return startMs + SWISH_FIRST_DELAY_MS + SWISH_STEP_MS * Math.max(0, cards - 1)
}

/** 轮询触发记录，等进场 swish 的条数到达 `n`；到不了就抛错并带当时的日志。 */
async function waitForSwishCount(page: Page, n: number): Promise<void> {
  await waitForUiSounds(page, (e) => e.kind === 'play' && e.tag === 'leaderboard-swish', n, SWISH_COUNT_TIMEOUT_MS)
}

/** 等页内时钟（`performance.now()`）越过 `deadlineMs`。页内时钟不随 Playwright 往返延迟漂移，所以比 `waitForTimeout` 可靠。 */
async function waitUntilPageTime(page: Page, deadlineMs: number): Promise<void> {
  await page.waitForFunction((deadline) => performance.now() >= deadline, deadlineMs, { polling: 25, timeout: SWISH_COUNT_TIMEOUT_MS })
}

/** 切到排行榜标签并等进场的 swish 到齐（条数 = 进场时可见卡数）；返回切标签那一刻的 `performance.now()`（与触发记录的 `atMs` 同一时基）与进场时顶边在滚动区下沿之内的卡数。判「恰好 N 声」的调用方还要再 `waitUntilPageTime(swishLastDueAt(t0, visibleCards) + SWISH_STRAY_MARGIN_MS)`。 */
async function openRankingAndSettle(page: Page, totalCards: number): Promise<{ t0: number; visibleCards: number }> {
  await clearUiSounds(page)
  const t0 = await page.evaluate(() => {
    const now = performance.now()
    document.querySelector<HTMLElement>('[data-testid="ranking-tab"]')!.click()
    return now
  })
  await expect(page.getByTestId('score-row').first()).toBeVisible()
  await expect(page.getByTestId('score-slot')).toHaveCount(totalCards)
  // 官方 `ScreenSpaceDrawQuad.TopLeft.Y < ChildMaskingBounds.BottomLeft.Y`：进场那一刻顶边在滚动区下沿之内的卡才响。
  const visibleCards = await page.evaluate(() => {
    const scroller = document.querySelector('[data-testid="score-list"]')!.getBoundingClientRect()
    return [...document.querySelectorAll('[data-testid="score-slot"]')].filter((el) => el.getBoundingClientRect().top < scroller.bottom).length
  })
  await waitForSwishCount(page, visibleCards)
  return { t0, visibleCards }
}

test('E5 排行榜进场 swish 数量：只对进场时在视口内的卡各响一声（14 张里只响看得见的）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryWithScores(page, 14)
  const { t0, visibleCards } = await openRankingAndSettle(page, 14)
  expect(await page.getByTestId('score-slot').count()).toBe(14)
  expect(visibleCards).toBeGreaterThanOrEqual(3)
  expect(visibleCards).toBeLessThan(14)
  // 条数已到齐；判「恰好 N 声、没有多出」之前再等页内时钟越过最后一个理论触发时刻加余量。
  await waitUntilPageTime(page, swishLastDueAt(t0, visibleCards) + SWISH_STRAY_MARGIN_MS)
  expect(playsOf(await tagged(page, 'leaderboard-swish'))).toHaveLength(visibleCards)
  expect(errors).toEqual([])
})

test('E5 排行榜进场 swish 时序与声像：首张不早于 200 ms，之后每张 +30 ms；声像 −0.3，音高 [0.98, 1.02)', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryWithScores(page, 14)
  const { t0 } = await openRankingAndSettle(page, 14)
  const swishes = playsOf(await tagged(page, 'leaderboard-swish')).sort((a, b) => a.atMs - b.atMs)
  expect(swishes.length).toBeGreaterThanOrEqual(3)
  expect(swishes[0]!.atMs - t0, '首张的起始延迟 200 ms（榜单数据加载与渲染只会让它更晚）').toBeGreaterThanOrEqual(195)
  for (const [k, e] of swishes.entries()) {
    expect(e.sample).toBe('leaderboardSwish')
    expect(e.pan).toBeCloseTo(-0.3, 9)
    expect(e.pitch).toBeGreaterThanOrEqual(0.98)
    expect(e.pitch).toBeLessThan(1.02)
    // 与第一张的间隔 = 30 ms × 序号（同一时刻起的定时器；主线程在跑进场动画，定时器会晚几十毫秒，容差 45 ms；相邻两张隔 30 ms，所以这条判的是「一张接一张、每张 +30」而不是毫秒精度）。
    expect(Math.abs(e.atMs - swishes[0]!.atMs - 30 * k), `第 ${k} 张`).toBeLessThanOrEqual(45)
  }
  expect(errors).toEqual([])
})

test('E5 排行榜 swish 取消：首张的 200 ms 之前换了排序（整张榜单重进场）⇒ 旧的定时器取消，只响新榜单的那一轮', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryWithScores(page, 8)
  await clearUiSounds(page)
  // 一个页内任务里：点排行榜标签 ⇒ 榜单挂上、等一小会儿 ⇒ 点排序下拉、选「日期」（`listKey` 含排序方式，换排序就是一份新榜单，官方 `RefetchScores` → `clearScores()`）。
  // 全程几十毫秒，在首张 swish 的 200 ms 之前完成，所以旧榜单的定时器一个都还没响。
  // 返回两轮的起点（页内 `performance.now()`）：旧榜单从点标签起算，新榜单从选定排序起算，用来算两轮各自最后一个理论触发时刻。
  const { oldStartMs, newStartMs } = await page.evaluate(async () => {
    const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
    const oldStartMs = performance.now()
    document.querySelector<HTMLElement>('[data-testid="ranking-tab"]')!.click()
    await wait(20)
    document.querySelector<HTMLElement>('[data-testid="score-sort"]')!.click()
    let option: HTMLElement | null = null
    for (let i = 0; i < 20 && !option; i++) {
      await wait(5)
      option = document.querySelector<HTMLElement>('[role="option"][data-value="date"]')
    }
    const newStartMs = performance.now()
    option!.click()
    return { oldStartMs, newStartMs }
  })
  await expect(page.getByTestId('score-sort')).toHaveAttribute('data-value', 'date')
  await expect(page.getByTestId('score-slot')).toHaveCount(8)
  const visibleCards = await page.evaluate(() => {
    const scroller = document.querySelector('[data-testid="score-list"]')!.getBoundingClientRect()
    return [...document.querySelectorAll('[data-testid="score-slot"]')].filter((el) => el.getBoundingClientRect().top < scroller.bottom).length
  })
  expect(visibleCards).toBeGreaterThanOrEqual(3)
  // 先等新榜单的 swish 到齐，再等页内时钟越过两轮（旧榜单那一轮、新榜单那一轮）各自最后一个理论触发时刻加余量，然后判等。
  await waitForSwishCount(page, visibleCards)
  await waitUntilPageTime(page, Math.max(swishLastDueAt(oldStartMs, visibleCards), swishLastDueAt(newStartMs, visibleCards)) + SWISH_STRAY_MARGIN_MS)
  // 没取消的话旧榜单的那一轮也会响，总数是两倍。
  expect(playsOf(await tagged(page, 'leaderboard-swish'))).toHaveLength(visibleCards)
  expect(errors).toEqual([])
})

test('E5 成绩卡（官方 BeatmapLeaderboardScore : OsuClickableContainer）：悬停加点击（default 样本集）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryWithScores(page, 6)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row').first()).toBeVisible()
  await page.waitForTimeout(700) // 让进场的 swish 响完，不与悬停混在一起
  const card = page.getByTestId('score-row').first()
  const hover = await hoverOf(page, card, 'leaderboard-card')
  expect(hover).toHaveLength(1)
  expect(hover[0]!.sample).toBe('hover:default')
  expectHoverPitch(hover[0]!)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await card.click() // 打开成绩详情页
  await waitForUiSounds(page, (e) => e.tag === 'leaderboard-card' && e.sample === 'select:default')
  const clicks = selectClicks(await tagged(page, 'leaderboard-card'))
  expect(clicks).toHaveLength(1)
  expectClickPitch(clicks[0]!)
  expect(errors).toEqual([])
})
