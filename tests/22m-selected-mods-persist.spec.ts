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
import { osuToCanvas, stageBox, importOnly } from './helpers/visibility22h4'
import { osuRankMap, buildOsz22h4 } from './helpers/visibility22h4-fixtures'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { collectPageErrors } from './helpers/pageErrors'
import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import zhModDescriptions from '../src/i18n/locales/zh/modDescriptions.ts'
import { modDescriptionMessage } from '../src/mods/modDescriptions.ts'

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

// -------------------- merged from tests/302-mania-key-mods.spec.ts --------------------
test.describe('302-mania-key-mods', () => {
  // 302：mania 的 Dual Stages（DS）与 1K–10K 照官方作为普通可选转换类 mod 进面板（302 号票；spec 故事 118）。
  //
  // 端到端，从真实入口进：选歌页导入 → 开 mod 面板点芯片 → 开局 / 暂停退出。读数：`__owGameplayRuleset()`（物件表与判定）、
  // 页脚 `footer-mods-summary-multiplier`（倍率）、`selected-star`（星级）、`mod-ranking-text` 与 `mod-ranking-status`（Ranked 盒，在面板里）、`footer-unranked-badge`（徽标）、`mod-chip-*` 的 `.active` 与 `data-type`（面板次序）。
  //
  // 夹具全部自造、纯 ASCII：一张原生 7K 谱（CircleSize 7，七列各一个单点），期望值在用例里手算。

  /** 7K 的七个单点：第 i 列在 `TIMES_7K[i]` 毫秒。 */
  const TIMES_7K = [3000, 3500, 4000, 4500, 5000, 5500, 6000] as const

  /** 原生 7K 谱：七列各一个单点，列 i 的 x 取列中心（官方列号 = floor(x × 列数 / 512)）。 */
  function sevenKeyMap(setId: number): { osz: Buffer; name: string } {
    const name = 'fixture-302-mania-7k'
    const x = (column: number): number => Math.floor(((column + 0.5) * 512) / 7)
    const objects = TIMES_7K.map((t, column) => `${x(column)},192,${t},1,0,0:0:0:0:`)
    const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3
StackLeniency: 0

[Metadata]
Title:302 native 7K
TitleUnicode:302 native 7K
Artist:302
ArtistUnicode:302
Creator:302
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:7
OverallDifficulty:0
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${objects.join('\n')}
`
    return { osz: buildOsz22h4(name, text, 8000), name }
  }

  /** 选中一个 mod（打开面板 → 点芯片 → 关面板），与用户路径一致。 */
  async function pickMod(page: Page, acronym: string): Promise<void> {
    await openSongSelectMods(page)
    const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
    await chip.click()
    await expect(chip).toHaveClass(/active/)
    await closeSongSelectMods(page)
  }

  /** 读一个芯片的选中态（芯片只在面板打开时渲染）。 */
  async function expectChip(page: Page, acronym: string, selected: boolean): Promise<void> {
    await openSongSelectMods(page)
    const chip = page.getByTestId(`mod-chip-${acronym.toLowerCase()}`)
    if (selected) await expect(chip).toHaveClass(/active/)
    else await expect(chip).not.toHaveClass(/active/)
    await closeSongSelectMods(page)
  }

  /** 页脚摘要条的 mod 文字（`activeMods.join(' ')`）。 */
  async function summaryMods(page: Page): Promise<string> {
    return (await page.getByTestId('footer-mods-summary-mods').textContent()) ?? ''
  }

  /** 开局：点「开始」→ 等游玩画面（与 22m 同）。 */
  async function startPlay(page: Page): Promise<void> {
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await expect(page.getByTestId('hud-health')).toBeVisible()
  }

  test.describe('302 mania 的 Dual Stages 与 1K–10K（端到端）', () => {
    test.setTimeout(120_000)

    test('E5 持久化：选 10K 与 DS → 开局 → 暂停退出 → 回到选歌页，两者仍选中', async ({ page }) => {
      const errors = collectPageErrors(page)
      await gotoSongSelect(page)
      const m = sevenKeyMap(-30205)
      await importOnly(page, m.osz, m.name)
      await pickMod(page, '10K')
      await pickMod(page, 'DS')
      expect(await summaryMods(page)).toContain('10K')

      await startPlay(page)
      await page.waitForTimeout(500)
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible()
      await page.getByTestId('pause-quit').click()

      await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 20000 })
      await expectChip(page, '10K', true)
      await expectChip(page, 'DS', true)
      expect(await summaryMods(page)).toContain('10K')
      expect(await summaryMods(page)).toContain('DS')
      expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    })
  })
})

// -------------------- merged from tests/322-mod-card-desc.spec.ts --------------------
test.describe('322-mod-card-desc', () => {
  // 322：mod 卡的说明行（官方 `ModPanel.cs:33`、`ModSelectPanel.cs:137-143`）与互斥变灰（`IncompatibilityDisplayingModPanel.cs:45-47`）。
  // 说明文字与悬停提示共用 `modDescriptionMessage`；卡高仍是 42 单位（加了一行字不撑高）；选了 HR 后 EZ 的卡变灰，取消后恢复。

  const OSU = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0

[Metadata]
Title:322 card
TitleUnicode:322 card
Artist:t322
ArtistUnicode:t322
Creator:t322
Version:Normal
Tags:
BeatmapID:0
BeatmapSetID:824322

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
200,150,800,5,0,0:0:0:0:
`

  test('mod 卡带说明行、卡高不变；选 HR 后 EZ 的卡变灰、取消后恢复', async ({ page }) => {
    await gotoSongSelect(page)
    const wav = synthSoundDataUri({ durationMs: 3000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
    const bytes = Uint8Array.from(Buffer.from(wav.slice('data:audio/wav;base64,'.length), 'base64'))
    const buffer = Buffer.from(zipSync({ 'a.osu': new TextEncoder().encode(OSU), 'audio.wav': bytes }))
    await page.getByTestId('osz-file-input').setInputFiles({ name: 't322.osz', mimeType: 'application/octet-stream', buffer })
    await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
    await openSongSelectMods(page)

    // 说明行的文字就是 `modDescriptionMessage` 给 HR 的那一条（Playwright 的 locale 是 zh-CN，取它的 zh 译文）。
    const hrMessage = modDescriptionMessage('osu', 'HR')!
    const expectedDesc = (zhModDescriptions as Record<string, string>)[hrMessage.key]
    expect(expectedDesc).toBeTruthy()
    await expect(page.getByTestId('mod-chip-desc-hr')).toHaveText(expectedDesc!)
    const hr = page.getByTestId('mod-chip-hr')
    const ez = page.getByTestId('mod-chip-ez')
    const { height } = (await hr.boundingBox())!
    const unit = await page.evaluate(() => {
      const probe = document.createElement('div')
      probe.style.height = 'var(--ss-mod-card-h)'
      document.querySelector('[data-testid="mod-chip-hr"]')!.parentElement!.appendChild(probe)
      const h = probe.getBoundingClientRect().height
      probe.remove()
      return h
    })
    expect(Math.abs(height - unit)).toBeLessThan(0.5)

    // 读计算样式，不只看类名：变灰卡的形状层（`::before`）背景色必须与正常卡不同，且开关区亮度减半。
    const look = (id: string) =>
      page.evaluate((testid) => {
        const chip = document.querySelector(`[data-testid="${testid}"]`)!
        const sw = chip.querySelector('.ss-mod-chip-switch')!
        return { bg: getComputedStyle(chip, '::before').backgroundColor, filter: getComputedStyle(sw).filter }
      }, id)
    const settled = async (id: string, want: (l: { bg: string; filter: string }) => boolean) => {
      await expect.poll(async () => want(await look(id))).toBe(true)
      return look(id)
    }

    await expect(ez).not.toHaveClass(/is-incompatible/)
    const normal = await settled('mod-chip-ez', (l) => l.filter === 'none')
    await hr.click()
    await expect(ez).toHaveClass(/is-incompatible/)
    const dimmed = await settled('mod-chip-ez', (l) => l.filter === 'brightness(0.5)')
    expect(dimmed.bg).not.toBe(normal.bg)
    expect(dimmed.filter).toBe('brightness(0.5)')
    const hd = await settled('mod-chip-hd', (l) => l.filter === 'none')
    expect(hd.bg).not.toBe(dimmed.bg)
    await expect(hr).not.toHaveClass(/is-incompatible/)
    await expect(page.getByTestId('mod-chip-hd')).not.toHaveClass(/is-incompatible/)
    await hr.click()
    await expect(ez).not.toHaveClass(/is-incompatible/)
    const back = await settled('mod-chip-ez', (l) => l.filter === 'none')
    expect(back.bg).toBe(normal.bg)
  })
})
