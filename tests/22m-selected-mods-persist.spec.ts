// 22m 号票（DEBTS D289）：选中的 mod 离开选歌页之后保留。端到端 spec（第一阶段只写；第二阶段 2026-10-28 跑过，见下面的拔线结果）。
//
// 断言全部走真实入口（不直接调 store）：导入谱面 → 选歌页勾 mod → 开局 / 结算 / 回放 → 回到选歌页，
// 再读 `mod-chip-*` 的 `.active` 与 `footer-mods-summary-mods`。这两处是用户看得见的状态。
//
// 官方依据（`git show pinned-b11b274d:<path>`，逐条核过）：
//   选中的 mod 是全局一份：`osu.Game/OsuGameBase.cs:201`；各屏经 `OsuScreenDependencies` 拿到同一个 bindable：
//     `osu.Game/Screens/OsuScreen.cs:137-141`、`osu.Game/Screens/OsuScreenDependencies.cs:44-50`。
//   看回放：`osu.Game/Screens/Play/ReplayPlayerLoader.cs:24-31` 把 `Mods.Value` 换成回放自带的，注释说靠 lease 复原；
//     复原靠 `LeasedBindable.UnbindAllInternal`（`osu-framework/osu.Framework/Bindables/LeasedBindable.cs:104-118`）：
//     `revertValueOnReturn` 时把值还原成借出前的值。
//   跨重启：`osu.Game/Configuration/OsuConfigManager.cs` 里没有选中 mod 的设置项，不保留。
//
// 拔线：
//   单测层（第一阶段已跑，数据见 `.tmp/22m/evidence/mut-m*-unit*.txt`，`mut-copy` 副本里改，工作树一个字节都不改）：
//     M1 去掉互斥剔除（`convertModsForRuleset`）→ 红 3 条（互斥、成对表、性质）；
//     M2 `setActiveMods` 写入时清掉 ruleset → 原先红 0 条（测试盲区），补一条「已有模式后写入」之后红 1 条；
//     M3 `syncActiveModsToRuleset` 只记模式不转换 → 红 1 条。
//   端到端（第二阶段，2026-10-28，GPU 独显，每根在 `mut-copy` 副本里改，工作树一个字节都不改；证据 `.tmp/22m/evidence/seg2/`）：
//     E1 `setActiveMods` 不写 store → 六条全红，都在 `pickMod` 的 `active` 断言（spec:59）。预测「六条都红」成立。
//     E2 `SongSelect.svelte` 的 `activeMods` 改回组件内 `$state([])` → 第 1、2、3 条红在回到选歌页后的 `active` 断言（spec:67）；
//        第 4、5 条也红（spec:203、224：换模式后摘要仍是 `AP EZ` / `EZ AC`），因为换模式的转换只写进 store，组件读不到。
//        预测只写了 1–3，实测多出 4、5；第 6 条绿。`diff` 见 `seg2/mut-E2.diff`。
//     E3 删掉 `start()` 里的 `syncActiveModsToRuleset(diff.mode)` → 六条全绿。`$effect`（`SongSelect.svelte:2079`）是另一条同步路径。
//        E3b 同时去掉 `$effect` 与 `start()` 的同步（`seg2/mut-E3b.diff`）→ 第 4、5 条红（spec:203、224），其余绿。
//     E4 回放路径把回放自带的 mods 写进 store 且不还原（`App.svelte` 的 `handleWatch` 里加 `setActiveMods`）→ 只红回放用例，在 spec:180（「HR 仍选中」的 `expectChip`）。
//
// 本 spec 的运行结果（第二阶段）：`node tools/local/e2e.mjs 22m 42311 --gpu --trace off --reporter=line,json tests/22m-selected-mods-persist.spec.ts`，
//   run3 6/6 绿（回放用例 24072 ms，整条超时 90 s；默认 30 s 装不下，见回放用例）。

import { test, expect, type Page } from '@playwright/test'
import { demoOszPayload, type DemoMode } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { clickUnlessSelected, expandSet } from './helpers/songSelect43o'
import { playCirclesPreciselyUntilTimedIn, type PreciseActionTarget } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { osuToCanvas, stageBox } from './helpers/visibility22h4'
import { osuRankMap } from './helpers/visibility22h4-fixtures'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

/** 导入一份演示谱面（osu / taiko / catch / mania 各一份），等待难度行出现。 */
async function importDemo(page: Page, mode: DemoMode): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

/** 选中一个 mod（打开面板 → 点 chip → 关面板），与用户路径一致。 */
async function pickMod(page: Page, acronym: string): Promise<void> {
  await openSongSelectMods(page)
  const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
  await chip.click()
  await expect(chip).toHaveClass(/active/)
  await closeSongSelectMods(page)
}

/** 读一个芯片的选中态。芯片只在面板打开时渲染（`SongSelect.svelte` 的 `footerPanel === 'mods'`），所以先开面板、读完关面板。 */
async function expectChip(page: Page, acronym: string, selected: boolean): Promise<void> {
  await openSongSelectMods(page)
  const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
  if (selected) await expect(chip).toHaveClass(/active/)
  else await expect(chip).not.toHaveClass(/active/)
  await closeSongSelectMods(page)
}

/** 页脚摘要条的 mod 文字（`activeMods.join(' ')`），是「选中了哪些 mod」的用户可见读数。 */
async function summaryMods(page: Page): Promise<string> {
  return (await page.getByTestId('footer-mods-summary-mods').textContent()) ?? ''
}

/** 开局：点「开始」→ 等游玩画面。 */
async function startPlay(page: Page): Promise<void> {
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
}

test('osu!：选 EZ → 开局 → 暂停层退出 → 回到选歌页，EZ 仍选中（票面验收第 1 条）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importDemo(page, 'osu')
  await pickMod(page, 'EZ')
  expect(await summaryMods(page)).toContain('EZ')

  await startPlay(page)
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.getByTestId('pause-quit').click()

  // 回到选歌页：组件重新挂载，只有 store 能让 EZ 留下来。
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
  await expectChip(page, 'EZ', true)
  expect(await summaryMods(page)).toContain('EZ')
  expect(errors).toEqual([])
})

test('osu!：选 EZ → 开局 → 精确打完一局 → 结算「返回选歌」，EZ 仍选中（票面验收第 1 条，结算支）', async ({ page }, testInfo) => {
  // 真打完一局：造谱与精确打击复用 22h4-silver-rank 的做法（`osuRankMap` + `playCirclesPreciselyUntilTimedIn`）。
  // 这里**不传** `beforeRestartClick`：22h4 传 `reapplyChips(...)` 是 22m 之前的 workaround（重开后把 mod 勾回去）。
  // 22m 之后它只是「确保选中」，传了也不出错；但本条要证明的是「不靠它，mod 也保留」，所以不传。
  const m = osuRankMap(22_001)
  await installTrackTimeCapture(page) // 必须在 gotoSongSelect 之前（addInitScript）：playCirclesPreciselyUntilTimedIn 读 window.__owCurrentTrackTimeMs
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'rank.osz', mimeType: 'application/octet-stream', buffer: m.osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await pickMod(page, 'EZ')

  await startPlay(page)
  const stage = await stageBox(page)
  const targets: PreciseActionTarget[] = m.targets.map((c) => {
    const p = osuToCanvas(stage, c.x, c.y)
    return { kind: 'click', timeMs: c.timeMs, clientX: stage.left + p.x, clientY: stage.top + p.y }
  })
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: 65 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })

  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
  await expectChip(page, 'EZ', true)
  expect(await summaryMods(page)).toContain('EZ')
})

test('看回放回来，选中的 mod 仍是 HR：EZ 成绩的回放不改选中的 mod（票面第 2 条：回放自带 mods，不经过 activeMods）', async ({ page }, testInfo) => {
  test.setTimeout(90_000) // 整条用例的超时：本条含一整局精确打击、改 mod、看回放，30 s 装不下（见下面的说明）；`results` 的等待仍是回放自己的 30 s
  // 夹具在本条里自己造，不依赖别的用例：EZ 打完一局（产生一条带回放的本地成绩）→ 结算「返回选歌」→ 改选 HR（与 EZ 互斥，EZ 被顶掉）
  // → 排行榜点这条 EZ 成绩看回放 → 结算「返回选歌」。入口与结果的写法照 `tests/local-scores.spec.ts`（`ranking-tab` → `score-row` → `results`）。
  // 精确打完 EZ 那一局要读判定时钟（`playCirclesPreciselyUntilTimedIn` 调 `window.__owCurrentTrackTimeMs`），所以装 trackTime 捕获（照 `local-scores.spec.ts:137`）。
  // 本条的用例超时是整条 30 s（`playwright.isolated.config.ts` 的 `timeout`），打完一局、改 mod、回放都要在它里面跑完；
  // 所以本条单独放宽整条的超时，`results` 的等待仍然是回放自己的 30 s。
  // 不传 `beforeRestartClick`：要证明的是「看回放本身不改选中的 mod」，与重开无关。
  const errors = collectPageErrors(page)
  const m = osuRankMap(22_003)
  await installTrackTimeCapture(page) // 必须在 gotoSongSelect 之前（addInitScript）
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'replay.osz', mimeType: 'application/octet-stream', buffer: m.osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await pickMod(page, 'EZ')

  // 1. EZ 打完一局，产生带回放的本地成绩。
  await startPlay(page)
  const stage = await stageBox(page)
  const targets: PreciseActionTarget[] = m.targets.map((c) => {
    const p = osuToCanvas(stage, c.x, c.y)
    return { kind: 'click', timeMs: c.timeMs, clientX: stage.left + p.x, clientY: stage.top + p.y }
  })
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: 65 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
  const originalScore = await page.getByTestId('results-score').textContent()
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
  await expectChip(page, 'EZ', true)

  // 2. 改选 HR：EZ↔HR 互斥（`src/mods/catalogue.ts` 的 EXCLUSION_GROUPS），EZ 被顶掉。
  await pickMod(page, 'HR')
  expect(await summaryMods(page)).toBe('HR')

  // 3. 排行榜看 EZ 那条的回放。筛选开关默认关，HR 选中时这条成绩仍在列表里。
  await clickUnlessSelected(page.getByTestId('beatmap-row').first())
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible()
  await page.getByTestId('ranking-tab').click()
  await expect(page.getByTestId('score-row')).toHaveCount(1)
  // 看回放是另一次跨局边界（新的 `Gameplay` 挂载，主音轨重新 decode），要先 reset 捕获（照 `local-scores.spec.ts:177`）；
  // 不 reset 的话 `trackTime.ts` 会显式抛错「当前追踪的主音轨已经 stop() 过」，加载失败、回选歌页。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('score-row').first().click()
  // 30 号票：点卡片先进成绩详情页，回放从详情页的「回放」进。
  await page.getByTestId('results-replay').click()
  // 详情页本身也是 `results`，先等游玩屏出现，之后的 `results` 才是回放放完的结算页。
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  // 回放要按谱面自然播完（夹具音频 8 s），超时给 30 s。
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('results-score')).toHaveText(originalScore!)

  // 4. 退出回到选歌页：HR 仍选中，EZ 没选中。
  await page.getByTestId('results-back').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
  await expectChip(page, 'HR', true)
  await expectChip(page, 'EZ', false)
  expect(await summaryMods(page)).toBe('HR')
  expect(errors).toEqual([])
})

test('换模式：osu 选 AP + EZ → 导入 taiko 集合 → 点 taiko 集合 → AP 被丢掉、EZ 保留（官方 OsuGameBase.cs:743-756）', async ({ page }) => {
  // 换模式的触发是「选中的难度换到了别的模式」。导入只在导入之前没有选中项时（首次导入）才自动选中推荐难度（`43o` 的 `:192` 先例）；
  // 已有选中项时，导入之后按原来的选中项认领，选中不变（`SongSelect.svelte` 的 `reacquireSelectionAfterImport`；
  // 官方只在玩家点了导入完成的通知时才跳到导入的谱面，`RealmArchiveModelImporter.cs:181-189`）。
  // 所以第二次导入之后，要点那一张集合面板：点集合 = 选它的推荐难度（`43o` 头注释 R15），这一步才是换模式。
  // 两个集合标题各自唯一（`su!webo Demo Track — osu!standard` / `— Taiko`），不靠 `selectDifficulty` 的全局行匹配（两集合难度都叫 Easy）。
  await gotoSongSelect(page)
  await importDemo(page, 'osu')
  await pickMod(page, 'AP')
  await pickMod(page, 'EZ')
  expect(await summaryMods(page)).toContain('AP')

  await importDemo(page, 'taiko')
  await expandSet(page, 'su!webo Demo Track — Taiko')
  await expect(page.getByTestId('selected-title')).toHaveText('su!webo Demo Track — Taiko')
  // AP 只在 osu 覆盖（`challengeCatalogue.ts` 的 RULESET_COVERAGE），taiko 面板里没有它，所以「丢掉」只看摘要条。
  // 换模式由 `$effect` 完成，晚于 `selected-title` 变化，所以这里用可重试的断言等它落定，不读一次就判。
  await expect(page.getByTestId('footer-mods-summary-mods')).not.toContainText('AP')
  await expect(page.getByTestId('footer-mods-summary-mods')).toContainText('EZ')
  await expectChip(page, 'EZ', true)
})

test('换模式：taiko 选 EZ + AC（taiko 下不互斥）→ 导入 osu 集合 → 两者按 osu 互斥被全部移除（官方 AC↔EZ，ModAccuracyChallenge.cs:33）', async ({ page }) => {
  // EZ↔AC 只在非 taiko 互斥（challengeCatalogue.ts:68；官方 TaikoModEasy 只继承 ModEasy，无 ExtraLives）。
  // 所以 taiko 下两者能同时选中；换到 osu 之后互斥生效，`convertModsForRuleset` 把两者都剔掉。
  // 这一条真正测到「换模式时的互斥剔除」，而不只是「换模式时丢掉面板外的 mod」。
  // 第二次导入（osu）之后，选中项仍是 taiko 那份（导入不换选中，见上一条的注释），所以要点 osu 集合的面板，才换到 osu 模式。
  await gotoSongSelect(page)
  await importDemo(page, 'taiko')
  await pickMod(page, 'EZ')
  await pickMod(page, 'AC')
  expect(await summaryMods(page)).toContain('EZ')
  expect(await summaryMods(page)).toContain('AC')

  await importDemo(page, 'osu')
  await expandSet(page, 'su!webo Demo Track — osu!standard')
  await expect(page.getByTestId('selected-title')).toHaveText('su!webo Demo Track — osu!standard')
  // 互斥剔除也由 `$effect` 完成（晚于 `selected-title`），用可重试的断言等它落定。
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('')
  await expectChip(page, 'EZ', false)
  await expectChip(page, 'AC', false)
  expect(await summaryMods(page)).toBe('')
})

test('右键 Mods 按钮清空选中的 mod（官方 SongSelect.cs:356-361），清空后 store 为空且跨挂载保持为空', async ({ page }) => {
  await gotoSongSelect(page)
  await importDemo(page, 'osu')
  await pickMod(page, 'EZ')
  await page.getByTestId('footer-mods').click({ button: 'right' })
  await expectChip(page, 'EZ', false)
  expect(await summaryMods(page)).toBe('')

  await startPlay(page)
  await page.keyboard.press('Escape')
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
  await expectChip(page, 'EZ', false)
})
