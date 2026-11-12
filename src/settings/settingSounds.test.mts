// 44 段 E：设置页 / 首次运行向导里控件的声音规则（rules.md C3、C4、C13、C14、C15）。官方（`pinned-b11b274d`）：
//   · 复选框 / 开关：`OsuCheckbox.cs:94-95,110-121`、`SwitchButton.cs:62-63,88-100`——只有**用户**改值才响，开 → `check-on`、关 → `check-off`，没有节流；整行有 `HoverSounds`（`:63`）；
//   · 滑条：`OsuSliderBar.cs:43,52-84`——用户改值才试响；距上次 `<= 30 ms` 不响（严格 `>` 才响）；值与上次响的值相同不响；
//     音高 `0.99 + [0, 0.02) + NormalizedValue × 0.2`，归一化值是 0 或 1 时再 −0.5；`RoundedSliderBar.cs:120,145`：滑条本体 `HoverClickSounds`，禁用时关；
//   · 外链按钮 `ExternalLinkButton.cs:41`、通用按钮 `OsuButton.cs:76,119`（`SettingsButtonV2` 等都是它）：悬停加点击。

import test from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiSoundOutput } from '../audio/ui/uiSoundHub.ts'
import { SLIDER_NOTCH_DEBOUNCE_MS, SliderNotchSounds, checkSample, notchPitch } from './settingSounds.ts'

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

test('常量：滑条刻度音节流 30 ms（OsuSliderBar.cs:66）', () => {
  assert.equal(SLIDER_NOTCH_DEBOUNCE_MS, 30)
})

test('复选框 / 开关：选中播开音、取消选中播关音（check-on / check-off）', () => {
  assert.equal(checkSample(true), 'checkOn')
  assert.equal(checkSample(false), 'checkOff')
})

test('滑条音高 = 0.99 + [0, 0.02) + 归一化值 × 0.2；0 与 1 时再降 0.5（OsuSliderBar.cs:77-81）', () => {
  assert.ok(close(notchPitch(0.5, () => 0), 0.99 + 0.1))
  assert.ok(close(notchPitch(0.5, () => 0.5), 0.99 + 0.01 + 0.1))
  assert.ok(close(notchPitch(0.25, () => 0.999), 0.99 + 0.999 * 0.02 + 0.05))
  assert.ok(close(notchPitch(0, () => 0), 0.99 - 0.5))
  assert.ok(close(notchPitch(1, () => 0), 0.99 + 0.2 - 0.5))
  assert.ok(close(notchPitch(0.999, () => 0), 0.99 + 0.1998), '只有恰好 0 或 1 才降')
})

test('用户改值触发一声刻度音（notchTick），音量 1、不带声像', () => {
  const { hub } = make(0)
  const slider = new SliderNotchSounds(hub, 'volume')
  slider.onUserChange(40, 0.4)
  const e = hub.events()[0]!
  assert.deepEqual([e.sample, e.volume, e.pan, e.tag], ['notchTick', 1, 0, 'volume'])
  assert.ok(close(e.pitch, 0.99 + 0.08))
})

test('距上次真正播放 <= 30 ms 不响，31 ms 响；被吞的那次不更新时间戳（先判时间再判值，OsuSliderBar.cs:66-75）', () => {
  const { hub, clock } = make()
  const slider = new SliderNotchSounds(hub, 's')
  slider.onUserChange(10, 0.1)
  clock.now += 30
  slider.onUserChange(11, 0.11)
  assert.equal(hub.events().length, 1, '30 ms 整：不响')
  clock.now += 1
  slider.onUserChange(12, 0.12)
  assert.equal(hub.events().length, 2, '距上次真正播放 31 ms：响')
})

test('值与上一次响的值相同不响（OsuSliderBar.cs:69-70）；值没响过的那次不记（被节流吞掉的值不算「上次的值」）', () => {
  const { hub, clock } = make()
  const slider = new SliderNotchSounds(hub, 's')
  slider.onUserChange(10, 0.1)
  clock.now += 100
  slider.onUserChange(10, 0.1)
  assert.equal(hub.events().length, 1, '同一个值')
  clock.now += 10
  slider.onUserChange(11, 0.11)
  assert.equal(hub.events().length, 2, '距上次真正播放 110 ms、值变了：响')
  clock.now += 10
  slider.onUserChange(12, 0.12)
  assert.equal(hub.events().length, 2, '12 在 10 ms 内被节流吞掉')
  clock.now += 30
  slider.onUserChange(12, 0.12)
  assert.equal(hub.events().length, 3, '被吞的 12 没有记成「上次的值」（上次响的是 11），所以 40 ms 后再来 12 仍然响')
})

test('官方 lastSampleValue 初值是 0：第一次就拖到 0 不响，拖到别的值响', () => {
  const a = make()
  new SliderNotchSounds(a.hub, 's').onUserChange(0, 0)
  assert.equal(a.hub.events().length, 0)
  const b = make()
  new SliderNotchSounds(b.hub, 's').onUserChange(5, 0.05)
  assert.equal(b.hub.events().length, 1)
})

test('每个滑条各自一个时间戳与上次的值', () => {
  const { hub } = make()
  new SliderNotchSounds(hub, 'a').onUserChange(10, 0.1)
  new SliderNotchSounds(hub, 'b').onUserChange(10, 0.1)
  assert.deepEqual(hub.events().map((e) => e.tag), ['a', 'b'])
})
