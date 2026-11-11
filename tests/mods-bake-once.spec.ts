// HR/EZ 这类改谱面属性的 mod **只能烤一次**。
//
// 为什么需要单独一条：`applyModsToBeatmap` 不幂等——HR 对 osu! 做 `y' = 384 - y` 的反射，
// 反射两次等于没反射；CS 连乘两次 1.3。约定是"选歌页传生谱面、`Gameplay` 按 `mods` 烤唯一一次"，
// 回放重看走的也是这条约定。
//
// 这条约定曾经被两处同时违反、又恰好互相抵消：选歌页先烤一遍，`App.svelte` 又没把 `mods` 转给
// `Gameplay`，于是 `Gameplay` 那一遍是空操作，HR 看起来是对的。2026-09-13 接上 `mods` 转发时，
// 若不同时去掉选歌页那一遍，HR 立刻失效——而速率端到端只测 DT/WU/AS/AC，这几个都不改谱面属性，
// 照不出来。
//
// **断的是绝对值**：游玩屏里圆圈的真实坐标与半径，与 Node 侧"只烤一次"逐位相等；并先自检
// "烤一次 ≠ 烤两次 ≠ 不烤"，保证这条用例确实能把三种情况分开。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { parseBeatmap } from '../src/beatmap/parser.ts'
import { applyModsToBeatmap } from '../src/mods/applyModsToBeatmap.ts'
import { OsuRuleset } from '../src/modes/osu/OsuRuleset.ts'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

/** 单个圆圈，远离竖直中线（y=100 → HR 后 y=284），反射一次与两次差 184px，不可能混淆。
 *  圆圈放在 2000ms：读数发生在开局瞬间，此时它还没被判定，也不会被自动 miss 掉。 */
const OSU_TEXT = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Bake Once Fixture
TitleUnicode:Bake Once Fixture
Artist:leader
ArtistUnicode:leader
Creator:leader
Version:BakeOnce
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,100,2000,5,0,0:0:0:0:
`

function buildOsz(): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs: 4000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ 'bake-once.osu': new TextEncoder().encode(OSU_TEXT), 'audio.wav': wavBytes }))
}

function firstCircle(beatmapMods: readonly (readonly string[])[]): { x: number; y: number; radius: number } {
  let beatmap = parseBeatmap(OSU_TEXT, { onWarning: () => {} })
  for (const mods of beatmapMods) beatmap = applyModsToBeatmap(beatmap, mods)
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const c = ruleset.circleStates[0]!
  return { x: c.x, y: c.y, radius: c.radius }
}

test('HR 只烤一次：选歌页选 HR 开局，游玩屏里圆圈的位置与半径等于"烤一次"的结果', async ({ page }) => {
  const none = firstCircle([])
  const once = firstCircle([['HR']])
  const twice = firstCircle([['HR'], ['HR']])
  expect(once, '前提不成立：烤一次与不烤结果相同，这条用例分不出 HR 有没有生效').not.toEqual(none)
  expect(once, '前提不成立：烤一次与烤两次结果相同，这条用例分不出烤了几遍').not.toEqual(twice)

  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'bake-once.osz', mimeType: 'application/octet-stream', buffer: buildOsz() })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  await openSongSelectMods(page)
  const hrChip = page.getByTestId('mod-chip-hr')
  await hrChip.click()
  await expect(hrChip).toHaveClass(/active/)

  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()

  const inGame = await page.evaluate(() => {
    const ruleset = (window as unknown as { __owGameplayRuleset: () => { circleStates: readonly { x: number; y: number; radius: number }[] } }).__owGameplayRuleset()
    const c = ruleset.circleStates[0]!
    return { x: c.x, y: c.y, radius: c.radius }
  })

  const diagnosis =
    JSON.stringify(inGame) === JSON.stringify(twice)
      ? 'HR 被烤了两遍（选歌页与游玩屏各烤一次）'
      : JSON.stringify(inGame) === JSON.stringify(none)
        ? 'HR 根本没生效（mods 没传到游玩屏）'
        : '与三种已知情况都不符'
  expect(inGame, `游玩屏里的圆圈不是"只烤一次"的结果——${diagnosis}`).toEqual(once)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
