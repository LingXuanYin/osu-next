// 卡片上的试听：同一时刻只响一个；开始时让点唱机让位（官方 `PreviewTrackManager`：开始新预览会停掉别的，`BeatmapListingOverlay.cs:134` 搜索开始时也停掉）。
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
  let yielded = 0
  const player = createPreviewPlayer({
    create: (url) => {
      const a = new FakeAudio()
      a.src = url
      made.push(a)
      return a
    },
    beforePlay: () => void yielded++,
    volume: () => volume,
  })
  return { player, made, yielded: () => yielded }
}

test('开始试听：让点唱机让位、按音量设置、状态记下是哪个集合', async () => {
  const { player, made, yielded } = setup(0.4)
  await player.toggle(1, 'https://example.test/p1.mp3')
  assert.equal(player.state().playing, 1)
  assert.equal(made[0]!.src, 'https://example.test/p1.mp3')
  assert.equal(made[0]!.volume, 0.4)
  assert.equal(yielded(), 1)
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
