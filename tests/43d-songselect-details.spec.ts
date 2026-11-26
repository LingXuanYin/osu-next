// Cloud-only 43d guards; predictions precede execution in
// .scratch/rebuild/lane-reports-2026-10-01/43d-cloud/acceptance-predictions.md
// （原先指向 `.tmp/43d/acceptance-predictions.md`——那个路径随容器回收就没、也不在仓库里，
//  43d R6a 第 13 条改成实际留存的那份。）
// Fixed reference pinned-b11b274d: SongSelect.cs:349-380,787-791; ScreenFooter.cs:93-146,363-374;
// BeatmapDetailsArea.cs:28-43,79-98; BeatmapDifficultyCache.cs:76-89,126-145,260-264.
//
// 43o 改动（原因码 C1、C2、C3，见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：轮播改成「集合面板 + 展开集合的难度面板」后，
//   - 导入文件名只显示在单独成行的难度面板上（集内难度面板不带，R37），`importFixture` 改成等集合面板（标题）出现再点它（选推荐难度，单集合本已自动选中展开）；
//   - `rowFor` 按版本名取难度面板（集内难度面板不含集合标题；本文件里版本名互不相同），选中集合展开时它们都在；
//   - Options 用例里第二次导入（`43d Start`）后库里有两个同名集合，选中仍在第一个集合里，新集合收起着——点那个唯一收起的集合面板再点它的难度；
//   - 空库断言仍是 `beatmap-row` 为 0（C1 不影响）；
//   - 「模式字段」用例连续导入四个同标题的集合：集合面板上认不出是哪个，`fixture` 按模式换艺术家（`43d-artist-<mode>`），`importFixture` 按艺术家取集合面板。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import type { StoredBeatmapSetMeta } from '../src/storage/library.ts'
import type { StoredScoreRecord } from '../src/scores/types.ts'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { globalSettled } from './helpers/songSelect43m'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { openSongSelectMods, closeSongSelectMods, openSongSelectOptions, decodePng } from './helpers/songSelect43d'
import { collectPageErrors } from './helpers/pageErrors'
import { clickUnlessSelected, difficultyRow, rowBody, setPanel } from './helpers/songSelect43o'

test.use({ viewport: { width: 1024, height: 768 } })
const title = '43d local wedge title'

function fixture(mode = 0, source = '43d local source', version = '43d Details'): Buffer {
  const osu = buildMenuTestOsu({ setId: 843071 + mode, title, version, previewTimeMs: 0, lastObjectTimeMs: 1800 })
    .replace('Mode: 0', `Mode: ${mode}`)
    .replace('Artist:05b-agent', `Artist:43d-artist-${mode}`)
    .replace('ArtistUnicode:05b-agent', `ArtistUnicode:43d-artist-${mode}`)
    .replace('Tags:', `Source:${source}\nTags:one two three four five six seven eight`)
    .replace('100,100,1800,5,0,0:0:0:0:', '100,100,1000,5,0,0:0:0:0:\n200,200,1800,1,0,0:0:0:0:')
  return buildMenuTestOsz({ '43d.osu': osu }, toneWav(4))
}

async function importFixture(page: Page, mode = 0): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles({ name: `43d-${mode}.osz`, mimeType: 'application/octet-stream', buffer: fixture(mode) })
  // 四个模式的集合标题相同（`selected-title` 断言要的就是同一个标题），集合面板靠艺术家分辨：`fixture` 按模式给不同的艺术家。
  const panel = setPanel(page, `43d-artist-${mode}`).first()
  await expect(panel).toBeVisible({ timeout: 20_000 })
  await panel.click()
  // 43m-c（R3）：全局选中防抖 150 ms；先等它落定，后面 `difficulty-stats` 的 `evaluateAll` 不带重试，读到旧模式就错。
  await globalSettled(page)
  await expect(page.getByTestId('metadata-source')).toHaveText('43d local source')
}

async function centreHits(page: Page, id: string): Promise<boolean> {
  return page.getByTestId(id).evaluate((element) => {
    const r = element.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return hit !== null && element.contains(hit)
  })
}

for (const viewport of [{ width: 1024, height: 768 }, { width: 1024, height: 900 }, { width: 2560, height: 1080 }]) {
  test(`three footer slots and empty local entries at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.setViewportSize(viewport)
    await gotoSongSelect(page)
    await expect(page.getByTestId('empty-library')).toBeVisible()
    await expect(page.getByTestId('footer-mods')).toBeDisabled()
    await expect(page.getByTestId('random-button')).toBeDisabled()
    await expect(page.getByTestId('song-select-footer').locator('.ss-footer-button')).toHaveCount(3)
    // 筛选栏 = 1、1b、2（官方 `FilterControl.cs:124-207` 三条）；随机钮在页脚，不在筛选栏。
    await expect(page.locator('[data-filter-row="3"]')).toHaveCount(0)
    expect(await page.locator('[data-filter-row]').evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-row')))).toEqual(['1', '1b', '2'])
    await expect(page.locator('[data-filter-row] [data-testid="random-button"]')).toHaveCount(0)
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
    const u = Math.min(viewport.width / 1024, (viewport.height - 40 * s1) / 768)
    for (const [slot, id] of ['footer-mods', 'random-button', 'footer-options'].entries()) {
      const r = await page.getByTestId(id).boundingBox()
      expect(r).not.toBeNull()
      expect(Math.abs(r!.x - (312 + 123 * slot) * u)).toBeLessThanOrEqual(0.5)
      expect(Math.abs(r!.width - 116 * u)).toBeLessThanOrEqual(0.5)
      expect(Math.abs(r!.y - (viewport.height - 65 * u))).toBeLessThanOrEqual(0.5)
    }
    expect(await centreHits(page, 'footer-options')).toBe(true)
    const corner = await page.evaluate(({ height }) => document.elementFromPoint(1, height - 1)?.closest('[data-testid="footer-back"]') !== null, viewport)
    expect(corner).toBe(true)
    await openSongSelectOptions(page)
    await expect(page.getByTestId('footer-import')).toBeEnabled()
    const chooserPromise = page.waitForEvent('filechooser')
    await page.getByTestId('footer-import').click()
    const chooser = await chooserPromise
    await chooser.setFiles({ name: '43d.osz', mimeType: 'application/octet-stream', buffer: fixture() })
    await expect(page.getByTestId('options-panel')).toHaveCount(0)
    await expect(page.getByTestId('title-wedge')).toContainText(title)
    await expect(page.getByTestId('metadata-source')).toHaveText('43d local source')
    await expect(page.getByTestId('song-select')).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('local title/metadata remain across tabs, modes expose the official field set, tags stay reachable', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  for (const [mode, expected] of [[0, ['CS', 'AR', 'OD', 'HP']], [1, ['OD', 'HP', 'SS']], [2, ['CS', 'AR', 'HP']], [3, ['KC', 'OD', 'HP']]] as const) {
    await importFixture(page, mode)
    await expect(page.getByTestId('selected-title')).toHaveText(title)
    // 43i（D72）把楔形星级从「导入时的无 mod 星级」换成了跟随当前 mods 的值（官方
    // `BeatmapTitleWedge.DifficultyDisplay.cs:254` 要的就是一个跟随当前 mods 的 bindable），
    // 所以这里不再标注「无 mod 星级」；本用例只管这个字段还在、格式合法（或明确的「未知」），
    // 三个 mod 组合下的数值断言在 `43i-songselect-mod-star-rating.spec.ts`。
    await expect(page.getByTestId('selected-star')).toHaveText(/^(未知|\d+\.\d{2})$/)
    expect(await page.getByTestId('difficulty-stats').locator('[data-stat]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-stat')))).toEqual([...expected])
    await expect(page.getByTestId('metadata-tags')).not.toContainText('eight')
    await page.getByTestId('metadata-tags-more').click()
    await expect(page.getByTestId('metadata-tags')).toContainText('eight')
    await page.getByTestId('ranking-tab').click()
    await expect(page.getByTestId('selected-title')).toHaveText(title)
    await expect(page.getByTestId('score-empty')).toBeVisible()
    await expect(page.getByTestId('selected-star')).toHaveText(/^(未知|\d+\.\d{2})$/)
    await page.getByTestId('details-tab').click()
  }
  expect(errors).toEqual([])
})

test('Mods stays outside Details; its selection and the mod-following star survive close/reopen; Back first closes', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)
  await expect(page.getByTestId('mod-panel')).toHaveCount(0)
  const star = await page.getByTestId('selected-star').textContent()
  await openSongSelectMods(page)
  await expect(page.getByTestId('details-panel').getByTestId('mod-panel')).toHaveCount(0)
  await page.getByTestId('mod-chip-hr').click()
  await expect(page.getByTestId('mod-chip-hr')).toHaveClass(/active/)
  await page.getByTestId('footer-back').click()
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  // 43l（leader 裁定 2026-10-16 Q1）原值 → 新值 + 理由：原值 `footer-mods`（面板关闭后焦点还给页脚按钮）；新值 `search-input`。
  // 理由：这里的面板是被**鼠标**点开的，Q1 规则只让键盘激活打开的还给那个按钮，其余一律回搜索框
  // （官方：浮层隐藏后框架把焦点交还 `HoldFocus` 的搜索框，`FocusedOverlayContainer.cs:23-25`）。键盘打开的分支由 `43l-songselect-search-hold-focus.spec.ts` TC13 钉住。
  await expect(page.getByTestId('search-input')).toBeFocused()
  await expect(page.getByTestId('song-select')).toBeVisible()
  // 43i（D72）之后楔形星级**跟随当前 mods**（官方 `BeatmapTitleWedge.DifficultyDisplay.cs:254`），
  // 所以这里不能再断言"与打开面板前相等"。本用例要钉的是别的东西：**关闭/重开面板本身不改变 mods**
  // ——参照系改成"HR 生效并算完之后的值"，它在重开面板、再关掉之后必须一模一样。
  // 先等跟随器算完：HR 生效后有 150 ms 防抖（`DIFFICULTY_CALCULATION_DEBOUNCE_MS`，官方
  // `SongSelect.cs:76`）才会开始算，面板一关就读会读到还没更新的近似值。数值本身随 mod 变化与否
  // 在 `43i-songselect-mod-star-rating.spec.ts`（对照官方 oracle）里钉；这条两位小数的两个值在
  // 这个只有两个物件的夹具上可能恰好相同，所以这里**不**断言 `不等于` 无 mod 值。
  await page.waitForTimeout(600)
  const starWithHr = await page.getByTestId('selected-star').textContent()
  await openSongSelectMods(page)
  await expect(page.getByTestId('mod-chip-hr')).toHaveClass(/active/)
  await closeSongSelectMods(page)
  await page.waitForTimeout(600)
  expect(await page.getByTestId('selected-star').textContent()).toBe(starWithHr)
  expect(star).toMatch(/^\d+\.\d{2}$/)
  await page.getByTestId('footer-back').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  expect(errors).toEqual([])
})

async function seedLocalScores(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const open = (name: string) => new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const library = await open('osu-web-library-meta')
    const metas = await new Promise<StoredBeatmapSetMeta[]>((resolve, reject) => {
      const request = library.transaction('meta').objectStore('meta').getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    library.close()
    const diff = metas[0].sets[0]
    const db = await open('osu-web-scores')
    const records: StoredScoreRecord[] = [
      { id: '43d-score-nomod', beatmapMd5: diff.beatmapMd5, mode: diff.mode, title: diff.title, artist: diff.artist, version: diff.version, totalScore: 900000, accuracy: 0.95, highestCombo: 2, rank: 3, mods: [], playedAt: 1000 },
      { id: '43d-score-hr', beatmapMd5: diff.beatmapMd5, mode: diff.mode, title: diff.title, artist: diff.artist, version: diff.version, totalScore: 500000, accuracy: 0.8, highestCombo: 1, rank: 1, mods: ['HR'], playedAt: 2000 },
    ]
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite')
      for (const record of records) tx.objectStore('records').put(record, record.id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  })
}

test('local ranking remains unfiltered by selected mods; the clear-scores confirmation owns the toolbar hit', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)
  await seedLocalScores(page)
  await reloadToSongSelect(page)
  await expect(page.getByTestId('metadata-source')).toHaveText('43d local source')
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hr').click()
  await closeSongSelectMods(page)
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(2)
  await expect(page.getByTestId('score-sort')).toHaveAttribute('data-value', 'score')
  expect(await page.getByTestId('score-total').allTextContents()).toEqual(['900,000', '500,000'])
  await selectOption(page.getByTestId('score-sort'), 'date')
  expect(await page.getByTestId('score-total').allTextContents()).toEqual(['500,000', '900,000'])
  // 清空确认框从 Options 弹层打开（官方 `SoloSongSelect.cs:88-91`），覆盖工具栏的几何在这里量。
  await openSongSelectOptions(page)
  await page.getByTestId('options-clear-scores').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  const topHit = await page.getByTestId('toolbar-home').evaluate((element) => {
    const r = element.getBoundingClientRect()
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-testid="confirm-dialog"]') !== null
  })
  expect(topHit).toBe(true)
  const geometry = await page.getByTestId('confirm-dialog').boundingBox()
  expect(geometry).toEqual({ x: 0, y: 0, width: 1024, height: 768 })
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('score-row')).toHaveCount(2)
  expect(errors).toEqual([])
})

for (const key of ['click', 'Enter', 'Space'] as const) {
  test(`logo ${key} starts the current difficulty via existing start guards`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await expect(page.getByTestId('menu-logo')).toBeDisabled()
    await importFixture(page)
    await expect(page.getByTestId('menu-logo')).toHaveAttribute('aria-label', '开始当前选中的难度')
    expect(await centreHits(page, 'menu-logo')).toBe(true)
    if (key === 'click') await page.getByTestId('menu-logo').click()
    else { await page.getByTestId('menu-logo').focus(); await page.keyboard.press(key) }
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
    expect(errors).toEqual([])
  })
}

// ---------------------------------------------------------------------------------------------
// 43d R6b：评审指出的覆盖缺口。以下用例全部从真实入口走（`gotoSongSelect` → 导入合成 `.osz`
// → 页脚按钮），不直接操作任何界面状态。
// ---------------------------------------------------------------------------------------------

/** 43d R6b：按住式确认（危险操作要按住 `DANGEROUS_HOLD_ACTIVATION_DELAY` 才生效，点一下
 *  立即松开不算）。与 `tests/library-management.spec.ts:86-94` 完全同款，但那份是文件内私有
 *  函数，本文件照仓内惯例自持一份。 */
async function holdConfirm(page: Page): Promise<void> {
  const confirmButton = page.getByTestId('confirm-dialog-confirm')
  const box = await confirmButton.boundingBox()
  if (!box) throw new Error('confirm-dialog-confirm 没有可见的 bounding box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
}

/** 43d R6b：一次导入一份含两个难度的集合（两份 `.osu` 的 `Version` 不同，`setId` 相同）。 */
async function importTwoDifficultySet(page: Page, name: string, versions: [string, string] = ['43d Alpha', '43d Beta']): Promise<void> {
  const osz = buildMenuTestOsz(
    {
      'a.osu': buildMenuTestOsu({ setId: 843200, title, version: versions[0], previewTimeMs: 0, lastObjectTimeMs: 1800 })
        .replace('Tags:', 'Source:43d local source\nTags:one two'),
      'b.osu': buildMenuTestOsu({ setId: 843200, title, version: versions[1], previewTimeMs: 0, lastObjectTimeMs: 1800 })
        .replace('100,100,1800,5,0,0:0:0:0:', '100,100,1000,5,0,0:0:0:0:\n200,200,1800,1,0,0:0:0:0:')
        .replace('Tags:', 'Source:43d local source\nTags:one two'),
    },
    toneWav(4),
  )
  await page.getByTestId('osz-file-input').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: osz })
  await expect(difficultyRow(page, versions[1]).first()).toBeVisible({ timeout: 20_000 })
}

/** 43d R6b / 43o：按版本名定位某一难度的面板。43o 起集内难度面板的文字是 `[version]` + 谱师 + 星级（不含集合标题），同一 `version` 在本文件里唯一；
 *  集合要展开它的难度面板才挂载（单集合导入后自动选中并展开）。`.first()` 只是给 `filter()` 一个确定的元素类型。 */
function rowFor(page: Page, version: string) {
  return difficultyRow(page, version).first()
}

test('Esc in the Mods search box clears the query first and only closes the panel on the second press', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)

  // 官方 `FocusedTextBox.cs:79-97`（`ClearTextOnBackKey`：文本非空时 Back 只清空文本并吃掉这次
  // 按键）与 `ModSelectOverlay.cs:589-596`（面板的 Back 处理顺序：先让聚焦的文本框吃，否则才关面板）。
  await openSongSelectMods(page)
  // 43u 改（原值：按开关按钮的文案判断要不要补点一下，因为搜索框可见性是持久化设置）；新值：不点。理由：搜索框常显、开关已移除（官方 `ModSelectOverlay.cs:189-193`，D183）。
  const search = page.getByTestId('mod-panel-search')
  await expect(search).toBeVisible()
  await search.click()
  await expect(search).toBeFocused()
  await search.fill('hard')
  await expect(search).toHaveValue('hard')

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await expect(search).toHaveValue('')

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  // 43l（leader 裁定 2026-10-16 Q1）原值 → 新值 + 理由：原值 `footer-mods`（面板关闭后焦点还给页脚按钮）；新值 `search-input`。
  // 理由：这里的面板是被**鼠标**点开的，Q1 规则只让键盘激活打开的还给那个按钮，其余一律回搜索框
  // （官方：浮层隐藏后框架把焦点交还 `HoldFocus` 的搜索框，`FocusedOverlayContainer.cs:23-25`）。键盘打开的分支由 `43l-songselect-search-hold-focus.spec.ts` TC13 钉住。
  await expect(page.getByTestId('search-input')).toBeFocused()
  await expect(page.getByTestId('song-select')).toBeVisible()
  expect(errors).toEqual([])
})

test('right-clicking the Mods footer button deselects every mod without opening the panel', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)

  // 官方 `FooterButtonMods.cs:199-205`：右键（`MouseButton.Right`）触发 `RequestDeselectAllMods`，
  // 与左键开关面板无关（并且 `preventDefault()` 掉浏览器自己的上下文菜单）。
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hr').click()
  await expect(page.getByTestId('mod-chip-hr')).toHaveClass(/active/)
  await closeSongSelectMods(page)
  await expect(page.getByTestId('footer-mods-summary')).toHaveClass(/is-visible/)
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('HR')

  await page.getByTestId('footer-mods').click({ button: 'right' })
  await expect(page.getByTestId('footer-mods-summary')).not.toHaveClass(/is-visible/)
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  expect(await page.getByTestId('difficulty-stats').locator('[data-stat]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-adjust')))).toEqual(['none', 'none', 'none', 'none'])

  await openSongSelectMods(page)
  await expect(page.getByTestId('mod-chip-hr')).not.toHaveClass(/active/)
  await closeSongSelectMods(page)
  expect(errors).toEqual([])
})

test('Mods summary shows the official acronyms and score multipliers with the matching trend', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)

  // 官方 `FooterButtonMods.cs:102-165,211-262`（摘要条的缩写 + 倍率）、倍率格式
  // `osu.Game/Utils/ModUtils.cs:272-281`（`>1` 向上取整、否则向下，`"0.00x"`）；osu! 的两个值来自
  // `OsuScoreMultiplierCalculatorV2.cs:19,28,111-118`——HR = 1.09、EZ 默认 = 0.8。
  const summary = page.getByTestId('footer-mods-summary')
  await expect(summary).not.toHaveClass(/is-visible/)
  await expect(summary).toHaveAttribute('data-trend', 'none')

  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hr').click()
  await closeSongSelectMods(page)
  await expect(summary).toHaveClass(/is-visible/)
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('HR')
  await expect(page.getByTestId('footer-mods-summary-multiplier')).toHaveText('1.09x')
  await expect(summary).toHaveAttribute('data-trend', 'up')

  // HR 与 EZ 互斥（`catalogue.ts` 的 `EXCLUSION_GROUPS` 里 `['EZ','HR']` 同组）：点 EZ 会顶掉 HR。
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-ez').click()
  await expect(page.getByTestId('mod-chip-hr')).not.toHaveClass(/active/)
  await closeSongSelectMods(page)
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('EZ')
  await expect(page.getByTestId('footer-mods-summary-multiplier')).toHaveText('0.80x')
  await expect(summary).toHaveAttribute('data-trend', 'down')
  expect(errors).toEqual([])
})

test('difficulty readout bars follow the official adjusted direction and CSS hooks for HR/EZ', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)

  // 夹具难度 HP5 / CS4 / OD5 / AR9（`tests/helpers/menu05b.ts` 的 `buildMenuTestOsu`）。
  // 官方 `BeatmapTitleWedge.StatisticDifficulty.cs:135-176`：底条画**原值**、调整条画**调整值**；
  // 相等时调整条透明、变难走红色渐变、变易走纯绿（`transform`/宽度 300ms OutQuint）。
  const statValues = () => page.getByTestId('difficulty-stats').locator('.ss-stat').evaluateAll(
    (elements) => elements.map((element) => [element.getAttribute('data-stat'), element.getAttribute('data-adjust'), element.querySelector('strong')?.textContent ?? '']),
  )
  const adjustedBarAfter = (label: string) => page.getByTestId('difficulty-stats').locator(`.ss-stat[data-stat="${label}"] .ss-stat-bar-adjusted`).evaluate(
    (element) => {
      const style = getComputedStyle(element, '::after')
      return { backgroundImage: style.backgroundImage, backgroundColor: style.backgroundColor }
    },
  )

  // 无 mod：四格都是 none（official：`AdjustedValue == Value` 时不画调整条、不显示箭头）。
  expect(await statValues()).toEqual([['CS', 'none', '4'], ['AR', 'none', '9'], ['OD', 'none', '5'], ['HP', 'none', '5']])
  for (const label of ['CS', 'AR', 'OD', 'HP']) {
    const bar = await adjustedBarAfter(label)
    expect(bar.backgroundImage, `${label} 无 mod 时调整条 ::after 不该有背景图`).toBe('none')
    expect(bar.backgroundColor, `${label} 无 mod 时调整条 ::after 该是透明`).toBe('rgba(0, 0, 0, 0)')
  }

  // HR（osu!）：CS ×1.3、AR/OD ×1.4、HP ×1.4 封顶 10。
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hr').click()
  await closeSongSelectMods(page)
  expect(await statValues()).toEqual([['CS', 'up', '5.2'], ['AR', 'up', '10'], ['OD', 'up', '7'], ['HP', 'up', '7']])
  // 证明 CSS 钩子真的按 `data-adjust` 生效，而不只是属性变了：变难时调整条 `::after` 是水平渐变。
  // 只断言 `backgroundImage`：产品 CSS 用的是 `background: linear-gradient(...)` 简写，
  // 简写会把 `background-color` 重置为透明，断言它等于会连正确实现一起红掉。
  // 02e（DEBTS D93）：这里不需要等。`background-image` 不在 `SongSelect.svelte:2864` 的过渡列表里（只过渡 width 与
  // background-color），`data-adjust` 变了它就是终态；本用例也不读 width。
  for (const label of ['CS', 'AR', 'OD', 'HP']) {
    const bar = await adjustedBarAfter(label)
    expect(bar.backgroundImage, `${label} 变难时调整条 ::after 该是渐变`).toContain('gradient')
  }

  // EZ（osu!）：CS/AR/OD/HP 全部 ×0.5。
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-ez').click()
  await closeSongSelectMods(page)
  expect(await statValues()).toEqual([['CS', 'down', '2'], ['AR', 'down', '4.5'], ['OD', 'down', '2.5'], ['HP', 'down', '2.5']])
  // alpha 取自 `rgba(r, g, b, a)`；过渡结束后 Chromium 序列化成 `rgb(r, g, b)`，记作 alpha 1。
  const colorAlpha = (color: string): number => {
    const body = /^rgba?\((.*)\)$/.exec(color)?.[1]
    if (body === undefined) return Number.NaN
    const parts = body.split(',').map((part) => part.trim())
    return parts.length === 4 ? Number(parts[3]) : 1
  }
  for (const label of ['CS', 'AR', 'OD', 'HP']) {
    // 02e（DEBTS D93）：`data-adjust` 在面板还开着时就已经是 `down`，但调整条颜色的 `background-color 300ms`
    // 过渡（`SongSelect.svelte:2864`）要等面板关了才开始：关闭那一刻 `::after` 仍是透明的，58 ms 时 alpha 0.7，
    // 245 ms 不透明（`probe-anim.txt` 的 43D-EZ）。这是现状，不判定为缺陷。终态是 `var(--success)`（`:2899`，不透明），
    // 所以先等 alpha 到 1（终态），判据不变：下面仍然断言 `not.toBe('rgba(0, 0, 0, 0)')`。
    await expect
      .poll(async () => colorAlpha((await adjustedBarAfter(label)).backgroundColor), {
        message: `${label} 变易时调整条 ::after 颜色应该过渡到不透明终态（02e，DEBTS D93）`,
      })
      .toBe(1)
    const bar = await adjustedBarAfter(label)
    expect(bar.backgroundColor, `${label} 变易时调整条 ::after 该是纯色（不是透明）`).not.toBe('rgba(0, 0, 0, 0)')
  }
  expect(errors).toEqual([])
})

test('Back and Esc close the Options panel before leaving the song select screen', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)

  // 页脚 Options 打开时，`footer-back` 与 Esc 的优先级都是「先关面板」，不是「回主菜单」
  // （官方 `SongSelect.cs` 的 Back 处理：屏幕先给打开着的浮层一次机会，浮层拿走这次 Back）。
  await openSongSelectOptions(page)
  await page.getByTestId('footer-back').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveCount(0)

  await openSongSelectOptions(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  await expect(page.getByTestId('song-select')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('the four Options actions reach gameplay, played flag, hide and delete', async ({ page }) => {
  // 五段操作串在一条用例里：本机 `--gpu` 正常 22–24 s，重复跑里出现过 36 s，默认 30 s 的余量不够（远端 20.8 s）；超时是用例体量问题，不是产品卡住。
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 只有一个难度的集合：`options-hide` 不列出（官方 `BeatmapManager.cs:250-256` 的 CanHide 拒绝隐藏最后一个可见难度，
  // `SoloSongSelect.cs:93-94` 此时不列这个动作）。43u 改（D174）：原值 = 列出但 disabled；新值 = 不在 DOM 里。
  // 这条要在"有选中项"的前提下断言，所以先导入再断言——35c 的单结果自动选（`pickSingleSetResult`）会把唯一那行选中。
  await page.getByTestId('osz-file-input').setInputFiles({ name: '43d-single.osz', mimeType: 'application/octet-stream', buffer: fixture(0, '43d local source', '43d Single') })
  await expect(rowFor(page, '43d Single')).toBeVisible({ timeout: 20_000 })
  await clickUnlessSelected(rowFor(page, '43d Single')) // 43m-a：单结果自动选中，再点它 = 开局
  await openSongSelectOptions(page)
  await expect(page.getByTestId('options-hide')).toHaveCount(0)

  // 「标记为已游玩 / 未游玩」在页脚 Options 里；状态落进本地库标记，
  // 关掉 Options 再打开，按钮文字保持切换后的值。
  await expect(page.getByTestId('options-played')).toHaveText('标记为已游玩')
  await page.getByTestId('options-played').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  await openSongSelectOptions(page)
  await expect(page.getByTestId('options-played')).toHaveText('标记为未游玩')
  await page.getByTestId('options-played').click()
  await openSongSelectOptions(page)
  await expect(page.getByTestId('options-played')).toHaveText('标记为已游玩')

  // 删除整份谱面集：先取消（什么都不该发生），再走「按住确认」真删。这是库里唯一的集合，
  // 删完 `sets.length === 0`，官方空库占位 `empty-library` 必须出现。
  await page.getByTestId('options-delete-set').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect(page.getByTestId('confirm-dialog')).toContainText('删除整份谱面集')
  await page.getByTestId('confirm-dialog-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(rowFor(page, '43d Single')).toHaveCount(1)

  await openSongSelectOptions(page)
  await page.getByTestId('options-delete-set').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await holdConfirm(page)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(0)
  await expect(page.getByTestId('empty-library')).toBeVisible({ timeout: 20_000 })

  // 两个难度的集合：隐藏其中之一（35 号票的软隐藏）只让那一行从列表消失，另一个仍在；
  // 隐藏后选中项按官方 `SongSelect.cs:618-633` 在同一集合里改选到剩下的那一档，于是
  // `options-hide` 这时不再列出（43u 前是 disabled）——它就是「不许隐藏最后一个可见难度」那条规则本身。
  await importTwoDifficultySet(page, '43d-double.osz')
  await expect(rowFor(page, '43d Alpha')).toHaveCount(1)
  await expect(rowFor(page, '43d Beta')).toHaveCount(1)
  // 点文字区、不点整行的几何中心：面板整块右移（`Panel.cs:320-336`），1024 宽下行盒的中心落在面板右侧（见 `rowBody`），
  // 位置随列表滚动与动画变。失败现场的 DOM：Beta 被翻成「已游玩」、全局选中没离开 Alpha，下面的「隐藏」隐藏的是 Alpha，Beta 行一直在。
  await rowBody(rowFor(page, '43d Beta')).click()
  // 43m-c（R3）：点击只改轮播选中，Options 的「隐藏」作用于**全局**选中（官方 `SongSelect.cs:1070`）；不等落定，隐藏的是上一个选中项。
  await globalSettled(page)
  await openSongSelectOptions(page)
  await expect(page.getByTestId('options-hide')).toBeEnabled()
  await page.getByTestId('options-hide').click()
  await expect(rowFor(page, '43d Beta')).toHaveCount(0)
  await expect(rowFor(page, '43d Alpha')).toHaveCount(1)
  await openSongSelectOptions(page)
  await expect(page.getByTestId('options-played')).toBeVisible()
  await expect(page.getByTestId('options-hide')).toHaveCount(0)
  await page.getByTestId('footer-options-close').click()

  // `options-start` 放到最后：它会把本页换成游玩屏幕（`song-select` 数量为 0），之后不能再
  // 依赖选歌页的任何元素。重新导入一份集合再走这条路。
  await page.getByTestId('osz-file-input').setInputFiles({ name: '43d-start.osz', mimeType: 'application/octet-stream', buffer: fixture(0, '43d local source', '43d Start') })
  // 43o：库里现在有两个同名集合；选中仍在 Alpha 所在的集合（展开），新导入的集合收起着——点那个唯一收起的集合面板（选它的推荐难度并展开）。
  const collapsedSet = page.locator('[data-testid="beatmap-set"][aria-expanded="false"]')
  await expect(collapsedSet).toHaveCount(1, { timeout: 20_000 })
  await collapsedSet.click()
  await expect(rowFor(page, '43d Start')).toBeVisible({ timeout: 20_000 })
  await clickUnlessSelected(rowFor(page, '43d Start')) // 43m-a：点已选中的难度行 = 开局；上一步点集合面板后它可能已被选中
  await openSongSelectOptions(page)
  await page.getByTestId('options-start').click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('song-select'), '129：选歌页挂起（同一个实例留在栈里，不画、不接输入）').toHaveAttribute('data-suspended', 'true')
  expect(errors).toEqual([])
})

test('the start logo is disabled exactly while a footer panel is open', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importFixture(page)

  // 43d：`canStartSelected` 是"开始条件"的**唯一**出处（R6a 第 9 条），logo 的 `disabled` 与
  // `startSelected()` 的守卫取同一个值；页脚面板打开时不能开始（面板遮罩下的点击不该开始）。
  await expect(page.getByTestId('menu-logo')).toBeEnabled()
  await openSongSelectMods(page)
  await expect(page.getByTestId('menu-logo')).toBeDisabled()
  await closeSongSelectMods(page)
  await expect(page.getByTestId('menu-logo')).toBeEnabled()
  await openSongSelectOptions(page)
  await expect(page.getByTestId('menu-logo')).toBeDisabled()
  await page.getByTestId('footer-options-close').click()
  await expect(page.getByTestId('menu-logo')).toBeEnabled()
  expect(errors).toEqual([])
})

test('rapid difficulty switching lands the details debounce on the last clicked difficulty', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 官方 `SongSelect.cs:69` 的 `SELECTION_DEBOUNCE = 150`：选中变了不立刻读详情，去抖之后才读。
  // 详情读取带取消标记（`SongSelect.svelte:510-540` 的 `cancelled`），迟到的旧难度结果不能
  // 覆盖最后一次选择——这条用例连续点三个难度、中间**不等待**，最终详情必须对应第三个。
  const osz = buildMenuTestOsz(
    {
      'a.osu': buildMenuTestOsu({ setId: 843310, title, version: '43d One', previewTimeMs: 0, lastObjectTimeMs: 1800 }).replace('Tags:', 'Source:43d local source\nTags:one two').replace('100,100,1800,5,0,0:0:0:0:', '100,100,1000,1,0,0:0:0:0:'),
      'b.osu': buildMenuTestOsu({ setId: 843310, title, version: '43d Two', previewTimeMs: 0, lastObjectTimeMs: 1800 }).replace('Tags:', 'Source:43d local source\nTags:one two').replace('100,100,1800,5,0,0:0:0:0:', '100,100,1000,1,0,0:0:0:0:\n200,200,1200,1,0,0:0:0:0:'),
      'c.osu': buildMenuTestOsu({ setId: 843310, title, version: '43d Three', previewTimeMs: 0, lastObjectTimeMs: 1800 }).replace('Tags:', 'Source:43d local source\nTags:one two').replace('100,100,1800,5,0,0:0:0:0:', '100,100,1000,1,0,0:0:0:0:\n200,200,1200,1,0,0:0:0:0:\n300,300,1400,1,0,0:0:0:0:'),
    },
    toneWav(4),
  )
  await page.getByTestId('osz-file-input').setInputFiles({ name: '43d-three.osz', mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('beatmap-row')).toHaveCount(3, { timeout: 20_000 })
  await expect(page.getByTestId('object-stats')).toContainText('圆圈')

  // 43m-a：第一个难度（推荐难度）导入时就已选中，再点它 = 开局；已选中的不点，其余照旧连点、中间不等待（clickUnlessSelected 不等点击之后的状态）。
  // 43m-c（R2）：helper 缺省返回前等全局落定；这条用例要的恰恰是连点之间不等（防抖要合并三次点击），所以传 `settle: false`——原值：无参；新值：`{ settle: false }`。
  for (const version of ['43d One', '43d Two', '43d Three']) await clickUnlessSelected(rowFor(page, version), { settle: false })

  await globalSettled(page)
  await expect(page.getByTestId('selected-version')).toHaveText('43d Three')
  // 三个难度的**物件数**分别是 1 / 2 / 3（不是靠版本名——版本名只证明"选中的行是第三个"，
  // 物件数才证明详情读取本身也停在第三个难度上）。夹具是 osu!standard 模式，统计标签是
  // 「圆圈 / 滑条 / 转盘」（`songSelectDetails.ts` 的 `buildSongSelectDetails`），所以取
  // `object-stats` 里每个 `<strong>` 的数值，第一个必须是 3。
  await expect(page.getByTestId('object-stats').locator('strong').first()).toHaveText('3')
  await expect(page.getByTestId('object-stats').locator('strong')).toHaveText(['3', '0', '0'])
  expect(errors).toEqual([])
})

// ---------------------------------------------------------------------------
// 43d R7：读数条的**像素**验收
//
// 上面那条 `difficulty readout bars follow the official adjusted direction…` 只读
// `getComputedStyle(element, '::after')`——它看得见「调整条该是渐变 / 该是纯绿」这类**声明**，
// 但看不见**层叠**：只要有一条不透明的整宽灰轨道盖上去，或者绿色调整条被一起调成半透明，
// 样式照样一条不错、画面上却什么也没有。这个用例改成在**真实渲染出来的像素**上断言。
// 守的官方行为仍是 `BeatmapTitleWedge.StatisticDifficulty.cs:71-100,135-193`（一条轨道在最底层，
// 其上是底条与调整条两个填充；变难时调整条压到底条下面并从黑渐变到红；变易时**只有底条**
// `FadeTo(0.5f)`、调整条浮到上面且是纯 Lime1）。
// ---------------------------------------------------------------------------

/** 一次采样得到的一列像素：自顶向下每一行的 `[r, g, b]`。 */
type Rgb = [number, number, number]

/** `getComputedStyle` 给出的 `rgb(...)` / `rgba(...)` → `[r, g, b]`。 */
function parseRgb(value: string): Rgb {
  const parts = value.slice(value.indexOf('(') + 1, value.indexOf(')')).split(',').map((part) => Number.parseFloat(part))
  return [parts[0]!, parts[1]!, parts[2]!]
}

/**
 * 采样一格读数条的**底条**上、横向比例 `f`（0–1，相对**整条**宽度）处的那一列像素。
 *
 * 只截底条自己的 `boundingBox()`（收成整数像素外框，`screenshot` 的 `clip` 只吃整数），
 * 再把列索引换算回截图内坐标；返回该列**每一行**的颜色——条高只有 2u（1920×1080 下约 2.7px），
 * 单看一行会被上下边缘的抗锯齿与取整外框带偏，所以判定交给调用方「这些行里有任意一行命中期望着色」。
 * 底条元素铺满整条宽度（`left: 0; right: 0`），所以 `f` 就是相对整条的比例，和 `--ss-stat-ratio` 同义。
 */
async function sampleBarColumn(page: Page, label: string, f: number): Promise<Rgb[]> {
  const bar = page.getByTestId('difficulty-stats').locator(`.ss-stat[data-stat="${label}"] .ss-stat-bar:not(.ss-stat-bar-adjusted)`)
  const box = await bar.boundingBox()
  if (!box) throw new Error(`${label}: 读不到底条的 boundingBox`)
  const clip = {
    x: Math.floor(box.x),
    y: Math.floor(box.y),
    width: Math.ceil(box.x + box.width) - Math.floor(box.x),
    height: Math.ceil(box.y + box.height) - Math.floor(box.y),
  }
  const image = await decodePng(await page.screenshot({ clip }))
  const col = Math.min(clip.width - 1, Math.round(box.x + f * box.width - clip.x))
  const column: Rgb[] = []
  for (let y = 0; y < image.height; y++) {
    const index = (y * image.width + col) * image.channels
    column.push([image.pixels[index]!, image.pixels[index + 1]!, image.pixels[index + 2]!])
  }
  return column
}

/** 这一列里出现过期望色（逐通道差都 ≤ `tol`）即为真。
 *
 *  调用方的容差分两档：**纯色**填充在截图里是精确的（满不透明的实色，或两色各半的
 *  `opacity` 混合，逐通道误差只有取整的 ±1–2）⇒ 8；**渐变**还要多让一点光栅化抖动与列取整
 *  带来的 `t` 误差 ⇒ 12。别放宽回去：松到几十的容差就分不出「画对了」与「半透明层少画了一层」。 */
function painted(column: Rgb[], target: Rgb, tol: number): boolean {
  return column.some((row) => row.every((channel, index) => Math.abs(channel - target[index]!) <= tol))
}

test('difficulty readout bars are actually painted: base fill, HR red overhang, EZ green on top', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 文件级视口是 1024×768，2u 的条高在那里只有约 1.9px、采不稳；放大到 1920×1080（条高约 2.7px）
  // 再进选歌页，让外框取整不会把整条吃掉。
  await page.setViewportSize({ width: 1920, height: 1080 })
  await gotoSongSelect(page)
  await importFixture(page)

  // 期望色**一律从页面里现读**、不写死：在 `[data-testid="difficulty-stats"]` 里临时插一个 `span`，
  // 依次把它的 `color` 设成目标自定义属性，读 `getComputedStyle` 解出来的 rgb，读完移除。
  // （这样换主题 / 调色板时用例跟着走，不会因为某处改了一个 hex 就假红。）
  const theme = await page.getByTestId('difficulty-stats').evaluate((host) => {
    const probe = document.createElement('span')
    host.appendChild(probe)
    const read = (name: string) => {
      probe.style.color = `var(${name})`
      return getComputedStyle(probe).color
    }
    const out = { accent: read('--accent'), success: read('--success'), danger: read('--danger'), track: read('--border-default') }
    probe.remove()
    return out
  })
  const accent = parseRgb(theme.accent)
  const success = parseRgb(theme.success)
  const danger = parseRgb(theme.danger)
  const track = parseRgb(theme.track)
  /** 色块以比例 `t` 不透明地压在灰**轨道**上时，逐通道的期望色。
   *
   *  `onTrack(colour)` 就是 `t = 0.5` 的特例（半透明底条与它下面的轨道各占一半）。渐变那处也用它：
   *  HR 的调整条 `::after` 画的是 `linear-gradient(90deg, transparent, var(--danger))`，而它自己
   *  就只有「整条 × 调整比例」那么宽，所以采样点落在渐变里的位置是 `t = f / adjusted`；透明到
   *  danger 的插值在预乘空间进行、再合成到轨道上，结果逐通道正是 `round(t * colour + (1 - t) * track)`。 */
  const overTrack = (colour: Rgb, t: number): Rgb =>
    [0, 1, 2].map((index) => Math.round(t * colour[index]! + (1 - t) * track[index]!)) as Rgb
  /** 半透明底条压在灰轨道上时逐通道的混色（两者正好各占一半）。 */
  const onTrack = (colour: Rgb): Rgb => overTrack(colour, 0.5)

  /** 原值比例（底条）与调整值比例（调整条）都从 DOM 的 inline style 读——见模板里的 `--ss-stat-ratio`。 */
  const ratios = async (label: string) => ({
    base: Number.parseFloat(await page.getByTestId('difficulty-stats').locator(`.ss-stat[data-stat="${label}"] .ss-stat-bar:not(.ss-stat-bar-adjusted)`).evaluate((element) => element.style.getPropertyValue('--ss-stat-ratio'))),
    adjusted: Number.parseFloat(await page.getByTestId('difficulty-stats').locator(`.ss-stat[data-stat="${label}"] .ss-stat-bar-adjusted`).evaluate((element) => element.style.getPropertyValue('--ss-stat-ratio'))),
  })

  // 宽度与背景都是 300ms OutQuint 过渡，DOM 里的比例是立刻变的、画出来的不是；所以每条断言都
  // 用 `expect.poll` 反复重采（每次重采都重新截当前帧），直到命中或 5s 超时。
  const expectPainted = (label: string, f: number, target: Rgb, tol: number, what: string) =>
    expect.poll(async () => painted(await sampleBarColumn(page, label, f), target, tol), { timeout: 5000, message: what }).toBe(true)

  // 无 mod：底条的强调色填充必须真的画出来。旧实现里调整条排在 DOM 后面、层叠在上，它那条
  // **不透明的整宽灰轨道**把底条的紫色填充整条盖住 ⇒ 这里会红（R7c 在 RTX 5090 上实测：
  // 把轨道放回条元素上，正是这一句先红在「CS 无 mod：f=0.2」）。
  // 这里是满不透明的纯色填充，截图里逐通道只有取整的 ±1–2 ⇒ tol 8。
  for (const label of ['CS', 'OD']) {
    const { base } = await ratios(label)
    await expectPainted(label, base / 2, accent, 8, `${label} 无 mod：f=${base / 2} 处该看见底条的强调色填充（被调整条的灰轨道盖住了？）`)
  }

  // ---- HR：底条照旧，红色那一截必须从底条右端**探出来** ----
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-hr').click()
  await closeSongSelectMods(page)
  for (const label of ['CS', 'OD']) {
    const { base, adjusted } = await ratios(label)
    // 底条这一半仍是满不透明的纯色填充 ⇒ tol 8。
    await expectPainted(label, base / 2, accent, 8, `HR 下 ${label} 格：f=${base / 2} 处该仍是底条的强调色填充（被调整条的灰轨道盖住了？）`)
    // 变难时调整条 `z-index: -1`，落在轨道（`::before` 的 `-2`）之上、底条（auto）之下。旧实现里
    // 底条自己带着一条不透明的整宽灰轨道，把探出来的红色渐变整个盖掉 ⇒ 这里会红。
    // 采样点取渐变 80% 处（`f / 调整比例 ≈ 0.95`，已是九成以上的红），不再是「danger ± 几十」：
    // 期望色按 `overTrack(danger, f / adjusted)` 现算，所以容差只要让开渐变的光栅化抖动（±1–2）
    // 与列取整带来的 t 误差（约 0.01，换算成颜色约 2）⇒ 12。
    const f = base + 0.8 * (adjusted - base)
    await expectPainted(label, f, overTrack(danger, f / adjusted), 12, `HR 下 ${label} 格：f=${f} 处该看见红色渐变末段（被底条自己的灰轨道盖住了？）`)
  }

  // ---- EZ：只有底条半透明，绿色调整条满不透明地压在最上层 ----
  await openSongSelectMods(page)
  await page.getByTestId('mod-chip-ez').click()
  await closeSongSelectMods(page)
  for (const label of ['CS', 'OD']) {
    const { base, adjusted } = await ratios(label)
    // 旧实现里 `.ss-stat[data-adjust='down'] .ss-stat-bar { opacity: 0.5 }` 连调整条一起命中
    // （它也带 `ss-stat-bar` 类），绿色被调淡 ⇒ 这里会红。绿色调整条本身是满不透明的纯色，
    // 与它「被调淡」后的样子按合成公式估算只差约 26 / 35 / 10（逐通道，估算值，不是量出来的）——云端拔线实测：**容差 40 时这条拔不红**，
    // 收到 8 才分得开。
    await expectPainted(label, adjusted / 2, success, 8, `EZ 下 ${label} 格：f=${adjusted / 2} 处该是满不透明的绿色调整条（被一起调成半透明了？）`)
    // 这一点在绿条右端之外、底条之内：能看见的只该是「0.5 不透明的底条 × 它下面的灰轨道」的混色。
    // 若轨道不在底条**下面**（旧实现里轨道是底条自己的背景、盖住填充），这里也不是这个颜色 ⇒ 会红。
    // 这层混色与「半透明底条 × 楔形底色」按估算只差十几；云端拔线实测：容差 40 时去掉轨道这条拔不红，
    // 所以容差同样收到 8。
    const f = (adjusted + base) / 2
    await expectPainted(label, f, onTrack(accent), 8, `EZ 下 ${label} 格：f=${f} 处该是「半透明底条 × 灰轨道」的混色（轨道跑到填充上面去了？）`)
  }

  expect(errors).toEqual([])
})
