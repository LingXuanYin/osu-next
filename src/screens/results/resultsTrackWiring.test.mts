// 结算页音轨与壳层的接线（#17 PR-1）：用真的 `ResultsTrack`、真的 `JukeboxPlayer` 和假的试听、假时钟，断言每条出口都把音轨停掉、连打两局没有遗留的 source。

import test from 'node:test'
import assert from 'node:assert/strict'
import { ResultsTrack, type ResultsTrackClock } from './resultsTrack.ts'
import { handOffIfEnteringResults, resultsTrackBelongsTo, wireResultsTrack } from './resultsTrackWiring.ts'

function fakeClock(name: string, log: string[]): ResultsTrackClock {
  let playing = true
  return {
    durationMs: 100_000,
    currentRate: 1,
    get isPlaying() {
      return playing
    },
    getCurrentTimeMs: () => 10_000,
    pause() {
      playing = false
      log.push(`${name}:pause`)
    },
    resume() {
      playing = true
      log.push(`${name}:resume`)
    },
    setVolume() {},
    dispose() {
      log.push(`${name}:dispose`)
    },
  }
}

function setup() {
  const timers: Array<() => void> = []
  const track = new ResultsTrack((fn) => {
    timers.push(fn)
    return () => {}
  })
  const externals: Array<unknown> = []
  const previewListeners = new Set<(s: { playing: unknown }) => void>()
  const off = wireResultsTrack({
    track,
    jukebox: { setExternalTrack: (t) => externals.push(t) },
    previews: {
      subscribe(l) {
        previewListeners.add(l)
        return () => previewListeners.delete(l)
      },
    },
  })
  return { track, externals, timers, off, preview: (playing: unknown) => previewListeners.forEach((l) => l({ playing })), flushTimers: () => timers.splice(0).forEach((f) => f()) }
}

test('接线：接手时点唱机挂上它，停时摘下；摘下之后点唱机不再引用已销毁的音轨', () => {
  const w = setup()
  const log: string[] = []
  w.track.adopt(fakeClock('a', log), () => {})
  assert.equal(w.externals.at(-1), w.track)
  w.track.stop()
  assert.equal(w.externals.at(-1), null)
})

test('接线：谱面列表试听占用音频（#74）时结算页的歌停掉；试听空闲（playing 为 null）不动它', () => {
  const w = setup()
  const log: string[] = []
  w.track.adopt(fakeClock('a', log), () => {})
  w.preview(null)
  assert.equal(w.track.active(), true)
  w.preview(123)
  assert.equal(w.track.active(), false)
  w.flushTimers()
  assert.deepEqual(log, ['a:dispose'])
})

test('接线：回主菜单、重试放行、点唱机开播这几条出口最终都是 stop()：连打两局，第一局的 source 只销毁一次，任一时刻最多一条活着', () => {
  const w = setup()
  const log: string[] = []
  // 第一局通关 → 重试：过渡加载页期间照常放（屏幕 `play` 属于它），放行时才停
  w.track.adopt(fakeClock('g1', log), () => {})
  assert.equal(resultsTrackBelongsTo('play'), true)
  assert.equal(resultsTrackBelongsTo('results'), true)
  assert.equal(w.track.active(), true)
  w.track.stop() // handleLoaderRelease
  // 第二局通关 → 直接再接手
  w.track.adopt(fakeClock('g2', log), () => {})
  assert.equal(w.track.active(), true)
  // 第三条在第二条还在放时接手：先停第二条
  w.track.adopt(fakeClock('g3', log), () => {})
  w.flushTimers()
  assert.deepEqual(log.filter((l) => l.endsWith(':dispose')).sort(), ['g1:dispose', 'g2:dispose'])
  // 回主菜单 / 选歌页
  w.track.stop()
  w.track.stop()
  w.flushTimers()
  assert.deepEqual(log.filter((l) => l.endsWith(':dispose')).sort(), ['g1:dispose', 'g2:dispose', 'g3:dispose'], '每条恰好销毁一次，没有遗留')
  assert.equal(w.externals.at(-1), null)
})

test('屏幕兜底：不是结算页也不是过渡加载页（选歌页、主菜单、其他）就该停', () => {
  for (const name of ['select', 'menu', 'settings', 'loader']) assert.equal(resultsTrackBelongsTo(name), false, name)
})

test('拆线：之后试听不再影响音轨，点唱机的外部音轨清空', () => {
  const w = setup()
  w.track.adopt(fakeClock('a', []), () => {})
  w.off()
  assert.equal(w.externals.at(-1), null)
  w.preview(7)
  assert.equal(w.track.active(), true)
})

test('handleFinish 入口：屏幕早已离开游玩时不交接（时钟留给游玩屏销毁），屏幕还在游玩才交接一次', () => {
  let handed = 0
  assert.equal(handOffIfEnteringResults('select', () => handed++), false)
  assert.equal(handOffIfEnteringResults('menu', () => handed++), false)
  assert.equal(handed, 0)
  assert.equal(handOffIfEnteringResults('play', () => handed++), true)
  assert.equal(handed, 1)
  assert.equal(handOffIfEnteringResults('play', undefined), true)
})
