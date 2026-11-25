// 301：全局模式（ruleset）与工具栏的模式选择器。官方 `Toolbar.cs:116-141`（选择器在左侧设置、主菜单之后）、`ToolbarRulesetSelector.cs:156-168`（Ctrl+1–9）、
// `OsuGame.cs:420-436`（模式持久化）、`OsuGame.cs:751-757`（呈现别的模式的谱面时切模式）、`BeatmapCarouselFilterMatching.cs:56`（选歌页只列当前模式）。

import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { gotoMainMenuInitial, gotoSongSelect, playFromMainMenu, revealToolbar, waitRulesetPersisted } from './helpers/navigation'
import { clickUnlessSelected, difficultyRow, setPanel } from './helpers/songSelect43o'

const AUDIO = toneWav(1)

const activeMode = (page: Page) => page.locator('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')

/** 全局选中（测试钩子 `__ow301GlobalSelection`，`SongSelect.svelte`）；没有选中时为 null。 */
async function selectionOf(page: Page): Promise<{ mode: string; difficultyFilename: string; setId: string } | null> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __ow301GlobalSelection?: () => unknown }).__ow301GlobalSelection
    return hook ? (hook() as { mode: string; difficultyFilename: string; setId: string } | null) : null
  })
}

/** 线的中心与当前模式按钮的中心相差多少像素（线在动画之后落在按钮下面）。 */
async function lineOffsetFromActive(page: Page): Promise<number> {
  return page.evaluate(() => {
    const line = document.querySelector<HTMLElement>('.ruleset-line')
    const active = document.querySelector<HTMLElement>('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')
    if (!line || !active) return Number.POSITIVE_INFINITY
    const l = line.getBoundingClientRect()
    const a = active.getBoundingClientRect()
    return Math.abs(l.left + l.width / 2 - (a.left + a.width / 2))
  })
}

/** 一份只含一个难度的 .osz：`mode` 是官方 `[General] Mode`（0 osu、1 taiko、2 catch、3 mania）。夹具的 .osu 由 `buildMenuTestOsu` 写成 osu!standard，这里只改模式那一行。 */
function oszOf(mode: 0 | 1 | 2 | 3, setId: number, title: string, version: string): { name: string; mimeType: string; buffer: Buffer } {
  const osu = buildMenuTestOsu({ setId, version, previewTimeMs: 0, lastObjectTimeMs: 2000, title }).replace('Mode: 0', `Mode: ${mode}`)
  return {
    name: `${version.toLowerCase()}.osz`,
    mimeType: 'application/octet-stream',
    buffer: buildMenuTestOsz({ [`${version}.osu`]: osu }, AUDIO),
  }
}

test('工具栏左侧有四个模式按钮，缺省 osu! 为当前模式，线落在它下面', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  const group = page.getByTestId('toolbar-rulesets')
  await expect(group).toBeVisible()
  await expect(group.locator('[data-testid^="toolbar-ruleset-"]')).toHaveCount(4)
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')
  await expect.poll(() => lineOffsetFromActive(page)).toBeLessThan(2)

  expect(errors).toEqual([])
})

test('点击模式按钮即切换，线滑到新按钮下面，刷新之后仍是这个模式', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect.poll(() => lineOffsetFromActive(page), { timeout: 2000 }).toBeLessThan(2)

  // 345：刷新前等模式真的落盘（设置写回防抖 100 ms），否则刷新后读回的仍是 osu!
  await waitRulesetPersisted(page, 'taiko')
  await page.reload()
  await gotoMainMenuInitial(page)
  await revealToolbar(page)
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')

  expect(errors).toEqual([])
})

test('Ctrl+1..4 切到对应模式；Ctrl+5 没有对应模式，当前模式不动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  await page.keyboard.press('Control+3')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'catch')
  await page.keyboard.press('Control+5')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'catch')
  await page.keyboard.press('Control+4')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'mania')
  await page.keyboard.press('Control+1')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')

  expect(errors).toEqual([])
})

test('导入别的模式的谱面：列表自动切到那个模式；切回原模式这份谱面不列出，切回来又出现', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')

  await page.getByTestId('osz-file-input').setInputFiles(oszOf(1, 301001, 'Ruleset Taiko Only', 'TaikoOnly'))
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect(setPanel(page, 'Ruleset Taiko Only')).toBeVisible()

  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect(setPanel(page, 'Ruleset Taiko Only')).toHaveCount(0)
  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(setPanel(page, 'Ruleset Taiko Only')).toBeVisible()

  expect(errors).toEqual([])
})

test('全局模式切换后，选中项不在新模式里就落到新模式的谱面上（导入也会切到它的模式）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 301101, 'Ruleset Osu Only', 'OsuOnly'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu' })

  await page.getByTestId('osz-file-input').setInputFiles(oszOf(1, 301102, 'Ruleset Taiko Only', 'TaikoOnly'))
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'taiko' })

  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu' })
  await expect(setPanel(page, 'Ruleset Taiko Only')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('当前模式没有谱面、库里有别的模式：无结果占位给一条「切换模式」，点它切到有谱面的那个模式', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(oszOf(1, 301201, 'Switch Hint Taiko', 'HintTaiko'))
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')

  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect(page.getByTestId('no-results-switch-mode')).toBeVisible()
  await page.getByTestId('no-results-switch-mode').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect(setPanel(page, 'Switch Hint Taiko')).toBeVisible()

  expect(errors).toEqual([])
})

/** 选中一份难度、按回车开局，等到结算页（夹具两秒、不操作，谱面跑完即结算）。 */
async function playToResults(page: Page, version: string): Promise<void> {
  await clickUnlessSelected(difficultyRow(page, version))
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
}

/** 某个 `tag` 的声音事件条数（`window.__owUiSounds`，`uiSounds.ts`）。 */
function soundCount(page: Page, tag: string): Promise<number> {
  return page.evaluate(
    (t) => (window as unknown as { __owUiSounds: () => { events: { tag: string }[] } }).__owUiSounds().events.filter((e) => e.tag === t).length,
    tag,
  )
}

test('结算页：模式选择器禁用，Ctrl+数字不生效（官方 ResultsScreen.DisallowExternalBeatmapRulesetChanges，ResultsScreen.cs:45）', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 301601, 'Results Disabled Osu', 'ResultsOsu'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu' })

  await playToResults(page, 'ResultsOsu')
  await expect(page.getByTestId('toolbar-ruleset-taiko')).toBeDisabled()
  await expect(page.locator('.ruleset-selector')).toHaveClass(/is-disabled/)
  await page.keyboard.press('Control+Digit2')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')

  expect(errors).toEqual([])
})

test('结算页切过模式再返回选歌页：全局模式与选中项一致（切模式、开局、结算、返回后选中仍是这份谱面）', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 夹具用 osu：mania 夹具不操作时会判失败、停在失败页，到不了结算（与「导入落点」用例的 mania 夹具不同，那里不开局）。
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 301701, 'Back Osu', 'BackOsu'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'BackOsu.osu' })
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(1, 301702, 'Back Taiko', 'BackTaiko'))
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'BackOsu.osu' })

  await playToResults(page, 'BackOsu')
  await page.getByTestId('results-back').click()
  await expect(difficultyRow(page, 'BackOsu')).toBeVisible()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'BackOsu.osu' })

  expect(errors).toEqual([])
})

test('导入别的模式的谱面：选中落在刚导入的那张，同模式里有别张也不随机换', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 301801, 'Landing Osu', 'LandingOsu'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu' })

  // 每一轮都在 osu 里导入一张新的 mania 谱面：切过去之后同模式里已经有别张，回落若是随机的，几轮里几乎必有一轮选错。
  for (const [i, setId] of [301802, 301803, 301804].entries()) {
    const version = `LandingMania${String.fromCharCode(65 + i)}`
    await page.getByTestId('toolbar-ruleset-osu').click()
    await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'LandingOsu.osu' })
    await page.getByTestId('osz-file-input').setInputFiles(oszOf(3, setId, version, version))
    await expect(activeMode(page)).toHaveAttribute('data-mode', 'mania')
    await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'mania', difficultyFilename: `${version}.osu` })
  }

  expect(errors).toEqual([])
})

test('工具栏模式按钮：悬停播悬停音、点击不播点击音（官方 ToolbarRulesetTabButton.cs:43 只挂 HoverSounds；换模式的声音只有切换音）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.evaluate(() => (window as unknown as { __owUiSoundsClear: () => void }).__owUiSoundsClear())

  await page.getByTestId('toolbar-ruleset-taiko').hover()
  await expect.poll(() => soundCount(page, 'toolbar-ruleset')).toBeGreaterThan(0)
  const afterHover = await soundCount(page, 'toolbar-ruleset')

  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  expect(await soundCount(page, 'toolbar-ruleset')).toBe(afterHover)
  expect(await soundCount(page, 'ruleset-switch')).toBe(1)

  expect(errors).toEqual([])
})

test('点模式按钮后焦点不留在按钮上（否则紧接着的 Enter 激活的是那个按钮，不是开局）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null)
  expect(focused).not.toBe('toolbar-ruleset-taiko')

  expect(errors).toEqual([])
})

test('AltGr（Ctrl+Alt）加数字不切模式：这是输入法的字符键，不是快捷键', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.keyboard.press('Control+Alt+Digit2')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')

  expect(errors).toEqual([])
})

test('模式选择器版式照官方：按钮宽 40、图标 20；线 18×3，落在按钮组底边上方 1（Toolbar.HEIGHT=40、ToolbarRulesetTabButton 底内边距 5、线 Y=-1）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  const reading = await page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }
    }
    const button = document.querySelector('[data-testid="toolbar-ruleset-taiko"]')
    return {
      s1: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s1')),
      group: box(document.querySelector('[data-testid="toolbar-rulesets"]')),
      button: box(button),
      icon: box(button?.querySelector('svg') ?? null),
      line: box(document.querySelector('.ruleset-line')),
    }
  })
  const s = reading.s1
  expect(reading.button!.width).toBeCloseTo(40 * s, 0)
  expect(reading.icon!.width).toBeCloseTo(20 * s, 0)
  expect(reading.line!.width).toBeCloseTo(18 * s, 0)
  expect(reading.line!.height).toBeCloseTo(3 * s, 0)
  expect(reading.group!.bottom - reading.line!.bottom).toBeCloseTo(1 * s, 0)

  const dir = process.env.OW_ARTIFACT_DIR
  if (dir) {
    // 四张画面（远端 e2e 产物）：osu 全屏、osu 工具栏、taiko 全屏、taiko 工具栏。
    fs.writeFileSync(path.join(dir, 'measure.json'), JSON.stringify(reading, null, 2))
    await page.screenshot({ path: path.join(dir, 'a-full-osu.png') })
    await page.getByTestId('toolbar').screenshot({ path: path.join(dir, 'b-toolbar-osu.png') })
    await page.getByTestId('toolbar-ruleset-taiko').click()
    await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
    await page.screenshot({ path: path.join(dir, 'c-full-taiko.png') })
    await page.getByTestId('toolbar').screenshot({ path: path.join(dir, 'd-toolbar-taiko.png') })
  }

  expect(errors).toEqual([])
})

test('游玩屏：模式选择器禁用，Ctrl+数字不生效（官方 PlayerLoader.cs:61 与 OsuScreen.cs:137：游玩屏同样不许外部换模式）', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 301901, 'Play Disabled Osu', 'PlayDisabledOsu'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu' })

  await clickUnlessSelected(difficultyRow(page, 'PlayDisabledOsu'))
  await page.keyboard.press('Enter')
  // 夹具两秒就结算：先暂停把游玩屏留住，下面的断言都是在游玩屏上做的（结算页上同样禁用，不能拿它代替）。
  const play = page.getByTestId('gameplay')
  await expect(play).toHaveAttribute('data-play-state', 'playing', { timeout: 30_000 })
  await page.keyboard.press('Escape')
  await expect(play).toHaveAttribute('data-play-state', 'paused')

  await expect(page.getByTestId('toolbar-ruleset-taiko')).toBeDisabled()
  await expect(page.locator('.ruleset-selector')).toHaveClass(/is-disabled/)
  await page.keyboard.press('Control+Digit2')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')
  await expect(play).toHaveAttribute('data-play-state', 'paused')

  expect(errors).toEqual([])
})

test('通知点开：别的模式的谱面集被呈现时，选中那一张并切到它的模式（官方 OsuGame.PresentBeatmap，OsuGame.cs:751-757）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 301951, 'Present Osu', 'PresentOsu'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'PresentOsu.osu' })

  // 导入一张 mania 谱面集，然后把模式与选中挪回 osu：这样下面只剩「点开通知」这一条路径把它换回来。
  // 导入的落点（若有）在完成卡出现之后才落下，先等它：选中变了就是落下了，没变（基线没有落点）就等两秒，之后再挪。
  const beforeImport = JSON.stringify(await selectionOf(page))
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(3, 301952, 'Present Mania', 'PresentMania'))
  await expect
    .poll(async () => JSON.stringify(await selectionOf(page)), { timeout: 2_000 })
    .not.toBe(beforeImport)
    .catch(() => undefined)
  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'PresentOsu.osu' })

  // 点开导入完成卡（点正文，不点 ×）。
  const card = page.getByTestId('notification-item').filter({ hasText: 'Present Mania' })
  await expect(card).toBeVisible()
  await card.click({ position: { x: 60, y: 10 } })
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'mania')
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'mania', difficultyFilename: 'PresentMania.osu' })

  expect(errors).toEqual([])
})

test('初始恢复：保存的选中项在别的模式时，回到选歌页选中项与全局模式一致（恢复时切到选中项的模式；官方 SongSelect.OnEntering/OnResuming 的全局谱面）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 301961, 'Restore Osu', 'RestoreOsu'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'RestoreOsu.osu' })
  await playToResults(page, 'RestoreOsu')
  await page.getByTestId('results-back').click()
  await expect(difficultyRow(page, 'RestoreOsu')).toBeVisible()
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'RestoreOsu.osu' })

  // 在主菜单上把模式切到 taiko（选歌页没挂载，选中项不被挪走，点唱机仍是 RestoreOsu），再进选歌页。
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await playFromMainMenu(page)

  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'RestoreOsu.osu' })

  expect(errors).toEqual([])
})

test('一批导入里先来别的模式的谱面集、后来当前模式的：不切模式，选中照旧（presentImportedSet 看全部新集合，不只第一张）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 302001, 'Batch Seed', 'BatchSeedOsu'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'BatchSeedOsu.osu' })

  // 一批里先来 taiko、后来 osu（导入按文件顺序逐个处理，`importFlow.ts` 的 `for` 循环）。
  await page.getByTestId('osz-file-input').setInputFiles([oszOf(1, 302002, 'Batch Taiko', 'BatchTaiko'), oszOf(0, 302003, 'Batch Osu', 'BatchOsu')])
  // 同步点：新的 osu 集合出现在列表里（这一步的决定在刷新之后做）。切到 taiko 的话 osu 集合的面板不可见，这里等超时即红。
  await expect(setPanel(page, 'Batch Osu')).toBeVisible()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu', difficultyFilename: 'BatchSeedOsu.osu' })

  expect(errors).toEqual([])
})
