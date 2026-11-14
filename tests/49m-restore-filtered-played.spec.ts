// 49m：从游玩退回选歌页、搜索筛选恢复之后，刚打的难度被筛掉（`played=false`：打过就不再匹配）时，恢复照样落定。
//
// 官方（`pinned-b11b274d`）：
//   - `SongSelect.cs:671-689` `OnResuming` → `:588-640` `ensureGlobalBeatmapValid`：有效性判据（`:642-657`）只看隐藏 / 删除，**不看筛选**，被筛掉的选中仍是有效选中，不随机换；
//   - `Carousel.cs:414-418` 筛选完成之后选中项可见就重新定位（展开所在集合并高亮）；
//   - 单结果补位见 `BeatmapCarousel.attemptSelectSingleFilteredResult`（`:519-565`）。
//
// 走真实用户流程：搜索框输入 `played=false`（点「开始」时游玩记录写入 → 打完这个难度就被筛掉）、点难度面板上的「开始」、Esc → 退出，回到选歌页后读 DOM
// 与 `<main>` 上的全局选中探针（`data-global-diff-key`）。不加通往游玩屏的测试专用捷径。
//
// 先红（改动前，本机 `--gpu`）：恢复 effect 只在已筛选的行里找目标，找不到就一直等、不标记完成 ⇒ 回来之后全局选中是空的（没有楔形、没有详情），
// 单结果补位与完成通知选中都不跑；清掉筛选后它才迟到地选回刚打的难度。

import { expect, test, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { difficultyRow, selectDifficulty } from './helpers/songSelect43o'
import { frames, globalProbe, globalSettled } from './helpers/songSelect43m'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { leaveGameplay } from './helpers/jukeboxFlow'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { buildImportOsz, cardBodyPoint } from './helpers/toast38b'

test.setTimeout(150_000)

interface Fixture {
  readonly setId: number
  readonly title: string
  /** 难度名各不相同：`selectDifficulty` / `difficultyRow` 按难度名找面板。 */
  readonly version: string
}

const ALPHA: Fixture = { setId: 849101, title: '49m Alpha', version: 'DiffA' }
const BRAVO: Fixture = { setId: 849102, title: '49m Bravo', version: 'DiffB' }
const CHARLIE: Fixture = { setId: 849103, title: '49m Charlie', version: 'DiffC' }
const ALL = [ALPHA, BRAVO, CHARLIE] as const

function oszOf(f: Fixture) {
  const osu = buildMenuTestOsu({ setId: f.setId, title: f.title, version: f.version, previewTimeMs: 0, lastObjectTimeMs: 30_000 })
  return { name: `49m-${f.setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'f.osu': osu }, toneWav(40)) }
}

const search = (page: Page): Locator => page.getByTestId('search-input')

/** 进选歌页并导入三份谱面（每份单难度），然后输入 `played=false`：此刻三份都没打过，全部匹配。 */
async function openFiltered(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(ALL.map(oszOf))
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 15_000 })
  await expect(search(page)).toBeEnabled()
  await search(page).fill('played=false')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
}

async function selectPlayAndQuit(page: Page, fixture: Fixture): Promise<string> {
  await selectDifficulty(page, { set: fixture.title, version: fixture.version })
  await globalSettled(page)
  const key = (await globalProbe(page)).diffKey
  expect(key, '前提：开局前全局选中是这个难度').not.toBe('')
  await difficultyRow(page, fixture.version).getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('gameplay')).toBeAttached({ timeout: 15_000 })
  await waitForGameplayPlaying(page)
  await leaveGameplay(page)
  return key
}

/** 回来之后：恢复的筛选还在，刚打的难度已被它筛掉（打过了），所以列表里没有它。 */
async function expectFilteredOut(page: Page, fixture: Fixture, visibleSets: number): Promise<void> {
  await expect(search(page)).toHaveValue('played=false')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(visibleSets)
  await expect(page.getByTestId('beatmap-set').filter({ hasText: fixture.title }), '前提：它被筛掉了，轮播里没有它的面板').toHaveCount(0)
}

const activePanels = (page: Page): Locator => page.locator('[data-testid="beatmap-sets"] [data-panel-kind].active')

test.describe('49m 恢复筛选后刚打的难度被筛掉：恢复照样落定', () => {
  test('回来：全局选中与详情是刚打的难度，轮播没有高亮；筛选一放开它被高亮、集合展开（Carousel.cs:414-418）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openFiltered(page)
    const bravoKey = await selectPlayAndQuit(page, BRAVO)
    await expectFilteredOut(page, BRAVO, 2)

    // 全局选中、楔形、详情都是刚打的那个（官方 `ensureGlobalBeatmapValid`：被筛掉的选中仍有效，不随机换）。
    await expect.poll(async () => (await globalProbe(page)).diffKey, { message: '全局选中是刚打的难度' }).toBe(bravoKey)
    await expect(page.getByTestId('selected-title')).toHaveText(BRAVO.title)
    await expect(page.getByTestId('selected-version')).toHaveText(BRAVO.version)
    await frames(page, 4)
    await expect(activePanels(page), '可见行里没有选中高亮（它被筛掉了）').toHaveCount(0)
    expect((await globalProbe(page)).diffKey, '等几帧之后选中没被别的路径改走').toBe(bravoKey)

    // 不手动选、直接清空筛选：刚打的难度出现在轮播上，高亮、所在集合展开。
    await search(page).fill('')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
    await expect(difficultyRow(page, BRAVO.version).first()).toHaveClass(/\bactive\b/)
    await expect(page.getByTestId('beatmap-set').filter({ hasText: BRAVO.title })).toHaveAttribute('aria-expanded', 'true')
    expect((await globalProbe(page)).diffKey).toBe(bravoKey)
    expect(errors).toEqual([])
    // 拔线：恢复 effect 改回「只在 `sortedRows` 里找、找不到就 return」⇒ 回来之后 `data-global-diff-key` 是空的、楔形没有标题，第一组断言红。
  })

  test('回来之后手动点选另一行，再清空筛选：选中仍是手动选的那一行，不被改回', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openFiltered(page)
    const bravoKey = await selectPlayAndQuit(page, BRAVO)
    await expectFilteredOut(page, BRAVO, 2)
    await expect.poll(async () => (await globalProbe(page)).diffKey).toBe(bravoKey)

    await selectDifficulty(page, { set: CHARLIE.title, version: CHARLIE.version })
    await globalSettled(page)
    const charlieKey = (await globalProbe(page)).diffKey
    expect(charlieKey).not.toBe(bravoKey)
    await expect(page.getByTestId('selected-title')).toHaveText(CHARLIE.title)

    await search(page).fill('')
    await expect(page.getByTestId('beatmap-set')).toHaveCount(3)
    await frames(page, 6)
    await globalSettled(page)
    expect((await globalProbe(page)).diffKey, '清空筛选之后选中仍是手动选的 Charlie').toBe(charlieKey)
    await expect(page.getByTestId('selected-title')).toHaveText(CHARLIE.title)
    await expect(difficultyRow(page, CHARLIE.version).first()).toHaveClass(/\bactive\b/)
    await expect(page.getByTestId('beatmap-set').filter({ hasText: BRAVO.title }), 'Bravo 回到列表里，但没被选中').not.toHaveAttribute('aria-expanded', 'true')
    expect(errors).toEqual([])
    // 拔线：恢复 effect 的「完成」标记不在库读完时落下（仍挂在目标可见上）⇒ 清空筛选的那一刻它迟到地执行，把选中改回 Bravo，这里红。
  })

  test('筛选结果只剩一个集合：补位选中该集合（先打 Alpha、再打 Bravo，回来只剩 Charlie）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openFiltered(page)
    await selectPlayAndQuit(page, ALPHA)
    await expectFilteredOut(page, ALPHA, 2)
    await selectPlayAndQuit(page, BRAVO)
    await expectFilteredOut(page, BRAVO, 1)

    await expect(page.getByTestId('selected-title'), '只剩一个集合 ⇒ 选中它（官方单结果规则）').toHaveText(CHARLIE.title, { timeout: 8_000 })
    await globalSettled(page)
    await expect(difficultyRow(page, CHARLIE.version).first()).toHaveClass(/\bactive\b/)
    expect(errors).toEqual([])
    // 拔线：恢复 effect 找不到目标就不标记完成 ⇒ 补位 effect 的前提（`restoredInitialSelection`）一直不成立，Charlie 没被选中，红。
  })

  test('回来之后点开导入完成通知：导入的集合被选中', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openFiltered(page)
    await selectPlayAndQuit(page, BRAVO)
    await expectFilteredOut(page, BRAVO, 2)

    await page.getByTestId('osz-file-input').setInputFiles([buildImportOsz(849_201, '49m Present P')])
    const done = page.locator('[data-testid="notification-item"][data-kind="progress"]').filter({ hasText: '导入完成' })
    await expect(done).toHaveCount(1, { timeout: 20_000 })
    const p = await cardBodyPoint(done)
    await page.mouse.click(p.x, p.y)
    await expect(page.getByTestId('selected-title'), '点开完成通知：选中导入的集合').toHaveText('49m Present P', { timeout: 8_000 })
    expect(errors).toEqual([])
    // 拔线：同上，`presentRequestedSet` 以 `restoredInitialSelection` 为前提，目标被筛掉时它永远不成立，选中停在「空」，红。
  })
})
