// 27-2：HP 的失败否决（回放的门）与失败时刻 `failTimeMs` 的单测。
//
// 覆盖：否决钩子拿到的是判定的处理时刻（endTimeMs + timeOffsetMs，即 judgedAtMsOf）；否决住之后 HP 归零不闩锁、
// 之后再过门时由那次判定记下失败时刻；倒回失败之前撤销失败时刻，再前进由同一次判定重新写入；回退到更晚的判定不动它；
// applyBeatmap（模拟）不过门。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from './hitResult.ts'
import { createJudgementResult, type JudgementResultInit } from './judgementResult.ts'
import { HealthProcessor } from './healthProcessor.ts'
import { replayFailVeto, replayLastFrameTimeMs } from '../replay/failGate.ts'

/** 每次判定固定掉 0.5 血：两次判定就归零，夹具最短。 */
class FixedDropHealthProcessor extends HealthProcessor {
  protected override getHealthIncreaseFor(): number {
    return -0.5
  }
}

function miss(endTimeMs: number, timeOffsetMs = 0) {
  const init: JudgementResultInit = { type: HitResult.Miss, maxResult: HitResult.Great, endTimeMs, timeOffsetMs }
  return createJudgementResult(init)
}

test('否决钩子收到的是判定的处理时刻 endTimeMs + timeOffsetMs（不是物件的名义结束时间）', () => {
  const hp = new FixedDropHealthProcessor()
  const seen: number[] = []
  hp.addFailVeto((atMs) => {
    seen.push(atMs)
    return true
  })
  hp.applyResult(miss(1000, 0))
  hp.applyResult(miss(5900, 150))
  assert.deepEqual(seen, [6050], '只有第二次判定让 HP 归零；它的处理时刻是 5900 + 150')
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 6050)
})

test('否决住时 HP 归零不闩锁：hasFailed 保持 false、failTimeMs 为 null，之后再过门时由那次判定记下失败时刻', () => {
  const hp = new FixedDropHealthProcessor()
  hp.addFailVeto((atMs) => atMs >= 5000)
  hp.applyResult(miss(1000))
  hp.applyResult(miss(2000)) // HP 归零，被否决（2000 < 5000）
  assert.equal(hp.health, 0)
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.failTimeMs, null)
  hp.applyResult(miss(4000)) // 仍被否决
  assert.equal(hp.hasFailed, false)
  hp.applyResult(miss(6000)) // 过门：失败时刻是这次判定的 6000
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 6000)
})

test('倒回到失败之前：failTimeMs 撤销；再前进由同一次判定重新写入同一个值（路径无关）', () => {
  const hp = new FixedDropHealthProcessor()
  hp.addFailVeto(() => true)
  const first = miss(1000)
  const second = miss(2000, 30)
  hp.applyResult(first)
  hp.applyResult(second)
  assert.equal(hp.failTimeMs, 2030)
  hp.revertResult(second)
  assert.equal(hp.hasFailed, false, '回退掉让它失败的那次判定，HP 回到失败之前')
  assert.equal(hp.failTimeMs, null)
  hp.applyResult(second)
  assert.equal(hp.failTimeMs, 2030, '再前进，同一次判定给出同一个失败时刻')
})

test('回退到更晚的判定（失败之后的判定）不撤销失败时刻：hasFailed 与 failTimeMs 随判定栈一起保持', () => {
  const hp = new FixedDropHealthProcessor()
  hp.addFailVeto(() => true)
  const failing = miss(1000)
  const after = miss(3000)
  hp.applyResult(miss(500))
  hp.applyResult(failing)
  assert.equal(hp.failTimeMs, 1000)
  hp.applyResult(after) // 失败之后：applyResultInternal 早退，failedAtJudgement 为 true
  assert.equal(after.failedAtJudgement, true)
  hp.revertResult(after)
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 1000)
})

test('applyBeatmap（模拟）结束时复位：模拟中途失败留下的 failTimeMs 与 hasFailed 一起清空', () => {
  const hp = new FixedDropHealthProcessor()
  // 夹具的每次判定都掉 0.5 血，模拟里第二次就归零并失败（这里没有装否决）。
  hp.applyBeatmap([
    { maxResult: HitResult.Great, endTimeMs: 100, timeOffsetMs: 0 },
    { maxResult: HitResult.Great, endTimeMs: 200, timeOffsetMs: 0 },
  ])
  assert.equal(hp.hasFailed, false, '模拟的失败状态在 applyBeatmap 结束时复位')
  assert.equal(hp.failTimeMs, null)
})

test('replayFailVeto：没有帧的回放永不失败；帧未用完（处理时刻 < 最后一帧）不允许；恰好等于最后一帧即放行', () => {
  assert.equal(replayLastFrameTimeMs([]), null)
  const noFrames = replayFailVeto([])
  assert.equal(noFrames(0), false)
  assert.equal(noFrames(1e9), false)

  const veto = replayFailVeto([{ timeMs: 500 }, { timeMs: 1000 }])
  assert.equal(veto(999.9), false)
  assert.equal(veto(1000), true, '恰好等于最后一帧的时刻也算用完（ReplayPlayer.cs:66-67 的 >=）')
  assert.equal(veto(1500), true)
})

test('挂上 replayFailVeto 之后，帧未用完时 HP 归零不触发失败；帧用完之后第一次归零的判定触发（端到端的 HP 语义）', () => {
  const hp = new FixedDropHealthProcessor()
  hp.addFailVeto(replayFailVeto([{ timeMs: 0 }, { timeMs: 4000 }]))
  hp.applyResult(miss(1000))
  hp.applyResult(miss(2000))
  hp.applyResult(miss(3000))
  assert.equal(hp.hasFailed, false, '三次归零都在最后一帧（4000）之前，全部被否决')
  hp.applyResult(miss(4500))
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 4500)
})
