// 对照 `osu.Game.Rulesets.Taiko.Difficulty.Evaluators.RhythmEvaluator`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Taiko/Difficulty/Evaluators/RhythmEvaluator.cs`
// 只读核对）。

import { bellCurve, logisticAt, pow, reverseLerp } from '../../mathUtils.ts'
import type { SameRhythmHitObjectGrouping } from '../rhythm/data.ts'
import type { TaikoDifficultyHitObject } from '../preprocessing.ts'

export function evaluateRhythmDifficultyOf(hitObject: TaikoDifficultyHitObject): number {
  if (hitObject.kind !== 'hit') return 0

  const rhythmData = hitObject.rhythmData
  let difficulty = 0.0

  let sameRhythm = 0
  let samePattern = 0
  let intervalPenalty = 0
  let gapPenalty = 0

  const hitWindow = hitObject.hitWindowGreat

  const sameRhythmGroup = rhythmData.sameRhythmGroupedHitObjects
  if (sameRhythmGroup?.firstHitObject === hitObject) {
    sameRhythm += 10.0 * evaluateSameRhythmGroupDifficulty(sameRhythmGroup, hitWindow)
    intervalPenalty = repeatedIntervalPenalty(sameRhythmGroup, hitWindow)
    gapPenalty = longGapPenalty(sameRhythmGroup.previous)
  }

  const samePatternGroup = rhythmData.samePatternsGroupedHitObjects
  if (samePatternGroup?.firstHitObject === hitObject) samePattern += 1.15 * ratioDifficulty(samePatternGroup.intervalRatio)

  difficulty += Math.max(sameRhythm, samePattern) * intervalPenalty * gapPenalty

  return difficulty
}

function evaluateSameRhythmGroupDifficulty(sameRhythmGroupedHitObjects: SameRhythmHitObjectGrouping, hitWindow: number): number {
  let intervalDifficulty = ratioDifficulty(sameRhythmGroupedHitObjects.hitObjectIntervalRatio)
  const previousInterval = sameRhythmGroupedHitObjects.previous?.hitObjectInterval ?? null

  intervalDifficulty *= repeatedIntervalPenalty(sameRhythmGroupedHitObjects, hitWindow)

  if (previousInterval !== null && sameRhythmGroupedHitObjects.hitObjects.length > 1) {
    const expectedDurationFromPrevious = previousInterval * sameRhythmGroupedHitObjects.hitObjects.length
    const durationDifference = sameRhythmGroupedHitObjects.duration - expectedDurationFromPrevious

    if (durationDifference > 0) {
      intervalDifficulty *= logisticAt(durationDifference / hitWindow, 0.35, 2, 1)
    }
  }

  // 削弱一个命中窗口内就能打完的花样。
  intervalDifficulty *= logisticAt(sameRhythmGroupedHitObjects.duration / hitWindow, 0.3, 2, 1)

  return pow(intervalDifficulty, 0.75)
}

/** 判断相邻若干个 interval 变化是否"过于一致"（阈值内视为一致，给惩罚）。 */
function repeatedIntervalPenalty(sameRhythmGroupedHitObjects: SameRhythmHitObjectGrouping, hitWindow: number, threshold = 0.1): number {
  const longIntervalPenalty = sameInterval(sameRhythmGroupedHitObjects, 3, threshold)

  const shortIntervalPenalty = sameRhythmGroupedHitObjects.hitObjects.length < 6 ? sameInterval(sameRhythmGroupedHitObjects, 4, threshold) : 1.0

  const durationPenalty = Math.max(1 - (sameRhythmGroupedHitObjects.duration * 2) / hitWindow, 0.5)

  return Math.min(longIntervalPenalty, shortIntervalPenalty) * durationPenalty
}

function sameInterval(startObject: SameRhythmHitObjectGrouping, intervalCount: number, threshold: number): number {
  const intervals: Array<number | null> = []
  let currentObject: SameRhythmHitObjectGrouping | null = startObject

  for (let i = 0; i < intervalCount && currentObject !== null; i++) {
    intervals.push(currentObject.hitObjectInterval)
    currentObject = currentObject.previous
  }

  const validIntervals = intervals.filter((interval): interval is number => interval !== null)

  if (validIntervals.length < intervalCount) return 1.0

  for (let i = 0; i < validIntervals.length; i++) {
    for (let j = i + 1; j < validIntervals.length; j++) {
      const ratio = validIntervals[i] / validIntervals[j]
      if (Math.abs(1 - ratio) <= threshold) return 0.8
    }
  }

  return 1.0
}

/**
 * 长间隔之后紧跟频繁节奏变化（例如 1/4 + 1/6 中间夹 1/2 空隙）会拿到超预期的难度——用前一个
 * SameRhythmHitObjectGrouping 来定位并惩罚这类情形（官方注释自陈这是当前节奏评估方式局限下的
 * 针对性修补，不是通用原理）。
 */
function longGapPenalty(previous: SameRhythmHitObjectGrouping | null): number {
  if (previous === null) return 1.0

  const gapInterval = previous.firstHitObject.deltaTime
  const rhythmInterval = previous.hitObjectInterval ?? gapInterval
  const rhythmLength = previous.hitObjects.length

  const gapRatio = gapInterval / Math.max(rhythmInterval, 1)
  const gapFactor = logisticAt(gapRatio, 1.75, 20)

  // `DiffUtils.ReverseLerp(x, start, end)`：start=8 > end=2 依然是同一个 clamp 到 [0,1] 的公式，
  // 只是方向反过来（x 越接近 8 结果越接近 0）——共享的 `reverseLerp` 本就不假设 start<end。
  const lengthFactor = reverseLerp(rhythmLength, 8, 2)

  return 1.0 - 0.75 * gapFactor * lengthFactor
}

function ratioDifficulty(ratioRaw: number, terms = 8): number {
  let difficulty = 0
  const ratio = Number.isFinite(ratioRaw) && ratioRaw !== 0 ? ratioRaw : 0

  for (let i = 1; i <= terms; i++) difficulty += termPenalty(ratio, i, 4, 1)

  difficulty += terms / (1 + ratio)

  difficulty += bellCurve(ratio, 1, 0.5)
  difficulty -= bellCurve(ratio, 1, 0.3)

  difficulty = Math.max(difficulty, 0)
  difficulty /= Math.sqrt(8)

  return difficulty
}

function termPenalty(ratio: number, denominator: number, power: number, multiplier: number): number {
  return -multiplier * pow(Math.cos(denominator * Math.PI * ratio), power)
}
