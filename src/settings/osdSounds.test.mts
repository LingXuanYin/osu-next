// 44 段 E：E11 设置变更提示条的声音（官方 `TrackedSettingToast.cs:93-131`，`pinned-b11b274d`）。
//   · `bool` 设置 `optionCount = 1`，开 → `osd-on`、关 → `osd-off`（`:66-71,108-114`）；
//   · 枚举设置按序号播 `osd-change`，音高 `1 + selected / (count − 1) × 0.25`（`:119`）；
//   · 既不是 bool 也不是枚举（滑条等，`optionCount = 0`）走 else 分支，`selectedOption = −1`：音高 `1 + (−1) / (0 − 1) × 0.25 = 1.25`；
//   · 与悬停音共用 `LastHoverSoundPlaybackTime`，`>=` 20 ms，播后才更新时间戳（`:104,117`）；
//   · 音乐热键的提示（`MusicActionToast : Toast`）不是 `TrackedSettingToast`，没有声音。

import test from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiSoundOutput } from '../audio/ui/uiSoundHub.ts'
import { osdSoundFor, playOsdSound } from './osdSounds.ts'
import type { OsdToast } from './osd.ts'

const toast = (lights: readonly boolean[], extra: Partial<OsdToast> = {}): OsdToast => ({ description: 'x', value: 'y', shortcut: '', lights, ...extra })

function make() {
  const output: UiSoundOutput = {
    canPlay: () => true,
    play: (_req: ResolvedUiSound) => {},
    startLoop: (): UiLoopVoice => ({ setVolume: () => undefined, stop: () => undefined }),
  }
  const clock = { now: 1000 }
  return { hub: new UiSoundHub(output, () => clock.now, () => 0.5), clock }
}

test('bool：亮 → 开音，灭 → 关音，音高 1', () => {
  assert.deepEqual(osdSoundFor(toast([true])), { sample: 'osdOn', pitch: 1 })
  assert.deepEqual(osdSoundFor(toast([false])), { sample: 'osdOff', pitch: 1 })
})

test('枚举：改值音，音高 = 1 + 序号 / (选项数 − 1) × 0.25（三个选项取 0、1、2 → 1、1.125、1.25）', () => {
  assert.deepEqual(osdSoundFor(toast([true, false, false])), { sample: 'osdChange', pitch: 1 })
  assert.deepEqual(osdSoundFor(toast([false, true, false])), { sample: 'osdChange', pitch: 1.125 })
  assert.deepEqual(osdSoundFor(toast([false, false, true])), { sample: 'osdChange', pitch: 1.25 })
  assert.deepEqual(osdSoundFor(toast([false, false, false, false, true])), { sample: 'osdChange', pitch: 1.25 })
  assert.deepEqual(osdSoundFor(toast([false, true, false, false, false])), { sample: 'osdChange', pitch: 1.0625 })
})

test('没有灯（滑条等，optionCount = 0）：官方 selectedOption = −1，音高 1 + (−1)/(0 − 1) × 0.25 = 1.25', () => {
  assert.deepEqual(osdSoundFor(toast([])), { sample: 'osdChange', pitch: 1.25 })
})

test('触发：每条提示响一次，不带声像；与悬停共用全局时间戳，>= 20 ms 才响，被吞的不更新时间戳', () => {
  const { hub, clock } = make()
  playOsdSound(hub, toast([true]))
  assert.deepEqual(hub.events().map((e) => [e.sample, e.pitch, e.pan, e.volume]), [['osdOn', 1, 0, 1]])
  clock.now += 19
  playOsdSound(hub, toast([false]))
  assert.equal(hub.events().length, 1, '19 ms：被吞')
  clock.now += 1
  playOsdSound(hub, toast([false]))
  assert.equal(hub.events().length, 2, '距上次真正播放 20 ms：响（官方 >=）')
  assert.equal(hub.hoverStamp.last, 1020)
})

test('悬停音占用了全局时间戳时，提示条在 20 ms 内不响；反过来提示条之后 20 ms 内的悬停也不响', () => {
  const { hub, clock } = make()
  hub.playHover('default', { buttonsPressed: false, enabled: true })
  clock.now += 10
  playOsdSound(hub, toast([true]))
  assert.deepEqual(hub.events().map((e) => e.sample), ['hover:default'])
  clock.now += 10
  playOsdSound(hub, toast([true]))
  assert.deepEqual(hub.events().map((e) => e.sample), ['hover:default', 'osdOn'])
  clock.now += 10
  hub.playHover('default', { buttonsPressed: false, enabled: true })
  assert.equal(hub.events().length, 2)
})

test('音乐热键的提示（silent）无声，也不占用时间戳', () => {
  const { hub } = make()
  playOsdSound(hub, toast([], { silent: true }))
  assert.equal(hub.events().length, 0)
  assert.equal(hub.hoverStamp.last, null)
})

test('提示条只播它自己的开 / 关 / 改值音：通知弹出样本与关闭样本一个都没有（TrackedSettingToast 不是 Notification，E10）', () => {
  const { hub, clock } = make()
  for (const lights of [[true], [false], [true, false, false], []]) {
    playOsdSound(hub, toast(lights))
    clock.now += 100
  }
  for (const e of hub.events()) assert.ok(['osdOn', 'osdOff', 'osdChange'].includes(e.sample), e.sample)
})
