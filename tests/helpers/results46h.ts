// 46h 修复轮 A 的新夹具：不按键的局也进得了结算页（spec `tests/46h-results-statistics.spec.ts` 的第 2–5 条，与 `.tmp/46h/evidence/fix-a/probe-hp.mts` 共用）。
//
// 为什么 taiko 要新做：现有的 `visibility22h4-fixtures.ts` 的 `taikoMap` 全是普通音符（don）。taiko 的血量是累积的
//   （`src/scoring/healthProcessor.ts` 的 `AccumulatingHealthProcessor`，官方 `AccumulatingHealthProcessor.cs:14`）：血量从 0 起、
//   只在判完最后一个物件时检查一次，`health < 0.5` 即失败。不按键的普通音符全是 Miss（-1.0），血量钳在 0；HP 设置只缩放扣血，改不了这个结论
//   （探针里谱面 HP 设置已是 0，照样失败）。探针结果：`.tmp/46h/evidence/fix-a/probe-hp-orig.json`，taiko 在最后一个物件（30000 ms）之后判失败。
//   官方的出路是「无法通关」保护（`TaikoHealthProcessor.cs:34-38` 的注释、`:62-63`）：整谱没有任何能加血的物件（`sumOfMaxHealthIncreases == 0`）时，
//   reset 把血量拉满到 1。普通音符的满结果是 Great（+3.0），所以这里不放普通音符，只放一个 swell（spinner，type 12）。
//   swell 的满结果 LargeBonus 没有加血（`TaikoSwellJudgement.cs:12-21`，满结果落在 default，返回 0）。本仓的 swell 在 2–4 s 的长度下只出一个 LargeBonus、没有 tick
//   （`.tmp/46h/evidence/fix-a/swell-trial.out`）。第二行的六档基础判定照样全部列出（计数为 0）；第三行只出现 L BONUS。

import { buildOsz } from './results46'
import { buildOsz22h4, catchMap, maniaMap } from './visibility22h4-fixtures'

/** taiko 夹具的时间：一个 swell，12000–14000 ms；音频 20000 ms（末尾留余量）。 */
export const TAIKO_SWELL = { startMs: 12000, endMs: 14000, audioMs: 20000 } as const

/** taiko：只有一个 swell（spinner 的写法，`type 12` = spinner + new combo），不放普通音符。 */
export function taikoSwellMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-46h-taiko-swell'
  const swell = `256,192,${TAIKO_SWELL.startMs},12,0,${TAIKO_SWELL.endMs},0:0:0:0:`
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1
StackLeniency: 0

[Metadata]
Title:46h taiko swell
TitleUnicode:46h taiko swell
Artist:46h
ArtistUnicode:46h
Creator:46h
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${swell}
`
  return { osz: buildOsz22h4(name, text, TAIKO_SWELL.audioMs), name }
}

/**
 * 探针用：spec 第 2–5 条用的四张谱（osu 946302、taiko 新夹具、catch 946304、mania 946305），与 spec 里的构造写法一致。
 * 只给 `.tmp/46h/evidence/fix-a/probe-hp.mts` 用，spec 不调用它。
 */
export function hpProbeFixtures(): { label: string; osz: Buffer }[] {
  return [
    { label: 'osu 946302 (results46.buildOsz)', osz: buildOsz(946302) },
    { label: 'taiko 946303 (results46h.taikoSwellMap)', osz: taikoSwellMap(946303).osz },
    { label: 'catch 946304 (visibility22h4 catchMap)', osz: catchMap(946304).osz },
    { label: 'mania 946305 (visibility22h4 maniaMap)', osz: maniaMap(946305).osz },
  ]
}
