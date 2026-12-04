// #87 漫游电台控制器（`radio.ts`）：会话、点唱机、试听、下载都是假的，断言换台、缓冲转正、放完前进、失败自动跳过、离台与退出。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoamRadio, RADIO_FAILED_SKIP_MS, radioTrackId, type RadioDeps, type RadioDownloadView } from './radio.ts'
import type { JukeboxRadioBuffering, JukeboxRadioPort, JukeboxTrack } from '../shell/jukebox.ts'
import type { RoamCard, RoamDifficulty, RoamSet } from './types.ts'

function card(setId: number, lengthSec = 120): RoamCard {
  const diff: RoamDifficulty = { beatmapId: setId * 10, mode: 'osu', version: 'N', stars: 3, lengthSec, bpm: 120, keys: 0, circles: 1, sliders: 0, md5: '' }
  const set: RoamSet = {
    setId,
    title: `T${setId}`,
    titleUnicode: `T${setId}`,
    artist: 'A',
    artistUnicode: 'A',
    creator: 'C',
    status: 'ranked',
    year: 2020,
    tags: [],
    hasVideo: false,
    coverUrl: '',
    previewUrl: `https://b.ppy.sh/preview/${setId}.mp3`,
    difficulties: [diff],
  }
  return { set, diff } as RoamCard
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

function harness(initial: number[]) {
  let list = initial.map((id) => card(id))
  const sessionListeners = new Set<() => void>()
  const sourceListeners = new Set<() => void>()
  const fillerListeners = new Set<() => void>()
  const calls: string[] = []
  const available = new Set<number>()
  const downloads = new Map<number, RadioDownloadView>()
  const pins = new Set<number>()
  let port: JukeboxRadioPort | null = null
  let shown: { id: string; buffering: JukeboxRadioBuffering } | null = null
  let fillerOn: number | null = null
  let fillerPaused = false
  let fillerPos = 0
  const timers = new Map<number, () => void>()
  let timerSeq = 0
  let lastStart: number | null = null

  const advance = (beatmapId: number, why: string): void => {
    calls.push(`${why}:${beatmapId}`)
    list = list.filter((c) => c.diff.beatmapId !== beatmapId)
    for (const l of [...sessionListeners]) l()
  }
  const deps: RadioDeps = {
    session: {
      list: () => list,
      subscribe: (l) => (sessionListeners.add(l), () => void sessionListeners.delete(l)),
      skip: async (id) => advance(id, 'skip'),
      listen: async (id) => advance(id, 'listen'),
    },
    jukebox: {
      enterRadio: (p) => {
        port = p
        calls.push('enterRadio')
      },
      exitRadio: (o) => void calls.push(`exitRadio:${o.keepSounding}`),
      showRadio: (track, buffering) => {
        shown = { id: track.id, buffering }
      },
      playRadio: async (track: JukeboxTrack, start) => {
        shown = null // 同真的点唱机：起播清掉缓冲标记
        lastStart = typeof start === 'function' ? start() : start
        calls.push(`playRadio:${track.id}`)
        return true
      },
      pause: (byUser) => void calls.push(`pause:${byUser === true}`),
      ensurePlaying: () => void calls.push('ensurePlaying'),
    },
    filler: {
      start: (c) => {
        fillerOn = c.set.setId
        fillerPaused = false
        calls.push(`filler:${c.set.setId}`)
      },
      stop: () => {
        if (fillerOn !== null) calls.push('fillerStop')
        fillerOn = null
        for (const l of [...fillerListeners]) l() // 同真的试听播放器：停下时通知订阅者
      },
      pause: () => void (fillerPaused = true),
      resume: () => void (fillerPaused = false),
      sounding: () => fillerOn !== null && !fillerPaused,
      positionMs: (c) => (fillerOn === c.set.setId ? fillerPos : null),
      subscribe: (l) => (fillerListeners.add(l), () => void fillerListeners.delete(l)),
    },
    available: (id) => available.has(id),
    fullTrack: async (c) =>
      available.has(c.set.setId)
        ? { id: radioTrackId(c.set.setId), title: c.set.title, previewTime: 30_000, lengthMs: 120_000, load: () => Promise.reject(new Error('unused')) }
        : null,
    previewStartMs: (t) => t.previewTime,
    download: (id) => downloads.get(id) ?? null,
    subscribeSources: (l) => (sourceListeners.add(l), () => void sourceListeners.delete(l)),
    pin: (id) => void pins.add(id),
    unpin: (id) => void pins.delete(id),
    setTimeout: (fn) => {
      timers.set(++timerSeq, fn)
      return timerSeq
    },
    clearTimeout: (h) => void timers.delete(h as number),
  }
  const radio = createRoamRadio(deps)
  return {
    radio,
    calls,
    available,
    downloads,
    pins,
    port: () => port!,
    shown: () => shown,
    fillerOn: () => fillerOn,
    setFillerPos: (ms: number) => void (fillerPos = ms),
    lastStart: () => lastStart,
    sourcesChanged: () => {
      for (const l of [...sourceListeners]) l()
    },
    runTimers: () => {
      const fns = [...timers.values()]
      timers.clear()
      for (const fn of fns) fn()
    },
    pendingTimers: () => timers.size,
    list: () => list,
  }
}

test('在播的卡已在库或缓存里：上台即放完整曲目，钉住它', async () => {
  const h = harness([1, 2])
  h.available.add(1)
  h.radio.enter()
  await flush()
  assert.ok(h.calls.includes('enterRadio'))
  assert.ok(h.calls.includes(`playRadio:${radioTrackId(1)}`))
  assert.equal(h.lastStart(), 0)
  assert.equal(h.radio.state().phase, 'playing')
  assert.deepEqual([...h.pins], [1])
  assert.equal(h.fillerOn(), null)
})

test('还没下好（Q8）：试听顶着、点唱机显示缓冲进度；下好就接上完整曲目，从预览起点加试听已放的时长接着放，之后才停试听', async () => {
  const h = harness([1, 2])
  h.downloads.set(1, { phase: 'downloading', progress: 0.25 })
  h.radio.enter()
  await flush()
  assert.equal(h.radio.state().phase, 'buffering')
  assert.equal(h.fillerOn(), 1)
  assert.equal(h.shown()?.id, radioTrackId(1))
  assert.equal(h.shown()?.buffering.progress, 0.25)
  assert.equal(h.shown()?.buffering.sounding, true)

  h.downloads.set(1, { phase: 'downloading', progress: 0.6 })
  h.sourcesChanged()
  assert.equal(h.shown()?.buffering.progress, 0.6)

  h.setFillerPos(12_000)
  h.downloads.delete(1)
  h.available.add(1)
  h.sourcesChanged()
  await flush()
  assert.equal(h.lastStart(), 30_000 + 12_000)
  const play = h.calls.indexOf(`playRadio:${radioTrackId(1)}`)
  const stop = h.calls.lastIndexOf('fillerStop')
  assert.ok(play >= 0 && stop > play, '先建好完整曲目，再停试听（停了才放回，没有空档）')
  assert.equal(h.radio.state().phase, 'playing')
  assert.equal(h.shown(), null, '停试听时的通知没有把点唱机重新标回缓冲中')
})

test('缓冲中按暂停：试听停在原处；转正之后也停着（用户暂停）', async () => {
  const h = harness([1])
  h.radio.enter()
  await flush()
  h.port().onBufferingToggle()
  assert.equal(h.shown()?.buffering.sounding, false)
  h.available.add(1)
  h.sourcesChanged()
  await flush()
  assert.ok(h.calls.includes('pause:true'))
})

test('放完 = 听过：会话前进一格，下一张接着放', async () => {
  const h = harness([1, 2, 3])
  h.available.add(1)
  h.available.add(2)
  h.radio.enter()
  await flush()
  h.port().onEnded()
  await flush()
  assert.ok(h.calls.includes('listen:10'))
  assert.ok(h.calls.includes(`playRadio:${radioTrackId(2)}`))
  assert.deepEqual([...h.pins], [2], '钉子跟着在播的那张走')
})

test('点唱机的「下一首」在漫游台上 = 跳过在播的卡', async () => {
  const h = harness([1, 2])
  h.available.add(1)
  h.radio.enter()
  await flush()
  h.port().onNext()
  await flush()
  assert.ok(h.calls.includes('skip:10'))
  assert.equal(h.radio.state().beatmapId, 20)
})

test('换到要缓冲的卡：放过的完整曲目先让位（系统暂停），试听接上', async () => {
  const h = harness([1, 2])
  h.available.add(1)
  h.radio.enter()
  await flush()
  h.port().onNext()
  await flush()
  assert.ok(h.calls.includes('pause:false'))
  assert.equal(h.fillerOn(), 2)
})

test('下载失败：3 s 后自动跳过；连续失败超过上限就停下等玩家', async () => {
  const h = harness([1, 2, 3, 4, 5])
  for (const id of [1, 2, 3, 4]) h.downloads.set(id, { phase: 'failed', progress: null })
  h.radio.enter()
  await flush()
  assert.equal(h.radio.state().phase, 'failed')
  assert.equal(h.pendingTimers(), 1)
  assert.ok(RADIO_FAILED_SKIP_MS >= 1000)
  h.runTimers()
  await flush()
  assert.ok(h.calls.includes('skip:10'))
  h.runTimers()
  await flush()
  assert.ok(h.calls.includes('skip:20'))
  assert.equal(h.radio.state().beatmapId, 30)
  assert.equal(h.radio.state().phase, 'failed')
  assert.equal(h.pendingTimers(), 0, '第三次连续失败不再自动跳过')
})

test('离开漫游台（开局）：会话前进不换台、放完不前进；回来再对台', async () => {
  const h = harness([1, 2, 3])
  h.available.add(1)
  h.available.add(2)
  h.radio.enter()
  await flush()
  h.radio.setStage(false)
  h.port().onEnded() // 过渡屏期间那首放完：不动游标
  assert.ok(!h.calls.includes('listen:10'))
  // 结算推进了游标
  h.list().shift()
  h.radio.setStage(true)
  await flush()
  assert.ok(h.calls.includes(`playRadio:${radioTrackId(2)}`))
})

test('结算页上点唱机的「下一首」：换到在播的那张（后台跟会话），开局前收回', async () => {
  const h = harness([1, 2])
  h.available.add(1)
  h.available.add(2)
  h.radio.enter()
  await flush()
  h.radio.setStage(false)
  h.list().shift() // 结算推进了游标
  h.port().onNext()
  await flush()
  assert.ok(h.calls.includes(`playRadio:${radioTrackId(2)}`))
  assert.ok(!h.calls.includes('skip:20'), '结算页上的「下一首」不跳过新的在播卡')
  h.radio.suspend()
  h.port().onEnded()
  assert.ok(!h.calls.includes('listen:20'))
})

test('退出：点唱机出电台（主菜单让在响的那首放完），试听停掉，钉子松开，之后会话变化不再换台', async () => {
  const h = harness([1, 2])
  h.downloads.set(1, { phase: 'downloading', progress: 0.1 })
  h.radio.enter()
  await flush()
  h.radio.exit(true)
  assert.ok(h.calls.includes('exitRadio:true'))
  assert.equal(h.fillerOn(), null)
  assert.equal(h.pins.size, 0)
  assert.equal(h.radio.state().phase, 'off')
  const before = h.calls.length
  h.available.add(1)
  h.sourcesChanged()
  await flush()
  assert.equal(h.calls.length, before)
})

test('不在漫游台上时（开局、结算页）在播的那张下好了也不转正；回到漫游台才接上', async () => {
  const h = harness([1, 2])
  h.downloads.set(1, { phase: 'downloading', progress: 0.5 })
  h.radio.enter()
  await flush()
  h.radio.setStage(false)
  h.downloads.delete(1)
  h.available.add(1)
  h.sourcesChanged() // 结算页上导入落地
  await flush()
  assert.ok(!h.calls.includes(`playRadio:${radioTrackId(1)}`), '台下不起播')
  h.radio.setStage(true)
  await flush()
  assert.ok(h.calls.includes(`playRadio:${radioTrackId(1)}`))
})

test('离台时停掉的试听，回到漫游台还在缓冲就接着顶上', async () => {
  const h = harness([1, 2])
  h.downloads.set(1, { phase: 'downloading', progress: 0.5 })
  h.radio.enter()
  await flush()
  h.radio.setStage(false)
  assert.equal(h.fillerOn(), null)
  h.radio.setStage(true)
  await flush()
  assert.equal(h.fillerOn(), 1)
})
