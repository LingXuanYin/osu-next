import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { applyModsToBeatmap, applyModsToBeatmapForRuleset, applyModsToDifficulty, applyModsToHitObjects, maniaHitWindowDifficultyMultiplierForMods } from './applyModsToBeatmap.ts'

function beatmapFor(mode: 'osu' | 'taiko' | 'catch' | 'mania', hp: number, cs: number, od: number, ar: number): ReturnType<typeof parseBeatmap> {
  const modeNumber = { osu: 0, taiko: 1, catch: 2, mania: 3 }[mode]
  const text = `osu file format v14

[General]
Mode: ${modeNumber}

[Difficulty]
HPDrainRate:${hp}
CircleSize:${cs}
OverallDifficulty:${od}
ApproachRate:${ar}
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
100,150,500,1,0,0:0:0:0:
300,384,1000,1,0,0:0:0:0:
`
  return parseBeatmap(text, { onWarning: () => {} })
}

test('无 HR/EZ 时原样返回同一个 beatmap 引用（不做无意义的克隆）', () => {
  const bm = beatmapFor('osu', 5, 5, 5, 5)
  assert.equal(applyModsToBeatmap(bm, []), bm)
  assert.equal(applyModsToBeatmap(bm, ['DT']), bm)
  assert.equal(applyModsToBeatmap(bm, ['HT', 'NC']), bm)
})

test('HR 不修改传入的原始 beatmap（纯函数，不得原地修改）', () => {
  const bm = beatmapFor('osu', 5, 5, 5, 5)
  const snapshotHp = bm.difficulty.hpDrainRate
  const snapshotY = bm.hitObjects[0]!.y
  applyModsToBeatmap(bm, ['HR'])
  assert.equal(bm.difficulty.hpDrainRate, snapshotHp)
  assert.equal(bm.hitObjects[0]!.y, snapshotY)
})

test('osu! HR：CS×1.3/AR×1.4/OD×1.4/HP×1.4，封顶 10', () => {
  const bm = beatmapFor('osu', 8, 8, 8, 8)
  const baked = applyModsToBeatmap(bm, ['HR'])
  assert.equal(baked.difficulty.hpDrainRate, 10) // min(8*1.4=11.2, 10)
  assert.equal(baked.difficulty.overallDifficulty, 10)
  assert.equal(baked.difficulty.approachRate, 10)
  assert.ok(Math.abs(baked.difficulty.circleSize - 10) < 1e-5) // min(8*1.3=10.4, 10)
})

test('osu! HR 不封顶时的精确比例', () => {
  const bm = beatmapFor('osu', 4, 4, 4, 4)
  const baked = applyModsToBeatmap(bm, ['HR'])
  assert.ok(Math.abs(baked.difficulty.hpDrainRate - 5.6) < 1e-5)
  assert.ok(Math.abs(baked.difficulty.circleSize - 5.2) < 1e-5)
})

test('osu! EZ：CS/AR/OD/HP 全部 ×0.5，没有封顶逻辑', () => {
  const bm = beatmapFor('osu', 8, 8, 8, 8)
  const baked = applyModsToBeatmap(bm, ['EZ'])
  assert.equal(baked.difficulty.hpDrainRate, 4)
  assert.equal(baked.difficulty.circleSize, 4)
  assert.equal(baked.difficulty.overallDifficulty, 4)
  assert.equal(baked.difficulty.approachRate, 4)
})

test('taiko HR：不动 CS/AR，OD×1.4 封顶 10，sliderMultiplier ×(1.4×4/3)', () => {
  const bm = beatmapFor('taiko', 5, 5, 5, 5)
  const baked = applyModsToBeatmap(bm, ['HR'])
  assert.equal(baked.difficulty.circleSize, 5)
  assert.equal(baked.difficulty.approachRate, 5)
  assert.ok(Math.abs(baked.difficulty.overallDifficulty - 7) < 1e-5)
  assert.ok(Math.abs(baked.difficulty.sliderMultiplier - 1.4 * (1.4 * 4 / 3)) < 1e-9)
})

test('taiko EZ：OD×0.5，sliderMultiplier ×0.8', () => {
  const bm = beatmapFor('taiko', 5, 5, 5, 5)
  const baked = applyModsToBeatmap(bm, ['EZ'])
  assert.ok(Math.abs(baked.difficulty.overallDifficulty - 2.5) < 1e-5)
  assert.ok(Math.abs(baked.difficulty.sliderMultiplier - 1.4 * 0.8) < 1e-9)
})

test('catch HR/EZ 与 osu! 同构（CS/AR/OD/HP 同一套比例）', () => {
  const bm = beatmapFor('catch', 8, 8, 8, 8)
  const baked = applyModsToBeatmap(bm, ['HR'])
  assert.equal(baked.difficulty.hpDrainRate, 10)
  assert.equal(baked.difficulty.overallDifficulty, 10)
})

test('mania HR 只烤 HP；EZ 烤 HP 与 CS/AR（22d，见下一条）；两者都不动 OD（OD 效果是判定窗口乘法，见 maniaHitWindowDifficultyMultiplierForMods）', () => {
  const bm = beatmapFor('mania', 5, 4, 5, 5)
  const bakedHr = applyModsToBeatmap(bm, ['HR'])
  assert.ok(Math.abs(bakedHr.difficulty.hpDrainRate - 7) < 1e-5)
  assert.equal(bakedHr.difficulty.overallDifficulty, 5)
  const bakedEz = applyModsToBeatmap(bm, ['EZ'])
  assert.ok(Math.abs(bakedEz.difficulty.hpDrainRate - 2.5) < 1e-5)
  assert.equal(bakedEz.difficulty.overallDifficulty, 5)
})

test('maniaHitWindowDifficultyMultiplierForMods：HR=1.4，EZ=1/1.4，nomod/DT=1（速率类不影响这个乘数）', () => {
  assert.equal(maniaHitWindowDifficultyMultiplierForMods(['HR']), 1.4)
  assert.ok(Math.abs(maniaHitWindowDifficultyMultiplierForMods(['EZ']) - 1 / 1.4) < 1e-9)
  assert.equal(maniaHitWindowDifficultyMultiplierForMods([]), 1)
  assert.equal(maniaHitWindowDifficultyMultiplierForMods(['DT']), 1)
})

// 22d 号票（D118）：官方基类 `ModEasy.ApplyToDifficulty`（`ModEasy.cs:23-28`）对四个 ruleset 都把 CS、AR、HP 乘 0.5；
// 子类只在此之上追加（osu! / catch / taiko 再乘 OD，taiko 再乘 SliderMultiplier）。mania 的 `ManiaModEasy` 什么都不追加。
// 与官方实跑 oracle 的逐字段对照在 `src/modes/oraclePlayable.test.mts`（读 `playable-*.json` 的 `difficulty`）；
// 这里用合成谱面把每个 ruleset 的「改了哪几项、没改哪几项」写成显式清单。
test('22d EZ：四个 ruleset 的 CS / AR / HP 都 ×0.5（基类 ModEasy），各自再追加的字段不同', () => {
  const expectations: Record<'osu' | 'taiko' | 'catch' | 'mania', { od: number; slider: number }> = {
    osu: { od: 4, slider: 1.4 }, // OD ×0.5
    catch: { od: 4, slider: 1.4 },
    taiko: { od: 4, slider: 1.4 * 0.8 }, // OD ×0.5，SliderMultiplier ×0.8
    mania: { od: 8, slider: 1.4 }, // OD 不动
  }
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    const bm = beatmapFor(mode, 8, 6, 8, 7)
    const baked = applyModsToBeatmap(bm, ['EZ'])
    const e = expectations[mode]
    assert.equal(baked.difficulty.circleSize, 3, `${mode} CS`)
    assert.equal(baked.difficulty.approachRate, 3.5, `${mode} AR`)
    assert.equal(baked.difficulty.hpDrainRate, 4, `${mode} HP`)
    assert.equal(baked.difficulty.overallDifficulty, e.od, `${mode} OD`)
    assert.ok(Math.abs(baked.difficulty.sliderMultiplier - e.slider) < 1e-12, `${mode} SliderMultiplier`)
  }
})

test('22d EZ：mania 与 taiko 的 CS / AR 也走 float32 乘法（Math.fround(Math.fround(x) * 0.5f)）', () => {
  for (const mode of ['taiko', 'mania'] as const) {
    const bm = beatmapFor(mode, 5, 4, 5, 8.3)
    const baked = applyModsToBeatmap(bm, ['EZ'])
    assert.equal(baked.difficulty.approachRate, Math.fround(Math.fround(8.3) * Math.fround(0.5)), `${mode} AR`)
    assert.equal(baked.difficulty.circleSize, Math.fround(Math.fround(4) * Math.fround(0.5)), `${mode} CS`)
  }
})

test('22d HR：taiko / mania 不动 CS / AR（基类 ModHardRock 只改 HP；EZ 与 HR 在这一点上不对称）', () => {
  for (const mode of ['taiko', 'mania'] as const) {
    const bm = beatmapFor(mode, 5, 4, 5, 7)
    const baked = applyModsToBeatmap(bm, ['HR'])
    assert.equal(baked.difficulty.circleSize, 4, `${mode} CS`)
    assert.equal(baked.difficulty.approachRate, 7, `${mode} AR`)
  }
})

test('DT/HT/NC/DC 完全不改变 difficulty 四维——不被本文件二次缩放（验收面 2 的静态一半）', () => {
  const bm = beatmapFor('osu', 5, 5, 5, 5)
  for (const acronym of ['DT', 'HT', 'NC', 'DC']) {
    const baked = applyModsToBeatmap(bm, [acronym])
    assert.deepEqual(baked.difficulty, bm.difficulty)
  }
})

test('osu! HR 位置反射：circle y\' = 384 - y', () => {
  const bm = beatmapFor('osu', 5, 5, 5, 5)
  const baked = applyModsToBeatmap(bm, ['HR'])
  assert.equal(baked.hitObjects[0]!.y, 384 - 150)
  assert.equal(baked.hitObjects[0]!.x, 100) // x 不变
  assert.equal(baked.hitObjects[1]!.y, 384 - 384)
})

test('taiko/catch/mania 不做位置反射（官方 HR 反射只在 OsuModHardRock 实现 IApplicableToHitObject）', () => {
  for (const mode of ['taiko', 'catch', 'mania'] as const) {
    const bm = beatmapFor(mode, 5, 5, 5, 5)
    const baked = applyModsToBeatmap(bm, ['HR'])
    assert.equal(baked.hitObjects[0]!.y, bm.hitObjects[0]!.y)
  }
})

test('重开必须从原始谱面重新施加：对同一份未被修改的原始 beatmap 连续两次 apply 结果相同，不叠加', () => {
  const bm = beatmapFor('osu', 5, 5, 5, 5)
  const first = applyModsToBeatmap(bm, ['HR'])
  const second = applyModsToBeatmap(bm, ['HR']) // 每次都从 bm（原始、未被 apply 过）出发
  assert.deepEqual(first.difficulty, second.difficulty)
})

test('反面对照：如果误把已经烤过的 beatmap 再喂一次（归档的叠加缺陷），HP 会被错误地乘两次', () => {
  const bm = beatmapFor('osu', 5, 5, 5, 5)
  const once = applyModsToBeatmap(bm, ['HR'])
  const twice = applyModsToBeatmap(once, ['HR'])
  assert.notEqual(twice.difficulty.hpDrainRate, once.difficulty.hpDrainRate)
  // 这条断言存在的意义：证明"不叠加"是调用方纪律（永远从原始谱面出发），不是函数自己防御住的——
  // 见 applyModsToBeatmap.ts 头注释与本票报告里对 Gameplay.svelte 的接线要求。
})

// 22c 号票：拆出的三个粒度（官方 GetPlayableBeatmap 的第 ③ 步与第 ⑥ 步）。难度计算器按自己的 ruleset 施加，
// 不看谱面的 general.mode——osu! 格式的谱交给 catch 计算器时，用的是 catch 的公式、没有 osu! 的 HR 翻转。
test('applyModsToBeatmapForRuleset：按目标 ruleset 选公式；catch 的 HR 不翻转（CatchModHardRock 不是 IApplicableToHitObject）', () => {
  const bm = beatmapFor('osu', 5, 5, 5, 5)
  const asCatch = applyModsToBeatmapForRuleset('catch', bm, ['HR'])
  assert.equal(asCatch.hitObjects, bm.hitObjects, 'catch 的 HR 不动物件')
  assert.deepEqual(asCatch.difficulty, applyModsToDifficulty('catch', bm.difficulty, ['HR']))
  const asOsu = applyModsToBeatmapForRuleset('osu', bm, ['HR'])
  assert.equal(asOsu.hitObjects[0]!.y, 384 - 150, 'osu! 的 HR 翻转')
})

test('applyModsToBeatmap 等于以谱面自己的 mode 调用 applyModsToBeatmapForRuleset', () => {
  for (const mode of ['osu', 'taiko', 'catch', 'mania'] as const) {
    for (const mods of [[], ['HR'], ['EZ'], ['HR', 'DT']]) {
      const bm = beatmapFor(mode, 5, 4, 6, 7)
      assert.deepEqual(applyModsToBeatmap(bm, mods), applyModsToBeatmapForRuleset(mode, bm, mods))
    }
  }
})

test('applyModsToDifficulty / applyModsToHitObjects：没有 HR/EZ 时原样返回同一个引用', () => {
  const bm = beatmapFor('osu', 5, 5, 5, 5)
  assert.equal(applyModsToDifficulty('osu', bm.difficulty, ['DT', 'AP']), bm.difficulty)
  assert.equal(applyModsToHitObjects('osu', bm.hitObjects, ['EZ']), bm.hitObjects, 'EZ 不动物件')
  assert.equal(applyModsToHitObjects('taiko', bm.hitObjects, ['HR']), bm.hitObjects, '只有 osu! 的 HR 翻转')
})

// 22k：IN 清空休息段（官方 `ManiaModInvert.ApplyToBeatmap`，`ManiaModInvert.cs:76`，转谱之后的 `IApplicableAfterBeatmapConversion`）。
// Gameplay 的 HUD 显隐、HD / CO / FI 的休息段、非游玩时段都读烤过 mods 的谱面里的 breaks，所以清空要落在这一份上。
test('22k：mania 带 IN 时烤出的谱面没有休息段，其余情形保留；不改原谱', () => {
  const bm = { ...beatmapFor('mania', 5, 4, 6, 7), breaks: [{ startTime: 2000, endTime: 5000 }] }
  assert.deepEqual(applyModsToBeatmap(bm, ['IN']).breaks, [], 'mania + IN')
  assert.equal(bm.breaks.length, 1, '原谱不被改')
  for (const mods of [[], ['HO'], ['NR'], ['CS'], ['HR']]) assert.equal(applyModsToBeatmap(bm, mods).breaks, bm.breaks, `mania + ${mods.join()}`)
  const osu = { ...beatmapFor('osu', 5, 4, 6, 7), breaks: [{ startTime: 2000, endTime: 5000 }] }
  assert.equal(applyModsToBeatmap(osu, ['IN']).breaks, osu.breaks, '别的模式没有 IN，不动')
})
