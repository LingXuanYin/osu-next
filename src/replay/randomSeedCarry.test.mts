// 22f 段 B：RD 的种子随回放携带，重放用同一个种子（票面「要建什么」第 4 条、裁定 3；故事 259）。
//
// 接缝：`resolveRandomSeed`（开局把空的种子写成本局的值，官方 `Seed.Value ??= RNG.Next()`，每个 `Player` 在克隆出来的 mod 上各取一次，`Player.cs:229`）→
// `createReplayRecorder`（回放只写非默认值）→ `encodeReplay` / `decodeReplay` → `resimulateReplay`（用回放携带的设置重新烤谱面、装配 ruleset）。
// 期望是行为：用本局种子生成的 autoplay 输入，录成回放、往返、重放，仍然打出同样的满分结果；把回放里的种子换成另一个，同样的输入就对不上了（物件不在原位 / 咚咔不同 / 列不同）。
// 三个有 RD 的模式（osu、taiko、mania）各一份夹具。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../beatmap/parser.ts'
import type { Beatmap, RulesetId } from '../beatmap/types.ts'
import { applyModsToBeatmap } from '../mods/applyModsToBeatmap.ts'
import { deserializeSelectedModSettings, serializeSelectedModSettings, withSelectedModSetting, type SelectedModSettings } from '../mods/modSettings.ts'
import { randomSettingsOf, resolveRandomSeed } from '../mods/modSettingsConsumers.ts'
import { createModeRuleset } from '../modes/registry.ts'
import { createReplayRecorder } from './recorder.ts'
import { decodeReplay, encodeReplay } from './codec.ts'
import { generateAutoplayFrames } from './autoplay/index.ts'
import { resimulateReplay } from './resimulate.ts'

const REPO_ROOT = new URL('../../', import.meta.url)

const FIXTURES: readonly (readonly [RulesetId, string])[] = [
  ['osu', 'src/difficulty/osu/fixtures/diffcalc-test.osu'],
  ['taiko', 'src/difficulty/taiko/fixtures/diffcalc-test.osu'],
  ['mania', 'src/difficulty/mania/fixtures/diffcalc-test.osu'],
]

function loadRaw(repoRelativePath: string): Beatmap {
  return parseBeatmap(readFileSync(fileURLToPath(new URL(repoRelativePath, REPO_ROOT)), 'utf8'), { onWarning: () => {} })
}

const seeded = (mode: RulesetId, seed: number): SelectedModSettings => withSelectedModSetting(mode, {}, 'RD', 'seed', seed)

test('resolveRandomSeed：选了 RD 且种子为空时写入抽到的值；已有种子、没选 RD 时原样返回；设置里别的项不动', () => {
  const none = resolveRandomSeed('osu', ['RD'], {}, () => 123456)
  assert.equal(randomSettingsOf('osu', none).seed, 123456)
  const kept = seeded('osu', 42)
  assert.equal(resolveRandomSeed('osu', ['RD'], kept, () => 7), kept)
  const noRandom: SelectedModSettings = {}
  assert.equal(resolveRandomSeed('osu', ['HR'], noRandom, () => 7), noRandom)
  const other = withSelectedModSetting('osu', {}, 'RD', 'angle_sharpness', 4)
  assert.equal(randomSettingsOf('osu', resolveRandomSeed('osu', ['RD'], other, () => 99)).angleSharpness, 4)
})

test('resolveRandomSeed：每次开局各抽一次——同一份选中设置连续解析两次，种子来自各自抽到的值（重开得到新种子）', () => {
  let n = 0
  const draw = (): number => ++n * 1000
  const selected: SelectedModSettings = {}
  const first = randomSettingsOf('osu', resolveRandomSeed('osu', ['RD'], selected, draw)).seed
  const second = randomSettingsOf('osu', resolveRandomSeed('osu', ['RD'], selected, draw)).seed
  assert.deepEqual([first, second], [1000, 2000])
  assert.equal(randomSettingsOf('osu', selected).seed, null, '选中的设置本身不被改写（官方改的是克隆出来的 mod）')
})

for (const [mode, fixture] of FIXTURES) {
  test(`RD（${mode}）：种子随回放往返并被重放使用——满分输入重放仍满分；换掉回放里的种子就对不上`, () => {
    const raw = loadRaw(fixture)
    const settings = seeded(mode, 20261111)
    const mods = ['RD']

    // 用本局种子装配一台探针 ruleset，生成 autoplay 输入，录成回放。
    const probe = createModeRuleset(mode)
    probe.loadBeatmap(applyModsToBeatmap(raw, mods, settings), { mods, modSettings: settings, rawDifficulty: raw.difficulty })
    const recorder = createReplayRecorder(mode, mods, settings)
    for (const frame of generateAutoplayFrames(mode, probe)) recorder.record(frame.action)
    const replay = recorder.finish()
    assert.deepEqual(replay.modSettings, serializeSelectedModSettings(mode, mods, settings))
    assert.equal(replay.modSettings?.['RD']?.['seed'], 20261111, '种子写进了回放')

    // 往返之后种子还在，并且重放读回的就是它。
    const decoded = decodeReplay(encodeReplay(replay))
    assert.equal(randomSettingsOf(mode, deserializeSelectedModSettings(mode, decoded.modSettings)).seed, 20261111)
    const carried = resimulateReplay(raw, decoded)
    assert.equal(carried.judgedCount, carried.totalCount)
    assert.equal(carried.highestCombo > 0, true)
    assert.equal(carried.accuracy, 1, '满分输入在同一个种子下重放仍是满分')

    // 反面：同样的输入、种子换成别的——物件不在原位，成绩对不上。
    const wrong = { ...decoded, modSettings: serializeSelectedModSettings(mode, mods, seeded(mode, 20261112)) }
    const resimulatedWrong = resimulateReplay(raw, wrong)
    assert.ok(resimulatedWrong.accuracy < 1 || resimulatedWrong.highestCombo < carried.highestCombo, '换了种子，同一份输入打不出满分')
  })
}
