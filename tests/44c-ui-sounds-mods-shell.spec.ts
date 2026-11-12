// 44 段 C：Mods 定制区与预设列、右键菜单、屏幕退出音、logo 悬停心跳的界面音效端到端。
//
// 运行：node tools/local/e2e.mjs 44c 42460 --gpu tests/44c-ui-sounds-mods-shell.spec.ts
//
// 读数：只读钩子 `window.__owUiSounds()`（`src/audio/ui/uiSounds.ts`，helper `tests/helpers/uiSounds44.ts`）。它记的是「被要求播放」的每一次触发，
// 不测音质，只断言触发条件与计数。期望值取官方常量（出处写在断言旁，行清单见 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/rules.md`）：
//   悬停音高 ±2%（`HoverSounds.cs:46`）、点击 ±1%（`HoverClickSounds.cs:59`）、滑条刻度音 30 ms 节流与音高公式（`OsuSliderBar.cs:61-84`）、
//   右键菜单两个打开样本加一个关闭样本（`OsuContextMenu.cs:40-46`、`OsuMenu.cs:68-86`）、屏幕退出音（`OsuScreen.cs:245-253`）、logo 心跳（`OsuLogo.cs:291-318`）。
//
// 拔线（先红后绿由单测接缝与「接线之前整份 spec 是红的」满足；下面是只有端到端才能证明的接线，就地注释掉那一行，红了再还原，结果见 44-evidence/segC/e2e-wires.md）：
//   w1  `ModCustomisationPanel.svelte` 头部按钮的 `use:hoverClickSounds`              ⇒ M1 ① 红；
//   w2  `ModCustomisationPanel.svelte` 复选框行的 `use:hoverSounds` 与 `onchange` 里的开 / 关音 ⇒ M1 ② 红；
//   w3  `ModCustomisationPanel.svelte` 滑条的 `use:modSliderSounds`                    ⇒ M1 ③ 红；
//   w4  `ModCustomisationPanel.svelte` 重置钮的 `use:hoverClickSoundsWhen`              ⇒ M1 ④ 红；
//   w5  `ModPresetColumn.svelte` 卡片与「+」的 `use:hoverSounds`                       ⇒ M2 ① 红；
//   w6  `ModPresetPopover.svelte` 弹出 / 收起音的 `$effect`                            ⇒ M2 ② 红；
//   w7  `ModPresetPopover.svelte` 两颗按钮的 `use:hoverClickSounds`                    ⇒ M2 ② 红；
//   w8  `ModPresetColumn.svelte` 预设卡亮灭的开 / 关音 `$effect`                        ⇒ M2 ③ 红；
//   w9  `ContextMenu.svelte` 打开 / 关闭音的 `$effect`                                 ⇒ M2 ④ 红；
//   w10 `ContextMenu.svelte` 菜单项的 `use:hoverClickSounds`                           ⇒ M2 ④ 红；
//   w11 `App.svelte` `handleToolbarHome` 里的退出音                                    ⇒ S1 红；
//   w12 `App.svelte` `handleBackToSelect` 里的退出音                                   ⇒ S2 红（S1 的返回键走 `handleToolbarHome`，不经它）；
//   w13 `App.svelte` `handleResultsRetry` 里的退出音                                   ⇒ S3 红；
//   w14 `SharedLogo.svelte` 里的心跳                                                   ⇒ L1 红。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildRateFixtureOsz, type CircleFixture } from './helpers/failFixtures'
import { buildOsz, playSliderRound } from './helpers/results46'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { byTag, clearUiSounds, playsOf, readUiSounds, uiSoundsAfterSettle, waitForUiSounds, type UiSoundEvent } from './helpers/uiSounds44'

test.setTimeout(180_000)

const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 1000 },
  { x: 400, y: 100, timeMs: 1600 },
  { x: 100, y: 300, timeMs: 2200 },
  { x: 400, y: 300, timeMs: 2800 },
]

const chip = (page: Page, acronym: string): Locator => page.getByTestId(`mod-chip-${acronym}`)
const card = (page: Page, name: string): Locator => page.locator(`[data-testid="mod-preset-card"][data-preset-name="${name}"]`)

async function importFixture(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: buildRateFixtureOsz(CIRCLES, name) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

async function pick(page: Page, ...acronyms: string[]): Promise<void> {
  for (const acronym of acronyms) {
    await chip(page, acronym).click()
    await expect(chip(page, acronym)).toHaveClass(/active/)
  }
}

async function centreOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox()
  expect(box, '目标没有 bounding box').not.toBeNull()
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
}

/** 把指针放到远处，过了全局悬停 20 ms 节流，清日志，再移到目标中心：随后读到的悬停触发就是这一次「进入」引起的。 */
async function enter(page: Page, target: Locator): Promise<void> {
  await page.mouse.move(6, 420)
  await page.waitForTimeout(70)
  await clearUiSounds(page)
  const c = await centreOf(target)
  await page.mouse.move(c.x, c.y)
}

const hoversOf = (events: readonly UiSoundEvent[], tag: string): UiSoundEvent[] => playsOf(byTag(events, tag)).filter((e) => e.sample.startsWith('hover:'))
const clicksOf = (events: readonly UiSoundEvent[], tag: string): UiSoundEvent[] => playsOf(byTag(events, tag)).filter((e) => e.sample.startsWith('select:') || e.sample === 'selectDisabled')
const allEvents = async (page: Page): Promise<UiSoundEvent[]> => [...(await readUiSounds(page)).events]

function expectHover(e: UiSoundEvent, set = 'default'): void {
  expect(e.sample).toBe(`hover:${set}`)
  expect(e.pitch).toBeGreaterThanOrEqual(0.98) // HoverSounds.cs:46 ±2%
  expect(e.pitch).toBeLessThan(1.02)
}

function expectClick(e: UiSoundEvent, set = 'default'): void {
  expect(e.sample).toBe(`select:${set}`)
  expect(e.pitch).toBeGreaterThanOrEqual(0.99) // HoverClickSounds.cs:59 ±1%
  expect(e.pitch).toBeLessThan(1.01)
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// M1 Mods 定制区（22i）：头部（OsuClickableContainer）、复选框（OsuCheckbox，C3）、滑条（OsuSliderBar / RoundedSliderBar，C4）、重置钮（RevertToDefaultButton，C14）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('M1 定制区：头部悬停加点击（禁用态不响悬停、点击响禁用样本）；复选框悬停与用户改值的开 / 关音；滑条悬停、点击、拖动、刻度音；重置钮仅在有值时响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page, 'cust-44c')
  await openSongSelectMods(page)

  // ① 头部。没选 mod：不可用——悬停不响，点击响禁用样本（`HoverClickSounds.PlayClickSample` 的 `Enabled` 为假）。
  const header = page.getByTestId('mod-customisation-header')
  await expect(header).toHaveAttribute('aria-disabled', 'true')
  await enter(page, header)
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'mod-customisation-header')).toEqual([])
  await page.mouse.down()
  await page.mouse.up()
  const disabledClick = await waitForUiSounds(page, (e) => e.tag === 'mod-customisation-header')
  expect(disabledClick).toHaveLength(1)
  expect(disabledClick[0]!.sample).toBe('selectDisabled')

  // 选 HD（有复选框设置）与 DA（有滑条与重置钮；选中它定制区自动展开）。
  await pick(page, 'hd', 'da')
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  // 可用的头部：悬停 / 点击都响（样本集 default）。展开着时悬停头部不再改变展开状态。
  await enter(page, header)
  const headerHover = await waitForUiSounds(page, (e) => e.tag === 'mod-customisation-header')
  expect(headerHover).toHaveLength(1)
  expectHover(headerHover[0]!)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const headerClick = await waitForUiSounds(page, (e) => e.tag === 'mod-customisation-header')
  expect(headerClick).toHaveLength(1)
  expectClick(headerClick[0]!)
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')

  // ② 复选框（HD 的 only_fade_approach_circles）：悬停响悬停音；用户改值响 check-on / check-off，程序改值不响。
  const checkboxId = 'mod-setting-hd-only_fade_approach_circles'
  const checkbox = page.getByTestId(checkboxId)
  await enter(page, checkbox)
  const boxHover = await waitForUiSounds(page, (e) => e.tag === checkboxId && e.sample.startsWith('hover:'))
  expect(boxHover).toHaveLength(1)
  expectHover(boxHover[0]!)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const on = await waitForUiSounds(page, (e) => e.tag === checkboxId && e.sample === 'checkOn')
  expect(on).toHaveLength(1)
  expect(on[0]!.pitch).toBe(1) // 官方 `sampleChecked.Play()`，没有音高随机（`OsuCheckbox.cs:116-117`）
  await expect(checkbox).toBeChecked()
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const off = await waitForUiSounds(page, (e) => e.tag === checkboxId && e.sample === 'checkOff')
  expect(off).toHaveLength(1)
  await expect(checkbox).not.toBeChecked()
  expect(playsOf(await allEvents(page), 'checkOn')).toHaveLength(0)

  // ③ 滑条（DA 的 circle_size）。
  const sliderId = 'mod-setting-da-circle_size'
  const slider = page.getByTestId(sliderId)
  const bounds = await slider.evaluate((el) => ({ min: Number((el as HTMLInputElement).min), max: Number((el as HTMLInputElement).max) }))
  const normalized = (v: number): number => (v - bounds.min) / (bounds.max - bounds.min)
  const setSync = (values: number[]): Promise<void> =>
    slider.evaluate((el, vs) => {
      const input = el as HTMLInputElement
      for (const v of vs) {
        input.value = String(v)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
    }, values)

  // 悬停：default 样本集。
  await enter(page, slider)
  const sliderHover = await waitForUiSounds(page, (e) => e.tag === sliderId && e.sample.startsWith('hover:'))
  expect(sliderHover).toHaveLength(1)
  expectHover(sliderHover[0]!)

  // 刻度音：同一个同步任务里连改三次，30 ms 内只响第一次；音高 0.99 + [0, 0.02) + 归一化值 × 0.2（OsuSliderBar.cs:77）。
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await setSync([4, 5, 6])
  const ticks = await waitForUiSounds(page, (e) => e.tag === sliderId && e.sample === 'notchTick')
  expect(ticks).toHaveLength(1)
  expect(ticks[0]!.pitch).toBeGreaterThanOrEqual(0.99 + normalized(4) * 0.2)
  expect(ticks[0]!.pitch).toBeLessThan(0.99 + 0.02 + normalized(4) * 0.2)
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === sliderId && e.sample === 'notchTick' && e.seq !== ticks[0]!.seq)).toEqual([])

  // 超过 30 ms 之后再改一个新值：响第二次。
  await clearUiSounds(page)
  await setSync([7])
  const second = await waitForUiSounds(page, (e) => e.tag === sliderId && e.sample === 'notchTick')
  expect(second).toHaveLength(1)
  expect(second[0]!.pitch).toBeGreaterThanOrEqual(0.99 + normalized(7) * 0.2)
  expect(second[0]!.pitch).toBeLessThan(0.99 + 0.02 + normalized(7) * 0.2)

  // 与上一次播放时相同的值不响（OsuSliderBar.cs:69）。
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await setSync([7])
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === sliderId && e.sample === 'notchTick')).toEqual([])

  // 最小值与最大值：音高再降 0.5（OsuSliderBar.cs:79-81）。
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await setSync([bounds.max])
  const atMax = await waitForUiSounds(page, (e) => e.tag === sliderId && e.sample === 'notchTick')
  expect(atMax[0]!.pitch).toBeGreaterThanOrEqual(0.99 + 0.2 - 0.5)
  expect(atMax[0]!.pitch).toBeLessThan(0.99 + 0.02 + 0.2 - 0.5)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await setSync([bounds.min])
  const atMin = await waitForUiSounds(page, (e) => e.tag === sliderId && e.sample === 'notchTick')
  expect(atMin[0]!.pitch).toBeGreaterThanOrEqual(0.99 - 0.5)
  expect(atMin[0]!.pitch).toBeLessThan(0.99 + 0.02 - 0.5)

  // 点击滑条（按下松开不动）：响点击音一次；拖动之后不响（拖动距离 > 10 px，`ClickDragDistance`）。
  await page.waitForTimeout(60)
  const sliderBox = (await slider.boundingBox())!
  const y = sliderBox.y + sliderBox.height / 2
  await page.mouse.move(sliderBox.x + sliderBox.width * 0.3, y)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const sliderClick = await waitForUiSounds(page, (e) => e.tag === sliderId && e.sample.startsWith('select:'))
  expect(sliderClick).toHaveLength(1)
  expectClick(sliderClick[0]!)

  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.move(sliderBox.x + sliderBox.width * 0.3 + 60, y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(150)
  expect(clicksOf(await allEvents(page), sliderId)).toEqual([])
  expect(playsOf(byTag(await allEvents(page), sliderId), 'notchTick').length).toBeGreaterThanOrEqual(1)

  // ④ 重置钮：值不是「沿用谱面」时可用，悬停加点击；沿用谱面时（官方淡到 0）整个不响。
  const resetId = `${sliderId}-reset`
  const reset = page.getByTestId(resetId)
  await expect(reset).toBeEnabled()
  await enter(page, reset)
  const resetHover = await waitForUiSounds(page, (e) => e.tag === resetId)
  expect(resetHover).toHaveLength(1)
  expectHover(resetHover[0]!)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const resetClick = await waitForUiSounds(page, (e) => e.tag === resetId)
  expect(resetClick).toHaveLength(1)
  expectClick(resetClick[0]!)
  await expect(reset).toBeDisabled()
  await enter(page, reset)
  await page.mouse.down()
  await page.mouse.up()
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === resetId)).toEqual([])

  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// M2 预设列（22j）：卡片与「+」悬停、弹层弹出 / 收起与按钮、卡片亮灭的开 / 关音、右键菜单（C6）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('M2 预设列：卡片与「+」只悬停；弹层弹出收起各一声、按钮悬停加点击；设置变了预设卡亮灭响开 / 关音；右键菜单两个打开样本、关闭一声、菜单项悬停加点击', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importFixture(page, 'preset-44c')
  await openSongSelectMods(page)

  // 选 DA 并设 CS 7（选中 DA 定制区自动展开）；Esc 收起，让预设列可点。
  await pick(page, 'da')
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  await page.getByTestId('mod-setting-da-circle_size').fill('7')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'false')

  // ① 「+」只悬停（官方 `AddPresetButton : ShearedToggleButton`，`PlayToggleSamples` 为假，悬停件是 `HoverSounds`）：悬停响，点击没有点击音。
  const add = page.getByTestId('mod-preset-add')
  await enter(page, add)
  const addHover = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-add')
  expect(addHover).toHaveLength(1)
  expectHover(addHover[0]!)

  // ② 弹层：弹出一声（`OsuPopover.PopIn`）；两颗按钮悬停加点击（`ShearedButton`）；名字为空时「添加预设」不可用——悬停不响、点击响禁用样本。
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByTestId('mod-preset-popover')).toBeVisible()
  const popIn = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-popover' && e.sample === 'overlayPopIn')
  expect(popIn).toHaveLength(1)
  expect(playsOf(await allEvents(page), 'overlayPopOut')).toHaveLength(0)
  expect(clicksOf(await allEvents(page), 'mod-preset-add')).toEqual([]) // 点「+」没有点击音

  const submit = page.getByTestId('mod-preset-submit')
  await expect(submit).toBeDisabled()
  await enter(page, submit)
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'mod-preset-submit')).toEqual([])
  await page.mouse.down()
  await page.mouse.up()
  const disabledSubmit = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-submit')
  expect(disabledSubmit).toHaveLength(1)
  expect(disabledSubmit[0]!.sample).toBe('selectDisabled')

  await page.getByTestId('mod-preset-name').fill('日常 DA')
  await expect(submit).toBeEnabled()
  await enter(page, submit)
  const submitHover = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-submit')
  expect(submitHover).toHaveLength(1)
  expectHover(submitHover[0]!)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByTestId('mod-preset-popover')).toHaveCount(0)
  const submitClick = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-submit')
  expect(submitClick).toHaveLength(1)
  expectClick(submitClick[0]!)
  const popOut = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-popover' && e.sample === 'overlayPopOut')
  expect(popOut).toHaveLength(1)
  // 存好之后列表重载，新卡与当前选中一致、亮起：响一声开音（官方每张卡载入时 Active 从 false 变 true，`ModSelectPanel.cs:187-191`）。
  const created = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-check')
  expect(created).toHaveLength(1)
  expect(created[0]!.sample).toBe('checkOn')
  await expect(card(page, '日常 DA')).toHaveAttribute('aria-pressed', 'true')

  // ① 续：卡片悬停（HoverSounds，default）。
  await enter(page, card(page, '日常 DA'))
  const cardHover = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-card')
  expect(cardHover).toHaveLength(1)
  expectHover(cardHover[0]!)
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'mod-preset-card' && e.sample.startsWith('select:'))).toEqual([]) // 只悬停，点击不响

  // ③ 设置值变了，预设卡熄灭 / 再亮起，不动任何 mod 芯片：响关音 / 开音各一次（共用悬停时间戳，间隔够久）。
  await page.waitForTimeout(80)
  await page.getByTestId('mod-customisation-header').hover()
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await page.getByTestId('mod-setting-da-circle_size').fill('6')
  await expect(card(page, '日常 DA')).toHaveAttribute('aria-pressed', 'false')
  const off = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-check')
  expect(off).toHaveLength(1)
  expect(off[0]!.sample).toBe('checkOff')
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await page.getByTestId('mod-setting-da-circle_size').fill('7')
  await expect(card(page, '日常 DA')).toHaveAttribute('aria-pressed', 'true')
  const on = await waitForUiSounds(page, (e) => e.tag === 'mod-preset-check')
  expect(on).toHaveLength(1)
  expect(on[0]!.sample).toBe('checkOn')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'false')

  // ④ 右键菜单：打开响两个样本（点击感 + 打开）；菜单项悬停加点击；选中后关闭响一声。
  await page.mouse.move(6, 420)
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await card(page, '日常 DA').click({ button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
  const opened = await waitForUiSounds(page, (e) => e.tag === 'context-menu', 2)
  expect(opened.map((e) => e.sample)).toEqual(['contextMenuClick', 'contextMenuOpen'])
  expect(opened.every((e) => e.pitch === 1 && e.volume === 1)).toBe(true)

  const editItem = page.getByTestId('context-menu-item-edit')
  await enter(page, editItem)
  const itemHover = await waitForUiSounds(page, (e) => e.tag === 'context-menu-item-edit')
  expect(itemHover).toHaveLength(1)
  expectHover(itemHover[0]!)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const itemClick = await waitForUiSounds(page, (e) => e.tag === 'context-menu-item-edit')
  expect(itemClick).toHaveLength(1)
  expectClick(itemClick[0]!)
  const closed = await waitForUiSounds(page, (e) => e.tag === 'context-menu' && e.sample === 'contextMenuClose')
  expect(closed).toHaveLength(1)
  // 选「编辑」之后弹层弹出一声（编辑弹层同样是 `OsuPopover`）。
  await expect(page.getByTestId('mod-preset-popover')).toBeVisible()
  await waitForUiSounds(page, (e) => e.tag === 'mod-preset-popover' && e.sample === 'overlayPopIn')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mod-preset-popover')).toHaveCount(0)
  await waitForUiSounds(page, (e) => e.tag === 'mod-preset-popover' && e.sample === 'overlayPopOut')

  // Esc 关菜单与点菜单外关菜单：各响一次关闭音。
  await page.mouse.move(6, 420)
  await page.waitForTimeout(80)
  await card(page, '日常 DA').click({ button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  const escClose = await waitForUiSounds(page, (e) => e.tag === 'context-menu')
  expect(escClose.map((e) => e.sample)).toEqual(['contextMenuClose'])
  await page.waitForTimeout(80)
  await card(page, '日常 DA').click({ button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.waitForTimeout(80)
  await clearUiSounds(page)
  await page.mouse.click(6, 420)
  await expect(page.getByTestId('context-menu')).toHaveCount(0)
  const outsideClose = await waitForUiSounds(page, (e) => e.tag === 'context-menu')
  expect(outsideClose.map((e) => e.sample)).toEqual(['contextMenuClose'])

  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// S1–S3 屏幕退出音（C7）：`OsuScreen.OnExiting`，一次导航只响一声；主菜单、片头不响
// ───────────────────────────────────────────────────────────────────────────────────────────
const exitSounds = async (page: Page): Promise<UiSoundEvent[]> => playsOf(byTag(await allEvents(page), 'screen-exit'), 'screenBack')

async function gotoMainMenu(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
}

test('S1 选歌页返回键与工具栏首页各响一次退出音；片头进主菜单与在主菜单点首页不响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  // 片头 → 主菜单：官方 `IntroScreen.PlayExitSound` 为假。
  expect(await exitSounds(page)).toHaveLength(0)

  // 主菜单 → 选歌页（推屏，没有屏退出）。
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.getByTestId('menu-button-play').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  expect(await exitSounds(page)).toHaveLength(0)

  // 返回键：选歌页退出，响一次。
  await clearUiSounds(page)
  await page.getByTestId('footer-back').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  const back = await waitForUiSounds(page, (e) => e.tag === 'screen-exit')
  expect(back).toHaveLength(1)
  expect(back[0]!.sample).toBe('screenBack')
  expect(back[0]!.pitch).toBe(1)
  expect(back[0]!.volume).toBe(1)
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'screen-exit' && e.seq !== back[0]!.seq, 300)).toEqual([])

  // 再进选歌页，工具栏首页：同样响一次。
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-play').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await clearUiSounds(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  const home = await waitForUiSounds(page, (e) => e.tag === 'screen-exit')
  expect(home).toHaveLength(1)

  // 已在主菜单点首页：没有屏退出，不响。
  await page.waitForTimeout(400)
  await clearUiSounds(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'screen-exit', 400)).toEqual([])
  expect(errors).toEqual([])
})

async function importAndStartRound(page: Page, setId: number): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '44c.osz', mimeType: 'application/octet-stream', buffer: buildOsz(setId) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'hold')
}

test('S2 结算页「返回」：结算页退出响一次（途经的过渡屏与游玩已无效，不再叠响）', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await importAndStartRound(page, 944201)
  await page.waitForTimeout(800)
  await clearUiSounds(page)
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  const exits = await waitForUiSounds(page, (e) => e.tag === 'screen-exit')
  expect(exits).toHaveLength(1)
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'screen-exit' && e.seq !== exits[0]!.seq, 300)).toEqual([])
  expect(errors).toEqual([])
})

test('S3 结算页「重试」：结算页退出响一次（`Player.Restart` → `MakeCurrent`，结算页紧挨在 Player 上方）', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await importAndStartRound(page, 944202)
  await page.waitForTimeout(800)
  await clearUiSounds(page)
  await page.getByTestId('results-retry').click()
  const exits = await waitForUiSounds(page, (e) => e.tag === 'screen-exit')
  expect(exits).toHaveLength(1)
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'screen-exit' && e.seq !== exits[0]!.seq, 500)).toEqual([])
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// L1 logo 悬停心跳（C11）：`OsuLogo.OnNewBeat`，悬停且有点击动作时每拍响，延迟 early_activation
// ───────────────────────────────────────────────────────────────────────────────────────────
test('L1 logo 悬停心跳：悬停时每拍一声（拍号 % 4 == 0 是 downbeat，其余 heartbeat 音高 [0.95, 1.05)，延迟 60 ms）；没悬停不响', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  const logo = page.getByTestId('menu-logo')

  // 指针在远处：跨过两拍以上，一声都没有。
  await page.mouse.move(6, 420)
  await page.waitForTimeout(300)
  await clearUiSounds(page)
  await page.waitForTimeout(2600)
  expect((await allEvents(page)).filter((e) => e.tag.startsWith('logo-beat'))).toEqual([])

  // 悬停在 logo 上：没有曲目时是 60 BPM 的静息拍（一秒一拍），拍号连续递增。
  const c = await centreOf(logo)
  await page.mouse.move(c.x, c.y)
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  const beats = await waitForUiSounds(page, (e) => e.tag.startsWith('logo-beat'), 3, 6000)
  const indexOf = (e: UiSoundEvent): number => Number(e.tag.slice('logo-beat:'.length))
  for (const e of beats) {
    expect(e.delayMs).toBe(60) // OsuLogo.cs:103,305
    if (indexOf(e) % 4 === 0) {
      expect(e.sample).toBe('menuLogoDownbeat')
      expect(e.pitch).toBe(1)
    } else {
      expect(e.sample).toBe('menuLogoHeartbeat')
      expect(e.pitch).toBeGreaterThanOrEqual(0.95) // 1 - 0.1 / 2 + [0, 0.1)（OsuLogo.cs:315）
      expect(e.pitch).toBeLessThan(1.05)
    }
  }
  for (let i = 1; i < beats.length; i++) expect(indexOf(beats[i]!)).toBe(indexOf(beats[i - 1]!) + 1)

  // 指针移开，心跳停。
  await page.mouse.move(6, 420)
  await page.waitForTimeout(200)
  await clearUiSounds(page)
  await page.waitForTimeout(2300)
  expect((await allEvents(page)).filter((e) => e.tag.startsWith('logo-beat'))).toEqual([])
  expect(errors).toEqual([])
})
