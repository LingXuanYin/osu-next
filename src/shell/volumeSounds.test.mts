// 44 段 E：E11 音量条的声音（官方 `Overlays/Volume/VolumeMeter.cs`，`pinned-b11b274d`）：
//   · 刻度音（`playTickSound`，`:290-302`）：显示音量取整后的整数变了才试响（`:262-264,284`，加载时那次 `IsLoaded` 为假不响）；
//     `Time.Current - sampleLastPlaybackTime <= 30` 不响（严格 `>` 才响，所以 30 ms 整也不响），时间戳在 `load` 里就记了一次（`:93`），所以刚加载的头 30 ms 静默；
//     音高 `0.99 + [0, 0.02) + displayVolume × 0.1`（`displayVolume` 是 0..1 的显示值），显示整数是 0 或 100 时再 −0.5（`:298-299`）；
//   · 悬停音（`:91`、`:418-422`）：取 button 样本集的悬停样本，在条的状态变成 Selected 时播，直接 `Play()`：没有音高随机、没有节流。

import test from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiSoundOutput } from '../audio/ui/uiSoundHub.ts'
import { VOLUME_TICK_DEBOUNCE_MS, VolumeMeterSounds, shouldPlayVolumeHover, volumeTickPitch } from './volumeSounds.ts'

function make(rngValue = 0.5) {
  const output: UiSoundOutput = {
    canPlay: () => true,
    play: (_req: ResolvedUiSound) => {},
    startLoop: (): UiLoopVoice => ({ setVolume: () => undefined, stop: () => undefined }),
  }
  const clock = { now: 5000 }
  return { hub: new UiSoundHub(output, () => clock.now, () => rngValue), clock }
}

const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9

test('常量：刻度音节流 30 ms（VolumeMeter.cs:292）', () => {
  assert.equal(VOLUME_TICK_DEBOUNCE_MS, 30)
})

test('音高 = 0.99 + [0, 0.02) + 显示音量 × 0.1（:295）', () => {
  assert.ok(close(volumeTickPitch(0.5, 50, () => 0), 0.99 + 0.05))
  assert.ok(close(volumeTickPitch(0.5, 50, () => 0.5), 0.99 + 0.01 + 0.05))
  assert.ok(close(volumeTickPitch(0.25, 25, () => 0.999), 0.99 + 0.999 * 0.02 + 0.025))
})

test('显示整数是 0 或 100 时再降 0.5（有意压低，到顶也一样，:298-299）；显示值 0.996 取整是 100 也降', () => {
  assert.ok(close(volumeTickPitch(0, 0, () => 0), 0.99 - 0.5))
  assert.ok(close(volumeTickPitch(1, 100, () => 0), 0.99 + 0.1 - 0.5))
  assert.ok(close(volumeTickPitch(0.996, 100, () => 0), 0.99 + 0.0996 - 0.5))
  assert.ok(close(volumeTickPitch(0.01, 1, () => 0), 0.99 + 0.001), '1 不降')
  assert.ok(close(volumeTickPitch(0.99, 99, () => 0), 0.99 + 0.099), '99 不降')
})

test('整数没变（同一个整数内的小数补间）不响；整数变了才响一次', () => {
  const { hub, clock } = make()
  const meter = new VolumeMeterSounds(hub, 0.5)
  clock.now += 100
  meter.onDisplay(0.5001)
  meter.onDisplay(0.504)
  assert.equal(hub.events().length, 0, '50.01、50.4 取整仍是 50')
  meter.onDisplay(0.51)
  assert.deepEqual(hub.events().map((e) => e.sample), ['notchTick'])
})

test('加载那次不响：初始值不触发；刚加载的头 30 ms 静默（时间戳在 load 里就记了，:93）', () => {
  const { hub, clock } = make()
  const meter = new VolumeMeterSounds(hub, 0.5)
  clock.now += 30
  meter.onDisplay(0.6)
  assert.equal(hub.events().length, 0, '距加载恰好 30 ms：<= 30 不响')
  clock.now += 1
  meter.onDisplay(0.7)
  assert.equal(hub.events().length, 1, '31 ms：响')
})

test('严格 > 30 ms：距上次真正播放 30 ms 整不响，31 ms 响；被吞的不更新时间戳；每个条各自一个时间戳', () => {
  const { hub, clock } = make()
  const a = new VolumeMeterSounds(hub, 0.5)
  const b = new VolumeMeterSounds(hub, 0.5)
  clock.now += 100
  a.onDisplay(0.51)
  clock.now += 30
  a.onDisplay(0.52)
  assert.equal(hub.events().length, 1, '30 ms 整：不响')
  b.onDisplay(0.51)
  assert.equal(hub.events().length, 2, '另一个条不受影响')
  clock.now += 1
  a.onDisplay(0.53)
  assert.equal(hub.events().length, 3, '距 a 上次真正播放 31 ms：响（被吞的 0.52 没有顺延时间戳）')
})

test('刻度音走 notchTick 样本，音量 1、不带声像；音高落在公式给的范围', () => {
  const { hub, clock } = make(0)
  const meter = new VolumeMeterSounds(hub, 0.5)
  clock.now += 100
  meter.onDisplay(0.6)
  const e = hub.events()[0]!
  assert.deepEqual([e.sample, e.volume, e.pan], ['notchTick', 1, 0])
  assert.ok(close(e.pitch, 0.99 + 0.06))
})

test('补间到 0 / 100：整数落在 0 或 100 的那一下音高降 0.5', () => {
  const { hub, clock } = make(0)
  const meter = new VolumeMeterSounds(hub, 0.02)
  clock.now += 100
  meter.onDisplay(0)
  assert.ok(close(hub.events()[0]!.pitch, 0.99 - 0.5))
  const top = new VolumeMeterSounds(hub, 0.98)
  clock.now += 100
  top.onDisplay(1)
  assert.ok(close(hub.events()[1]!.pitch, 0.99 + 0.1 - 0.5))
})

test('悬停音：条变成 Selected（选中的条换了）时响一次；选中没变不响；第一次出现（原来谁都没选中）响（VolumeMeter.cs:418-422、VolumeOverlay.cs:140-141）', () => {
  assert.equal(shouldPlayVolumeHover(null, 'master'), true)
  assert.equal(shouldPlayVolumeHover('master', 'master'), false)
  assert.equal(shouldPlayVolumeHover('master', 'music'), true)
  assert.equal(shouldPlayVolumeHover('music', 'effect'), true)
})

test('悬停音直接播 button 样本集的悬停样本：音高 1、没有节流、也不动全局悬停时间戳（官方 `hoverSample?.Play()`）', () => {
  const { hub } = make()
  const meter = new VolumeMeterSounds(hub, 0.5)
  meter.hover()
  meter.hover()
  assert.deepEqual(hub.events().map((e) => [e.sample, e.pitch]), [['hover:button', 1], ['hover:button', 1]])
  assert.equal(hub.hoverStamp.last, null)
})
