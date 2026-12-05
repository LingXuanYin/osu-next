// 卡片上的试听：同一时刻只响一个；一次试听占用音频直到它结束（官方 `PreviewTrackManager.cs:47-63`：开始新预览会停掉别的；`BeatmapListingOverlay.cs:149` 搜索开始时也停掉）。
// 占用 / 放回的次数在这里断言；点唱机怎样让位、怎样还原是 `jukebox.test.mts` 的「#73」那一组。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createPreviewPlayer, type PreviewAudio } from './previewPlayer.ts'

class FakeAudio implements PreviewAudio {
  src = ''
  volume = 1
  currentTime = 0
  paused = true
  playResult: Promise<void> = Promise.resolve()
  private listeners = new Map<string, Set<() => void>>()
  play(): Promise<void> {
    this.paused = false
    return this.playResult
  }
  pause(): void {
    this.paused = true
  }
  addEventListener(type: string, fn: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(fn)
  }
  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn)
  }
  emit(type: string): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn()
  }
}

function setup(volume = 0.5) {
  const made: FakeAudio[] = []
  const events: string[] = []
  const player = createPreviewPlayer({
    create: (url) => {
      const a = new FakeAudio()
      a.src = url
      made.push(a)
      return a
    },
    acquire: () => void events.push('acquire'),
    release: () => void events.push('release'),
    volume: () => volume,
  })
  return { player, made, events }
}

test('开始试听：占用音频（点唱机让位）、按音量设置、状态记下是哪个集合', async () => {
  const { player, made, events } = setup(0.4)
  await player.toggle(1, 'https://example.test/p1.mp3')
  assert.equal(player.state().playing, 1)
  assert.equal(made[0]!.src, 'https://example.test/p1.mp3')
  assert.equal(made[0]!.volume, 0.4)
  assert.deepEqual(events, ['acquire'])
})

test('再点同一个停掉；点另一个先停前一个', async () => {
  const { player, made } = setup()
  await player.toggle(1, 'a')
  await player.toggle(2, 'b')
  assert.equal(made[0]!.paused, true)
  assert.equal(player.state().playing, 2)
  await player.toggle(2, 'b')
  assert.equal(made[1]!.paused, true)
  assert.equal(player.state().playing, null)
})

test('放完（ended）自动回到空闲', async () => {
  const { player, made } = setup()
  await player.toggle(1, 'a')
  made[0]!.emit('ended')
  assert.equal(player.state().playing, null)
})

test('播放失败（地址不可用、被浏览器拒绝）：回到空闲并记下失败的集合，下一次试听清掉', async () => {
  const { player, made } = setup()
  const original = FakeAudio.prototype.play
  FakeAudio.prototype.play = function () {
    return Promise.reject(new Error('NotSupportedError'))
  }
  try {
    await player.toggle(1, 'bad')
  } finally {
    FakeAudio.prototype.play = original
  }
  assert.deepEqual(player.state(), { playing: null, failed: 1 })
  await player.toggle(2, 'ok')
  assert.deepEqual(player.state(), { playing: 2, failed: null })
  assert.equal(made.length, 2)
})

test('stop() 停掉当前并通知订阅者；订阅者能退订', async () => {
  const { player } = setup()
  const seen: (number | null)[] = []
  const off = player.subscribe((s) => seen.push(s.playing))
  await player.toggle(1, 'a')
  player.stop()
  off()
  await player.toggle(2, 'b')
  assert.deepEqual(seen, [1, null])
})

// ---- #73：占用 / 放回的状态转移（谁在什么时候占、什么时候放） ----

test('#73 从一条换到另一条：只占一次、中间不放回（官方 `:57-58`：只有当前这条自己停下才还原），停下时放回一次', async () => {
  const { player, events } = setup()
  await player.toggle(1, 'a')
  await player.toggle(2, 'b')
  assert.deepEqual(events, ['acquire'], 'A 换 B：没有 release，也没有第二次 acquire')
  await player.toggle(2, 'b') // 再点同一个：停止
  assert.deepEqual(events, ['acquire', 'release'])
})

test('#73 stop()（浮层关闭、新搜索、换屏、进入游玩都走它）放回一次；没在试听时是空操作；重复 stop() 不重复放回', async () => {
  const { player, events } = setup()
  player.stop()
  assert.deepEqual(events, [], '空闲时 stop() 不放回')
  await player.toggle(1, 'a')
  player.stop()
  player.stop()
  assert.deepEqual(events, ['acquire', 'release'])
})

test('#73 放完（ended）放回', async () => {
  const { player, made, events } = setup()
  await player.toggle(1, 'a')
  made[0]!.emit('ended')
  assert.deepEqual(events, ['acquire', 'release'])
})

test('#73 error 事件放回，并记下失败的集合', async () => {
  const { player, made, events } = setup()
  await player.toggle(1, 'a')
  made[0]!.emit('error')
  assert.deepEqual(events, ['acquire', 'release'])
  assert.equal(player.state().failed, 1)
})

test('#73 play() 被拒绝（自动播放被拦、地址不可用）放回：音乐不会因为一次没响起来的试听一直停着', async () => {
  const { player, events } = setup()
  const original = FakeAudio.prototype.play
  FakeAudio.prototype.play = function () {
    return Promise.reject(new Error('NotAllowedError'))
  }
  try {
    await player.toggle(1, 'bad')
  } finally {
    FakeAudio.prototype.play = original
  }
  assert.deepEqual(events, ['acquire', 'release'])
})

test('#73 被替换掉的旧元素迟到的 ended / error 不放回新一条的占用', async () => {
  const { player, made, events } = setup()
  await player.toggle(1, 'a')
  await player.toggle(2, 'b')
  made[0]!.emit('ended')
  made[0]!.emit('error')
  assert.deepEqual(events, ['acquire'])
  assert.equal(player.state().playing, 2)
})

test('#73 停掉之后再开始新的一次试听：重新占用、再放回', async () => {
  const { player, events } = setup()
  await player.toggle(1, 'a')
  player.stop()
  await player.toggle(2, 'b')
  player.stop()
  assert.deepEqual(events, ['acquire', 'release', 'acquire', 'release'])
})

test('#73 deps.create() 抛错：从空闲来的不占用也不放回，记下失败；A 换 B 时 B 建不出来则放回 A 留下的占用', async () => {
  const events: string[] = []
  let throwOnCreate = false
  const made: FakeAudio[] = []
  const player = createPreviewPlayer({
    create: (url) => {
      if (throwOnCreate) throw new Error('boom')
      const a = new FakeAudio()
      a.src = url
      made.push(a)
      return a
    },
    acquire: () => void events.push('acquire'),
    release: () => void events.push('release'),
    volume: () => 1,
  })
  const originalError = console.error
  console.error = () => {}
  try {
    throwOnCreate = true
    await player.toggle(1, 'a')
    assert.deepEqual(events, [], '空闲状态下建不出元素：从没占过，不放回')
    assert.deepEqual(player.state(), { playing: null, failed: 1 })

    throwOnCreate = false
    await player.toggle(2, 'b')
    assert.deepEqual(events, ['acquire'])
    throwOnCreate = true
    await player.toggle(3, 'c')
    assert.deepEqual(events, ['acquire', 'release'], 'A 换 B 失败：A 已停，占用必须放回，音乐不能一直让着')
    assert.deepEqual(player.state(), { playing: null, failed: 3 })
    assert.equal(made[0]!.paused, true)
  } finally {
    console.error = originalError
  }
})

test('#87 PR-C position()：在试听时给出集合、放到的秒数与总长（元数据没到为 null）；没在试听时 null', async () => {
  const { player, made } = setup()
  assert.equal(player.position(), null)
  await player.toggle(7, 'a')
  made[0]!.currentTime = 12.5
  assert.deepEqual(player.position(), { setId: 7, time: 12.5, duration: null })
  Object.defineProperty(made[0]!, 'duration', { value: 30 })
  assert.deepEqual(player.position(), { setId: 7, time: 12.5, duration: 30 })
  player.stop()
  assert.equal(player.position(), null)
})

test('#87 循环试听（漫游电台缓冲时，Q8）：元素设成循环；pause / resume 不放回占用；sounding 跟着元素', async () => {
  const { player, made, events } = setup()
  await player.toggle(7, 'https://b.ppy.sh/preview/7.mp3', { loop: true })
  const el = made[0]! as FakeAudio & { loop?: boolean }
  assert.equal(el.loop, true)
  assert.equal(player.sounding(), true)
  player.pause()
  assert.equal(player.sounding(), false)
  assert.equal(player.state().playing, 7, '暂停的循环试听仍是在试听的那一条')
  player.resume()
  await Promise.resolve()
  assert.equal(player.sounding(), true)
  assert.deepEqual(events, ['acquire'], '暂停 / 接着放都不放回占用')
  await player.toggle(8, 'https://b.ppy.sh/preview/8.mp3')
  assert.notEqual((made[1]! as FakeAudio & { loop?: boolean }).loop, true, '普通试听不循环')
})

test('#120 fadeOut：音量在给定时长里线性降到 0，然后停下、放回（同 stop）；中途换成别的试听就不再动新的那一条', async () => {
  let t = 0
  const timers: (() => void)[] = []
  const made: FakeAudio[] = []
  const events: string[] = []
  const player = createPreviewPlayer({
    create: () => {
      const a = new FakeAudio()
      made.push(a)
      return a
    },
    acquire: () => void events.push('acquire'),
    release: () => void events.push('release'),
    volume: () => 0.8,
    now: () => t,
    schedule: (fn) => void timers.push(fn),
  })
  await player.toggle(1, 'u1')
  player.fadeOut(200)
  assert.equal(player.state().playing, 1, '淡出期间还在放')
  t = 100
  timers.shift()!()
  assert.ok(Math.abs(made[0]!.volume - 0.4) < 1e-9, `一半时长、一半音量：${made[0]!.volume}`)
  t = 200
  timers.shift()!()
  assert.equal(made[0]!.volume, 0)
  assert.equal(player.state().playing, null)
  assert.equal(made[0]!.paused, true)
  assert.deepEqual(events, ['acquire', 'release'])

  await player.toggle(2, 'u2')
  player.fadeOut(200)
  await player.toggle(3, 'u3') // 淡出途中换了一条
  t = 1000
  while (timers.length > 0) timers.shift()!()
  assert.equal(player.state().playing, 3)
  assert.equal(made.at(-1)!.volume, 0.8, '新的那一条音量不动')
})

test('#120 fadeOut：没在试听是空操作；时长 0 立即停', async () => {
  const { player, events } = setup()
  player.fadeOut(200)
  assert.deepEqual(events, [])
  await player.toggle(1, 'u1')
  player.fadeOut(0)
  assert.equal(player.state().playing, null)
})
