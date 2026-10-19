// 22h-4：E6（选歌页的星级随 HD / FL / CO / FI：osu! 的星级与 nomod 不同，等于官方 oracle；taiko、catch、mania 的这些 mod 不改星级）。
//
// 契约（票面「裁定」第 1 条、D116）：HD、FL 只改 osu! 的星级（osu! 的 Flashlight 技能与 HD 的 reading 项；FL 的 OD 系数 `Flashlight.cs:73` 是 D116）；
// taiko、catch、mania 的难度计算不读这四个 mod（oracle 里这四个 mod 的条目与 nomod 逐字相同）。星级显示格式照官方 `FormatUtils.FormatStarRating`：
// 向下取整到两位（`FloorToDecimalDigits(2)`）再固定两位小数（`43i-songselect-mod-star-rating.spec.ts` 同一口径）。
//
// 测量：夹具是 ppy 自造的 MIT 夹具 `src/difficulty/<ruleset>/fixtures/diffcalc-test.osu`（只补打包需要的 `AudioFilename` 与 `[Metadata]`，物件与难度一字不改）；
// 期望星级运行时从 `src/difficulty/fixtures/oracle/difficulty.json` 读（官方实跑的数），不抄数、不用产品里的计算函数。
// 真实面板点芯片，读选歌页楔形的 `selected-star` 与第一行的 `row-star`。不进游玩屏。
//
// 拔线（第二段做，与 E6 无关的线）：本条没有专属拔线；它在产品面板与星级跟随两端的接线上起回归作用，红了说明 FL / HD 没有进星级的计算入口。

import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { closeSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { clearAllChips, clickChip, importOnly } from './helpers/visibility22h4'

type Ruleset = 'osu' | 'taiko' | 'catch' | 'mania'

const FIXTURE: Record<Ruleset, string> = {
  osu: 'src/difficulty/osu/fixtures/diffcalc-test.osu',
  taiko: 'src/difficulty/taiko/fixtures/diffcalc-test.osu',
  catch: 'src/difficulty/catch/fixtures/diffcalc-test.osu',
  mania: 'src/difficulty/mania/fixtures/diffcalc-test.osu',
}

interface OracleEntry {
  readonly fixture: string
  readonly sourceRuleset: string
  readonly targetRuleset: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly starRating: number
}

function oracleStar(ruleset: Ruleset, mods: readonly string[]): number {
  const file = JSON.parse(readFileSync(fileURLToPath(new URL('../src/difficulty/fixtures/oracle/difficulty.json', import.meta.url)), 'utf8')) as { entries: readonly OracleEntry[] }
  const wanted = [...mods].map((m) => m.toUpperCase()).sort().join('+')
  const entry = file.entries.find(
    (e) => e.fixture === FIXTURE[ruleset] && e.sourceRuleset === ruleset && e.targetRuleset === ruleset && e.mods.map((m) => m.acronym).sort().join('+') === wanted,
  )
  if (!entry) throw new Error(`oracle 里没有 ${FIXTURE[ruleset]} [${wanted || 'nomod'}] 的条目`)
  return entry.starRating
}

/** 官方 `FormatUtils.FormatStarRating`：先向下取整到两位，再固定两位小数。 */
function starText(stars: number): string {
  return `${(Math.floor(stars * 100) / 100).toFixed(2)}★`
}

function buildFixtureOsz(ruleset: Ruleset, setId: number): Buffer {
  let text = readFileSync(fileURLToPath(new URL(`../${FIXTURE[ruleset]}`, import.meta.url)), 'utf8')
  text = text.replace(/\[General\]\r?\n/, '[General]\nAudioFilename: audio.wav\n')
  const withMeta = text.replace(
    /\[Difficulty\]/,
    `[Metadata]\nTitleUnicode:22h4 star ${ruleset}\nTitle:22h4 star ${ruleset}\nArtistUnicode:ppy (diffcalc-test)\nArtist:ppy (diffcalc-test)\nCreator:22h4\nVersion:diffcalc-test\nTags:\nBeatmapID:0\nBeatmapSetID:${setId}\n\n[Difficulty]`,
  )
  if (withMeta === text || !withMeta.includes('AudioFilename: audio.wav') || !withMeta.includes('[Metadata]')) throw new Error('夹具结构变了，补不上 AudioFilename / [Metadata]')
  const wavDataUri = synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wav = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '22h4-diffcalc-test.osu': new TextEncoder().encode(withMeta), 'audio.wav': wav }))
}

/** 把选中集合设成 `want`（先清空，再逐个点），关面板，核对页脚摘要。 */
async function setMods(page: Page, want: readonly string[]): Promise<void> {
  await clearAllChips(page)
  for (const m of want) await clickChip(page, m)
  await closeSongSelectMods(page)
  const summary = ((await page.getByTestId('footer-mods-summary-mods').textContent()) ?? '').trim()
  const got = summary === '' ? [] : summary.split(/\s+/)
  expect([...got].sort(), `页脚摘要应是 {${want.join(', ')}}，实际「${summary}」`).toEqual([...want].map((m) => m.toUpperCase()).sort())
}

async function expectStar(page: Page, text: string, label: string): Promise<void> {
  await expect(page.getByTestId('selected-star'), `${label}：楔形`).toHaveText(text, { timeout: 20_000 })
  await expect(page.getByTestId('row-star').first(), `${label}：行`).toHaveText(text, { timeout: 20_000 })
}

test('E6 osu!：FL、HD、HD+FL 的星级等于官方 oracle，且都与 nomod 不同', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importOnly(page, buildFixtureOsz('osu', -22491), '22h4-star-osu')
  const nomod = starText(oracleStar('osu', []))
  await expectStar(page, nomod, 'osu nomod')
  const seen = new Map<string, string>([['nomod', nomod]])
  for (const mods of [['FL'], ['HD'], ['HD', 'FL']] as const) {
    const label = mods.join('+')
    const want = starText(oracleStar('osu', mods))
    await setMods(page, mods)
    await expectStar(page, want, `osu ${label}`)
    if (want === nomod) throw new Error(`前提不成立：oracle 里 osu ${label} 的显示星级与 nomod 相同（${want}），这条用例区分不了`)
    seen.set(label, want)
    await setMods(page, [])
    await expectStar(page, nomod, `osu ${label} 关掉之后`)
  }
  testInfo.annotations.push({ type: '22h4-e6-osu', description: JSON.stringify([...seen]) })
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

for (const ruleset of ['taiko', 'catch'] as const) {
  test(`E6 ${ruleset}：HD、FL 不改星级（等于 nomod）`, async ({ page }) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importOnly(page, buildFixtureOsz(ruleset, ruleset === 'taiko' ? -22492 : -22493), `22h4-star-${ruleset}`)
    const nomod = starText(oracleStar(ruleset, []))
    await expectStar(page, nomod, `${ruleset} nomod`)
    for (const mods of [['HD'], ['FL']] as const) {
      const want = starText(oracleStar(ruleset, mods))
      expect(want, `前提：oracle 里 ${ruleset} ${mods[0]} 与 nomod 相同`).toBe(nomod)
      await setMods(page, mods)
      await expectStar(page, want, `${ruleset} ${mods[0]}`)
      await setMods(page, [])
    }
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('E6 mania：HD、FL、CO、FI 都不改星级（等于 nomod）', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importOnly(page, buildFixtureOsz('mania', -22494), '22h4-star-mania')
  const nomod = starText(oracleStar('mania', []))
  await expectStar(page, nomod, 'mania nomod')
  for (const mods of [['HD'], ['FL'], ['CO'], ['FI']] as const) {
    const want = starText(oracleStar('mania', mods))
    expect(want, `前提：oracle 里 mania ${mods[0]} 与 nomod 相同`).toBe(nomod)
    await setMods(page, mods)
    await expectStar(page, want, `mania ${mods[0]}`)
    await setMods(page, [])
  }
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
