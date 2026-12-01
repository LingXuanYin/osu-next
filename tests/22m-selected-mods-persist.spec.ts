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
//   端到端（第二阶段）的拔线记录见 `.tmp/22m/evidence/seg2/`。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { playCirclesPreciselyUntilTimedIn, type PreciseActionTarget } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { osuToCanvas, stageBox } from './helpers/visibility22h4'
import { osuRankMap } from './helpers/visibility22h4-fixtures'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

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
