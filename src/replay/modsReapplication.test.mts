// 25 号票验收条第 2 条："开 mod 的局重看时 mod 被重新施加，成绩一致（有测试）"。
//
// 用 osu! + HR 做区分度最强的用例：HR 对 osu! 做 `y' = 384 - y` 的位置反射
// （`src/mods/applyModsToBeatmap.ts` 头注释，逐字对照 `OsuHitObjectGenerationUtils.
// ReflectVerticallyAlongPlayfield`），一个原本 y=150 的圆圈翻到 y=234——足够远（84px），
// 只要 autoplay 是照 HR 烤过的谱面点的，落在未烤过的谱面上必然脱靶。这比单纯断言"总分相等"更强：
// 额外加了一条负对照——同一份回放帧如果被错误地施加到未烤 mod 的谱面上，必须给出**不同、更差**
// 的结果，证明"mods 被重新施加"这件事本身在起作用，而不是两边凑巧算出一样的数字。
//
// 同时验证速率类 mod（DT）在 mods 往返后仍然能推出同一个时钟速率——`clockRateForMods` 是
// `AudioClock`/`Gameplay.svelte` 消费 mods 的另一半（本模块不拥有 `src/engine/`，只验证到
// "解码出来的 mods 喂给这个函数得到的速率不变"这一步，`Gameplay.svelte` 那一侧的接线见最终报告）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../beatmap/parser.ts'
import { applyModsToBeatmap } from '../mods/applyModsToBeatmap.ts'
import { clockRateForMods } from '../difficulty/rateMods.ts'
import { OsuRuleset, type OsuInputEvent } from '../modes/osu/OsuRuleset.ts'
import { generateOsuAutoplayFrames } from './autoplay/osu.ts'
import { createReplayRecorder } from './recorder.ts'
import { attachRecordingPatch, attachPlaybackPatch } from './patch.ts'
import { encodeReplay, decodeReplay } from './codec.ts'
import { ReplayPlayer } from './player.ts'
import { HitResult } from '../scoring/hitResult.ts'
import { ScoreRank } from '../scoring/rank.ts'
import { deserializeSelectedModSettings, withSelectedModSetting } from '../mods/modSettings.ts'
import { modRulesetOf } from '../modes/playMode.ts'

function nomodBeatmap() {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
200,150,1000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

test('开 HR+DT 的局重看时 mods 被重新施加：几何（HR 反射）与速率（DT）都对得上，成绩一致', () => {
  const original = nomodBeatmap()
  const mods = ['HR', 'DT']
  const hrBeatmap = applyModsToBeatmap(original, mods)
  assert.notEqual(hrBeatmap.hitObjects[0]!.y, original.hitObjects[0]!.y, '前置条件：HR 必须真的改变了物件的 y 坐标，否则本用例没有区分度')

  // ---- 原局：在已经烤过 HR 的谱面上用 autoplay 打一局完美演出，同时录制 ----
  const liveRuleset = new OsuRuleset()
  liveRuleset.loadBeatmap(hrBeatmap)
  const frames = generateOsuAutoplayFrames(liveRuleset)
  const recorder = createReplayRecorder('osu', mods)
  attachRecordingPatch(liveRuleset, recorder.record, () => true)
  const livePlayer = new ReplayPlayer(frames, (action) => liveRuleset.applyInput(action as OsuInputEvent))
  livePlayer.advanceTo(liveRuleset, frames[frames.length - 1]!.timeMs + 200)
  const liveState = liveRuleset.getScoreState()
  assert.equal(liveState.rank, ScoreRank.X, '前置条件：原局本身应该是一次全 Great 的完美演出')

  const replay = recorder.finish()
  assert.deepEqual(replay.mods, mods, '录制的回放必须携带原局的 mods 列表')

  // ---- 重看：解码 mods、用它重新烤谱面、重新施加到新的 ruleset 实例上 ----
  const decoded = decodeReplay(encodeReplay(replay))
  assert.deepEqual(decoded.mods, mods)
  assert.equal(clockRateForMods(decoded.mods), clockRateForMods(mods), 'DT 解码后重新算出的时钟速率必须与原局一致')

  const rewatchBeatmap = applyModsToBeatmap(original, decoded.mods)
  const rewatchRuleset = new OsuRuleset()
  rewatchRuleset.loadBeatmap(rewatchBeatmap)
  const rewatchPatch = attachPlaybackPatch(rewatchRuleset)
  const rewatchPlayer = new ReplayPlayer(decoded.frames, rewatchPatch.originalApplyInput)
  rewatchPlayer.advanceTo(rewatchRuleset, decoded.frames[decoded.frames.length - 1]!.timeMs + 200)
  const rewatchState = rewatchRuleset.getScoreState()

  assert.equal(rewatchState.totalScore, liveState.totalScore, '重新施加 mods 后总分必须与原局一致')
  assert.equal(rewatchState.accuracy, liveState.accuracy, '重新施加 mods 后准确率必须与原局一致')
  assert.equal(rewatchState.rank, liveState.rank, '重新施加 mods 后评级必须与原局一致')
  assert.equal(rewatchRuleset.circleStates[0]!.result, HitResult.Great)

  // ---- 负对照：同一份回放帧如果被错误地施加到"忘记重新烤 mod"的谱面上，必须给出不同、更差的结果
  //      ——证明上面的一致不是巧合，是"确实重新施加了 mods"在起作用。 ----
  const wrongRuleset = new OsuRuleset()
  wrongRuleset.loadBeatmap(original) // 故意不烤 HR：模拟"归档那种恒 nomod"的错误重放路径
  const wrongPatch = attachPlaybackPatch(wrongRuleset)
  const wrongPlayer = new ReplayPlayer(decoded.frames, wrongPatch.originalApplyInput)
  wrongPlayer.advanceTo(wrongRuleset, decoded.frames[decoded.frames.length - 1]!.timeMs + 200)
  const wrongState = wrongRuleset.getScoreState()

  assert.notEqual(wrongState.rank, liveState.rank, '不重新施加 HR 时，同一份点击帧必须打不中被反射过的物件——结果必须与原局不同')
  assert.equal(wrongRuleset.circleStates[0]!.result, HitResult.Miss, '未烤 HR 的谱面上，落在 y=234 的点击够不着 y=150 的圆圈')
})

// 22i：设置值跟 mods 走同一条路——录制写进 `modSettings`（只写非默认值，APIMod 形状），编码 → 解码之后还原成同样的值，
// 重放按它重新算速率（第一阶段中途裁定 2）。旧回放没有这个字段，取默认。
test('22i：录制写 modSettings（只写非默认值），解码后还原，重放的速率读它', () => {
  const settings = withSelectedModSetting('osu', withSelectedModSetting('osu', {}, 'DT', 'speed_change', 1.2), 'HD', 'only_fade_approach_circles', false)
  const recorder = createReplayRecorder('osu', ['DT', 'HD'], settings)
  const replay = recorder.finish()
  assert.deepEqual(replay.modSettings, { DT: { speed_change: 1.2 } }, 'HD 全默认不写；DT 只写非默认的 speed_change')
  const decoded = decodeReplay(encodeReplay(replay))
  const restored = deserializeSelectedModSettings(modRulesetOf(decoded.mode), decoded.modSettings)
  assert.equal(clockRateForMods(decoded.mods, restored), 1.2)
})

test('22i：设置全默认时回放不带 modSettings 字段；旧回放（没有这个字段）重放取默认', () => {
  const replay = createReplayRecorder('osu', ['DT'], {}).finish()
  assert.equal('modSettings' in replay, false)
  const decoded = decodeReplay(encodeReplay(replay))
  assert.equal(clockRateForMods(decoded.mods, deserializeSelectedModSettings(modRulesetOf(decoded.mode), decoded.modSettings)), 1.5)
})
