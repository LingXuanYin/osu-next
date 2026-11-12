// 44 段 F：文本框打字反馈（C5）的端到端接线。规则出处：rules.md C5 行；官方 `OsuTextBox`（`pinned-b11b274d`，`osu.Game/Graphics/UserInterface/OsuTextBox.cs`）
// `:97-112` 样本、`:301-318` 每个文本框自己的 15 ms 节流与音高 `0.98 + [0, 0.04)`。规则的单测在 `src/audio/ui/textInputSounds.test.mts`；这里测的是接线。
//
// 运行：node tools/local/e2e.mjs 44f 42500 --gpu tests/44f-ui-sounds-text-inputs.spec.ts
//
// 接缝：五个文本框各自挂的 `use:textInputSounds`。读数是只读钩子 `window.__owUiSounds()`（helper `tests/helpers/uiSounds44.ts`），按来源标记过滤（缺省 = 元素的 `data-testid`）。
// 每个文本框一条用例：聚焦后打两个字（加字符：`keyPress1-4` 之一，音高在 [0.98, 1.02)），退格删一个字（`keyDelete`）。
// 回车：普通文本框播一次确认音（`keyConfirm`）；两个搜索框不播（官方 `SearchTextBox`：`AllowCommit => false`，`SearchTextBox.cs:13`；回车只做输入法收尾，`:51-63`）。
//   TI1 选歌搜索框 `search-input`（`SongSelect.svelte`）
//   TI2 Mods 搜索框 `mod-panel-search`（`SongSelect.svelte`；票面 44 的 C5 条：选歌搜索框、Mods 搜索框与预设名）
//   TI3 种子框 `mod-setting-rd-seed`（`ModCustomisationPanel.svelte`，RD 的 Seed）
//   TI4 预设名 `mod-preset-name`、TI5 预设描述 `mod-preset-description`（`ModPresetPopover.svelte`）
//
// 结构：声音断言包在 `row('行名', …)` 里，失败记成带行名的软断言、测试继续往下走（同 44e 的 S5），所以哪个框没接线，红的就是哪一行。
// 每条用例开页面，收集 console error 与 pageerror 并断言为空。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods } from './helpers/songSelect43d'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { byTag, clearUiSounds, playsOf, uiSoundsAfterSettle, type UiSoundEvent } from './helpers/uiSounds44'

test.setTimeout(120_000)

/** 搜索框回车不响确认音的官方出处：`SearchTextBox` 的 `AllowCommit => false`（`SearchTextBox.cs:13`），回车只做输入法收尾、不进 `Commit()`（`:51-63`）。 */
const SEARCH_ENTER_SILENT = '官方 SearchTextBox：AllowCommit => false（SearchTextBox.cs:13），回车只做输入法收尾、不进 Commit()（:51-63）：搜索框回车不响确认音'

// 一份单难度谱面，足够让选歌页的控件与 Mods 面板可用（夹具写法同 43l 的 `fixture`）。
const osu = buildMenuTestOsu({ setId: 844601, version: '44f-text', title: '44f 文本框', previewTimeMs: 300, lastObjectTimeMs: 3000 })
const FIXTURE = { name: '44f-844601.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(1)) }

/** 一行规则的声音断言组：失败记成带行名的软断言，测试往下走（与 44e 的 `row` 同写法）。 */
async function row(name: string, body: () => Promise<void>): Promise<void> {
  try {
    await body()
  } catch (error) {
    const first = String(error instanceof Error ? error.message : error).split('\n')[0]
    expect.soft(false, `[行 ${name}] ${first}`).toBe(true)
  }
}

/** 某个来源标记的 play 事件。先等 100 ms：接线处的回调是 setTimeout(0)，要等它落进日志再读。 */
async function playsFor(page: Page, tag: string): Promise<UiSoundEvent[]> {
  const events = await uiSoundsAfterSettle(page, () => true, 100)
  return playsOf(byTag(events, tag))
}

/** 加字符：每个字一条，样本是四个按键音之一，音高 `0.98 + [0, 0.04)`（`OsuTextBox.cs:305`）。 */
function expectKeyPresses(plays: readonly UiSoundEvent[], count: number): void {
  expect(plays, `应当有 ${count} 条加字符`).toHaveLength(count)
  for (const e of plays) {
    expect(e.sample).toMatch(/^keyPress[1-4]$/)
    expect(e.pitch).toBeGreaterThanOrEqual(0.98)
    expect(e.pitch).toBeLessThan(1.02)
  }
}

/** 删除、确认这类单一样本：样本序列必须正好是 `samples`，音高在同一范围内。 */
function expectSamples(plays: readonly UiSoundEvent[], samples: readonly string[]): void {
  expect(plays.map((e) => e.sample)).toEqual(samples)
  for (const e of plays) {
    expect(e.pitch).toBeGreaterThanOrEqual(0.98)
    expect(e.pitch).toBeLessThan(1.02)
  }
}

/** 进选歌页、导入一份谱面，等它出现（控件才是可用态）。 */
async function libraryReady(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(FIXTURE)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 60_000 })
}

/** 打开 Mods 面板、选中 hd（选中非空时「+」钮才可用），打开新建预设弹层。 */
async function openAddPreset(page: Page): Promise<void> {
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hd').click()
  await expect(page.getByTestId('mod-chip-hd')).toHaveClass(/active/)
  await page.getByTestId('mod-preset-add').click()
  await expect(page.getByTestId('mod-preset-popover')).toBeVisible()
}

test('TI1 选歌搜索框：聚焦后打两个字播加字符，退格播删除，回车不播确认（SearchTextBox 不提交；标记 search-input）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryReady(page)
  const search = page.getByTestId('search-input')
  await expect(search).toBeEnabled()
  await search.focus()
  await clearUiSounds(page)

  await page.keyboard.type('ab', { delay: 80 })
  await row('TI1.加字符', async () => expectKeyPresses(await playsFor(page, 'search-input'), 2))

  await clearUiSounds(page)
  await page.keyboard.press('Backspace')
  await row('TI1.删除', async () => expectSamples(await playsFor(page, 'search-input'), ['keyDelete']))

  await clearUiSounds(page)
  await page.keyboard.press('Enter')
  await row('TI1.回车不响确认', async () => expect(await playsFor(page, 'search-input'), SEARCH_ENTER_SILENT).toEqual([]))
  expect(errors).toEqual([])
})

test('TI2 Mods 搜索框：聚焦后打两个字播加字符，退格播删除，回车不播确认（SearchTextBox 不提交；标记 mod-panel-search）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryReady(page)
  await openSongSelectMods(page)
  const modSearch = page.getByTestId('mod-panel-search')
  await modSearch.focus()
  await expect(modSearch).toBeFocused()
  await clearUiSounds(page)

  await page.keyboard.type('ab', { delay: 80 })
  await row('TI2.加字符', async () => expectKeyPresses(await playsFor(page, 'mod-panel-search'), 2))

  await clearUiSounds(page)
  await page.keyboard.press('Backspace')
  await row('TI2.删除', async () => expectSamples(await playsFor(page, 'mod-panel-search'), ['keyDelete']))

  await clearUiSounds(page)
  await page.keyboard.press('Enter')
  await row('TI2.回车不响确认', async () => expect(await playsFor(page, 'mod-panel-search'), SEARCH_ENTER_SILENT).toEqual([]))
  expect(errors).toEqual([])
})

test('TI3 种子框：选中 RD、展开定制区后打两个数字播加字符，退格播删除，回车播确认（标记 mod-setting-rd-seed）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryReady(page)
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-rd').click()
  await expect(page.getByTestId('mod-chip-rd')).toHaveClass(/active/)
  await page.getByTestId('mod-customisation-header').hover()
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  const seed = page.getByTestId('mod-setting-rd-seed')
  await expect(seed).toBeVisible()
  await seed.focus()
  await expect(seed).toBeFocused()
  await clearUiSounds(page)

  await page.keyboard.type('12', { delay: 80 })
  await row('TI3.加字符', async () => expectKeyPresses(await playsFor(page, 'mod-setting-rd-seed'), 2))

  await clearUiSounds(page)
  await page.keyboard.press('Backspace')
  await row('TI3.删除', async () => expectSamples(await playsFor(page, 'mod-setting-rd-seed'), ['keyDelete']))

  await clearUiSounds(page)
  await page.keyboard.press('Enter')
  await row('TI3.回车确认', async () => expectSamples(await playsFor(page, 'mod-setting-rd-seed'), ['keyConfirm']))
  expect(errors).toEqual([])
})

test('TI4 预设名框：新建弹层打开即聚焦，打两个字播加字符，退格播删除，回车播确认（回车同时提交并收起弹层；标记 mod-preset-name）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryReady(page)
  await openAddPreset(page)
  await expect(page.getByTestId('mod-preset-name'), '打开时焦点在名字框').toBeFocused()
  await clearUiSounds(page)

  await page.keyboard.type('ab', { delay: 80 })
  await row('TI4.加字符', async () => expectKeyPresses(await playsFor(page, 'mod-preset-name'), 2))

  await clearUiSounds(page)
  await page.keyboard.press('Backspace')
  await row('TI4.删除', async () => expectSamples(await playsFor(page, 'mod-preset-name'), ['keyDelete']))

  await clearUiSounds(page)
  await page.keyboard.press('Enter')
  await row('TI4.回车确认', async () => expectSamples(await playsFor(page, 'mod-preset-name'), ['keyConfirm']))
  expect(errors).toEqual([])
})

test('TI5 预设描述框：点到描述框后打两个字播加字符，退格播删除，回车播确认（标记 mod-preset-description）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await libraryReady(page)
  await openAddPreset(page)
  const description = page.getByTestId('mod-preset-description')
  await description.focus()
  await expect(description).toBeFocused()
  await clearUiSounds(page)

  await page.keyboard.type('cd', { delay: 80 })
  await row('TI5.加字符', async () => expectKeyPresses(await playsFor(page, 'mod-preset-description'), 2))

  await clearUiSounds(page)
  await page.keyboard.press('Backspace')
  await row('TI5.删除', async () => expectSamples(await playsFor(page, 'mod-preset-description'), ['keyDelete']))

  await clearUiSounds(page)
  await page.keyboard.press('Enter')
  await row('TI5.回车确认', async () => expectSamples(await playsFor(page, 'mod-preset-description'), ['keyConfirm']))
  expect(errors).toEqual([])
})
