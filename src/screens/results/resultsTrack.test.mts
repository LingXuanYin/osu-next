// 结算页继续放歌（#17 PR-1）：游玩音轨交接给结算页的状态机。注入假时钟与假定时器，断言：
//   接手（只接还在放的）→ 放着（给节拍读时间）→ 放完（读不到时间，也不切下一首：这里没有「下一首」的出口）→ 停（立刻不再报时间，淡出之后才真正销毁，只销毁一次）。
// 官方：通关流程不停游玩时钟（`Player.cs:383`、`:1024`、`:1085`），结算页允许全局音轨控制（`ResultsScreen.cs:46-47`），放完之后只有 `!beatmap.Disabled` 才切下一首
// （`MusicController.cs:544-547`），而结算页锁着选歌（`ResultsScreen.cs:44`），所以放完就停。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RESULTS_TRACK_FADE_FLOOR, RESULTS_TRACK_FADE_MS, ResultsTrack, type ResultsTrackClock } from './resultsTrack.ts'

function fakeClock(initialMs: number, durationMs: number): ResultsTrackClock & { log: string[]; now: number } {
  const log: string[] = []
  const clock = {
    log,
    now: initialMs,
    durationMs,
    isPlaying: true,
    currentRate: 1.5,
    getCurrentTimeMs() {
      return clock.now
    },
    pause() {
      clock.isPlaying = false
      log.push('pause')
    },
    resume(rate: number) {
      clock.isPlaying = true
      log.push(`resume:${rate}`)
    },
    setVolume(v: number) {
      log.push(`volume:${v}`)
    },
    dispose() {
      log.push('dispose')
    },
  }
  return clock
}

function fakeScheduler() {
  const pending: Array<{ at: number; fn: () => void }> = []
  let now = 0
  return {
    schedule(fn: () => void, ms: number) {
      const entry = { at: now + ms, fn }
      pending.push(entry)
      return () => {
        const i = pending.indexOf(entry)
        if (i >= 0) pending.splice(i, 1)
      }
    },
    advance(ms: number) {
      now += ms
      for (const e of pending.filter((p) => p.at <= now)) {
        pending.splice(pending.indexOf(e), 1)
        e.fn()
      }
    },
  }
}

test('接手：还在放的音轨接过来，状态 playing，节拍读到它的时间；不销毁它（交接不能有缺口）', () => {
  const s = fakeScheduler()
  const track = new ResultsTrack(s.schedule)
  const clock = fakeClock(120_000, 180_000)
  let released = 0
  assert.equal(track.adopt(clock, () => released++), true)
  assert.equal(track.state(), 'playing')
  assert.equal(track.trackTimeMs(), 120_000)
  clock.now = 121_000
  assert.equal(track.trackTimeMs(), 121_000)
  assert.deepEqual(clock.log, [])
  assert.equal(released, 0)
})

test('接手：游玩音轨在交接前已经放完，不接（返回假），调用方照旧销毁；状态仍是 idle', () => {
  const track = new ResultsTrack(fakeScheduler().schedule)
  const clock = fakeClock(181_000, 180_000)
  assert.equal(track.adopt(clock, () => assert.fail('不该接手')), false)
  assert.equal(track.state(), 'idle')
  assert.equal(track.trackTimeMs(), null)
  assert.deepEqual(clock.log, [])
})

test('放完：时间到音轨末尾后状态 ended、读不到时间（节拍退回静息）；它不会自己换歌，也不销毁，直到离开结算页', () => {
  const track = new ResultsTrack(fakeScheduler().schedule)
  const clock = fakeClock(100_000, 180_000)
  track.adopt(clock, () => {})
  clock.now = 180_000
  assert.equal(track.state(), 'ended')
  assert.equal(track.trackTimeMs(), null)
  clock.now = 400_000
  assert.equal(track.state(), 'ended')
  assert.deepEqual(clock.log, [])
})

test('停：同步不再报时间；音量先降到接近 0，淡出时长之后才销毁，只销毁一次，释放回调只调一次；重复停是空操作', () => {
  const s = fakeScheduler()
  const track = new ResultsTrack(s.schedule)
  const clock = fakeClock(10_000, 180_000)
  let released = 0
  track.adopt(clock, () => released++)
  track.stop()
  assert.equal(track.state(), 'idle')
  assert.equal(track.trackTimeMs(), null)
  assert.deepEqual(clock.log, [`volume:${RESULTS_TRACK_FADE_FLOOR}`])
  s.advance(RESULTS_TRACK_FADE_MS - 1)
  assert.deepEqual(clock.log, [`volume:${RESULTS_TRACK_FADE_FLOOR}`])
  s.advance(1)
  assert.deepEqual(clock.log, [`volume:${RESULTS_TRACK_FADE_FLOOR}`, 'dispose'])
  assert.equal(released, 1)
  track.stop()
  s.advance(10_000)
  assert.equal(released, 1)
  assert.equal(clock.log.filter((l) => l === 'dispose').length, 1)
})

test('停：放完之后再停也走同一条路（淡出、销毁）；没有音轨时停是空操作', () => {
  const s = fakeScheduler()
  const track = new ResultsTrack(s.schedule)
  track.stop()
  const clock = fakeClock(179_000, 180_000)
  track.adopt(clock, () => {})
  clock.now = 190_000
  track.stop()
  s.advance(RESULTS_TRACK_FADE_MS)
  assert.deepEqual(clock.log, [`volume:${RESULTS_TRACK_FADE_FLOOR}`, 'dispose'])
})

test('再接手：上一条还在放就先停掉它（任一时刻只有一条结算音轨），新的接上；淡出中的旧条照常销毁', () => {
  const s = fakeScheduler()
  const track = new ResultsTrack(s.schedule)
  const a = fakeClock(1000, 180_000)
  const b = fakeClock(2000, 180_000)
  track.adopt(a, () => {})
  assert.equal(track.adopt(b, () => {}), true)
  assert.equal(track.trackTimeMs(), 2000)
  s.advance(RESULTS_TRACK_FADE_MS)
  assert.deepEqual(a.log, [`volume:${RESULTS_TRACK_FADE_FLOOR}`, 'dispose'])
  assert.deepEqual(b.log, [])
})

test('暂停与继续（用户在工具栏 / Now Playing / 热键上操作）：暂停后不出声、节拍读不到时间、订阅者收到变化；继续按原速率从暂停处接着放；放完的不动', () => {
  const track = new ResultsTrack(fakeScheduler().schedule)
  const clock = fakeClock(10_000, 180_000)
  let changes = 0
  track.subscribe(() => changes++)
  track.adopt(clock, () => {})
  assert.equal(changes, 1)
  assert.equal(track.isPlaying(), true)
  track.pause()
  assert.equal(track.isPlaying(), false)
  assert.equal(track.active(), true, '暂停的仍是手里的那条')
  assert.equal(track.trackTimeMs(), null, '暂停时节拍退回静息')
  assert.equal(track.timeMs(), 10_000)
  assert.equal(changes, 2)
  track.pause() // 已经暂停：空操作，不重复通知
  assert.equal(changes, 2)
  track.resume()
  assert.deepEqual(clock.log, ['pause', 'resume:1.5'])
  assert.equal(track.isPlaying(), true)
  assert.equal(track.trackTimeMs(), 10_000)
  assert.equal(changes, 3)
  clock.now = 180_001
  track.pause() // 放完之后 isPlaying 仍为真（时钟没停），但状态是 ended：继续是空操作
  track.resume()
  assert.equal(track.isPlaying(), false)
})

test('停：通知订阅者（点唱机据此收回「外部音轨」）；停完 active 为假', () => {
  const s = fakeScheduler()
  const track = new ResultsTrack(s.schedule)
  const seen: boolean[] = []
  track.subscribe(() => seen.push(track.active()))
  track.adopt(fakeClock(1000, 180_000), () => {})
  track.stop()
  track.stop()
  assert.deepEqual(seen, [true, false])
})

test('自然放完：按剩余时长排定时，到点通知 onEnded 与订阅者；暂停取消、继续按新的剩余重排；停之后不再通知', () => {
  const s = fakeScheduler()
  const track = new ResultsTrack(s.schedule)
  const clock = fakeClock(100_000, 110_000)
  let ended = 0
  track.onEnded(() => ended++)
  track.adopt(clock, () => {})
  s.advance(5000)
  assert.equal(ended, 0, '还没到')
  track.pause()
  clock.now = 110_000
  s.advance(60_000)
  assert.equal(ended, 0, '暂停时不会放完')
  clock.now = 105_000
  track.resume() // 速率 1.5：剩余 5000 谱面毫秒 ≈ 3334 ms
  clock.now = 110_000
  s.advance(3400)
  assert.equal(ended, 1)
  assert.equal(track.isPlaying(), false)
  const stopped = new ResultsTrack(s.schedule)
  let endedAfterStop = 0
  stopped.onEnded(() => endedAfterStop++)
  const c2 = fakeClock(100_000, 110_000)
  stopped.adopt(c2, () => {})
  stopped.stop()
  c2.now = 110_000
  s.advance(60_000)
  assert.equal(endedAfterStop, 0)
})
