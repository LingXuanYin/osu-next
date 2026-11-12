// 44 段 B：选歌页界面音效的规则（触发条件、音高 / 音量 / 声像公式、节流）。
// 期望值都是官方 `.cs` 里的常量与公式的字面值（出处逐行见 `.scratch/rebuild/lane-reports-2026-10-01/44-evidence/segB/rules-segB.md`），
// 不重算被测公式。输出端用假的，只看被要求播放的触发记录，不测音质。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiSoundOutput } from '../audio/ui/uiSoundHub.ts'
import {
  activationSample,
  createSongSelectSounds,
  modColumnSound,
  notchPitch,
  panelCountBetween,
  pickModToggle,
  spinPitch,
  swishDelayMs,
  swishSound,
} from './songSelectSounds.ts'

class FakeOutput implements UiSoundOutput {
  played: ResolvedUiSound[] = []
  canPlay(): boolean {
    return true
  }
  play(req: ResolvedUiSound): void {
    this.played.push(req)
  }
  startLoop(): UiLoopVoice {
    return { setVolume: () => {}, stop: () => {} }
  }
}

function make(rngValue = 0.5) {
  const clock = { now: 1000 }
  const hub = new UiSoundHub(new FakeOutput(), () => clock.now, () => rngValue)
  const sounds = createSongSelectSounds(hub)
  const plays = (sample?: string) => hub.events().filter((e) => e.kind === 'play' && (sample === undefined || e.sample === sample))
  return { hub, sounds, clock, plays }
}

// ---- E1 随机的转盘声（`BeatmapCarousel.cs:1153-1166`）--------------------------------------------------------

test('E1 spinPitch：1 + clamp(距离 / 200, 0, 1)——0、1、100、200 与 ≥ 200 的钳位', () => {
  assert.equal(spinPitch(0), 1)
  assert.equal(spinPitch(1), 1.005)
  assert.equal(spinPitch(100), 1.5)
  assert.equal(spinPitch(200), 2)
  assert.equal(spinPitch(201), 2)
  assert.equal(spinPitch(5000), 2)
})

test('E1 panelCountBetween：ceil(|ΔY| / 集合面板高度)（`:1153`）', () => {
  assert.equal(panelCountBetween(100, 100, 72), 0)
  assert.equal(panelCountBetween(0, 1, 72), 1)
  assert.equal(panelCountBetween(0, 72, 72), 1)
  assert.equal(panelCountBetween(72, 0, 72), 1)
  assert.equal(panelCountBetween(0, 144, 72), 2)
  assert.equal(panelCountBetween(0, 145, 72), 3)
})

test('E1 randomSpin：先转盘声（音高按距离）再选中声（音高 1），各一条', () => {
  const { sounds, plays } = make()
  sounds.randomSpin(100)
  const all = plays()
  assert.equal(all.length, 2)
  assert.equal(all[0]!.sample, 'carouselSpin')
  assert.equal(all[0]!.pitch, 1.5)
  assert.equal(all[1]!.sample, 'carouselRandom')
  assert.equal(all[1]!.pitch, 1)
})

// ---- E2 随机失败（`SongSelect.cs:364-375`）---------------------------------------------------------------------

test('E2 randomError：错误音一条', () => {
  const { sounds, plays } = make()
  sounds.randomError()
  assert.equal(plays().length, 1)
  assert.equal(plays()[0]!.sample, 'error')
})

// ---- E3 轮播激活音（`BeatmapCarousel.cs:726-747`，官方实际不节流）----------------------------------------------

test('E3 activationSample：分组标题 select-group、集合面板 select-expand、难度面板 select-difficulty', () => {
  assert.equal(activationSample('group'), 'carouselGroup')
  assert.equal(activationSample('set'), 'carouselExpand')
  assert.equal(activationSample('beatmap'), 'carouselDifficulty')
  assert.equal(activationSample('standalone'), 'carouselDifficulty')
})

test('E3 activation：同一时刻连续激活两次各响一次（不节流）；三种面板各用各的样本', () => {
  const { sounds, plays } = make()
  sounds.activation('set')
  sounds.activation('set')
  assert.equal(plays('carouselExpand').length, 2)
  sounds.activation('group')
  sounds.activation('beatmap')
  sounds.activation('standalone')
  assert.equal(plays('carouselGroup').length, 1)
  assert.equal(plays('carouselDifficulty').length, 2)
})

// ---- E4 键盘遍历音（`Carousel.cs:807-823`）--------------------------------------------------------------------

test('E4 traversal：20 ms 内重复只响一次；恰好 20 ms 再响（>=）；与激活音互不占用时间戳', () => {
  const { sounds, clock, plays } = make()
  sounds.traversal()
  clock.now += 19
  sounds.traversal()
  assert.equal(plays('carouselDifficulty').length, 1)
  clock.now += 1 // 距第一次共 20 ms
  sounds.traversal()
  assert.equal(plays('carouselDifficulty').length, 2)
  // 激活音不更新遍历的时间戳：遍历刚响过，立刻激活一个难度照样响，不影响下一次遍历的判定
  clock.now += 5
  sounds.activation('beatmap')
  assert.equal(plays('carouselDifficulty').length, 3)
  clock.now += 15 // 距上一次遍历音 20 ms
  sounds.traversal()
  assert.equal(plays('carouselDifficulty').length, 4)
})

// ---- E13 开始游玩确认音（`SoloSongSelect.cs:125`）-------------------------------------------------------------

test('E13 confirmSelection：一条', () => {
  const { sounds, plays } = make()
  sounds.confirmSelection()
  assert.equal(plays().length, 1)
  assert.equal(plays()[0]!.sample, 'confirmSelection')
})

// ---- E17 详情标签切换音（`BeatmapDetailsArea.WedgeSelector.cs:121`）-------------------------------------------

test('E17 tabSelect：选中音一条（样本集 tab 的点击样本，音高 1）', () => {
  const { sounds, plays } = make()
  sounds.tabSelect()
  assert.equal(plays().length, 1)
  assert.equal(plays()[0]!.sample, 'select:tab')
  assert.equal(plays()[0]!.pitch, 1)
})

// ---- E14 mod 开关音（`ModSelectPanel.cs:197-216`）-------------------------------------------------------------

test('E14 pickModToggle：提示的那个优先；没有提示取显示顺序里第一个变化的；没变化 null', () => {
  const changed = [
    { acronym: 'EZ', active: false },
    { acronym: 'HR', active: true },
  ]
  assert.deepEqual(pickModToggle(changed, 'HR'), { acronym: 'HR', active: true })
  assert.deepEqual(pickModToggle(changed, null), { acronym: 'EZ', active: false })
  assert.deepEqual(pickModToggle(changed, 'DT'), { acronym: 'EZ', active: false })
  assert.equal(pickModToggle([], 'HR'), null)
})

test('E14 modToggle：开音 / 关音；与悬停音共用时间戳，< 30 ms 不播，≥ 30 ms 播且更新时间戳', () => {
  const { hub, sounds, clock, plays } = make()
  sounds.modToggle(true)
  assert.equal(plays('checkOn').length, 1)
  assert.equal(hub.hoverStamp.last, 1000)
  clock.now += 29
  sounds.modToggle(false)
  assert.equal(plays('checkOff').length, 0, '距上次 29 ms 不播')
  assert.equal(hub.hoverStamp.last, 1000, '没播就不更新时间戳')
  clock.now += 1 // 30 ms
  sounds.modToggle(false)
  assert.equal(plays('checkOff').length, 1)
  assert.equal(hub.hoverStamp.last, 1030)
})

test('E14 modToggle：悬停音刚更新了全局时间戳，30 ms 内的开关音不播', () => {
  const { hub, sounds, clock, plays } = make()
  hub.hoverStamp.mark(clock.now) // 悬停音刚响过
  clock.now += 20
  sounds.modToggle(true)
  assert.equal(plays('checkOn').length, 0)
})

// ---- E15 Mods 各列进场音（`ModSelectOverlay.cs:513-531`）-------------------------------------------------------

test('E15 modColumnSound：音高 1.3 − progress × 0.3 + 随机[0, 0.1)，音量 max(progress, 0.2)，progress = min(1, 序号 / 5)', () => {
  const rng0 = () => 0
  const rngHalf = () => 0.5
  // 序号 0：progress 0 ⇒ 音高 1.3，音量 0.2
  assert.deepEqual(modColumnSound(0, 0.1, rng0), { pitch: 1.3, volume: 0.2, pan: 0.1 })
  // 序号 1：progress 0.2 ⇒ 音高 1.24（浮点：1.3 − 0.06），音量 0.2（max(0.2, 0.2)）
  const c1 = modColumnSound(1, 0, rng0)
  assert.ok(Math.abs(c1.pitch - 1.24) < 1e-12)
  assert.equal(c1.volume, 0.2)
  // 序号 3：progress 0.6 ⇒ 音高 1.12 + 0.05（随机 0.5 × 0.1），音量 0.6
  const c3 = modColumnSound(3, 0, rngHalf)
  assert.ok(Math.abs(c3.pitch - 1.17) < 1e-12)
  assert.equal(c3.volume, 0.6)
  // 序号 5 与 ≥ 5：progress 钳到 1 ⇒ 音高 1.0（+ 随机），音量 1
  for (const n of [5, 6, 10]) {
    const c = modColumnSound(n, 0, rng0)
    assert.equal(c.pitch, 1)
    assert.equal(c.volume, 1)
  }
  // 随机上沿：rng 取接近 1，音高落在 [1.0, 1.1)
  assert.ok(modColumnSound(5, 0, () => 0.999999).pitch < 1.1)
})

test('E15 modColumn：触发一条，样本 modColumnPopIn，带音高 / 音量 / 声像 / 延迟', () => {
  const { sounds, plays } = make(0)
  sounds.modColumn({ columnNumber: 2, delayMs: 30, pan: -0.5 })
  const e = plays('modColumnPopIn')
  assert.equal(e.length, 1)
  assert.ok(Math.abs(e[0]!.pitch - 1.18) < 1e-12) // 1.3 − 0.4 × 0.3 + 0
  assert.equal(e[0]!.volume, 0.4)
  assert.equal(e[0]!.pan, -0.5)
  assert.equal(e[0]!.delayMs, 30)
})

// ---- Mods 浮层收起音（`ModSelectOverlay.cs:43-44`）-------------------------------------------------------------

test('modOverlayPopOut：一条专属样本，声像 0', () => {
  const { sounds, plays } = make()
  sounds.modOverlayPopOut()
  assert.equal(plays().length, 1)
  assert.equal(plays()[0]!.sample, 'modOverlayPopOut')
  assert.equal(plays()[0]!.pan, 0)
})

// ---- E5 排行榜进场 swish（`BeatmapLeaderboardWedge.cs:322-358`）------------------------------------------------

test('E5 swishDelayMs：首张 200 ms，之后每张 +30 ms', () => {
  assert.equal(swishDelayMs(0), 200)
  assert.equal(swishDelayMs(1), 230)
  assert.equal(swishDelayMs(9), 470)
})

test('E5 swishSound：声像 −0.6 / 2，音高 0.98 + 随机[0, 0.04)', () => {
  assert.deepEqual(swishSound(() => 0), { pitch: 0.98, pan: -0.3 })
  const hi = swishSound(() => 0.999999)
  assert.ok(hi.pitch < 1.02 && hi.pitch > 1.019)
})

test('E5 leaderboardSwish：触发一条 leaderboardSwish，带声像与音高', () => {
  const { sounds, plays } = make(0)
  sounds.leaderboardSwish()
  const e = plays('leaderboardSwish')
  assert.equal(e.length, 1)
  assert.equal(e[0]!.pan, -0.3)
  assert.equal(e[0]!.pitch, 0.98)
})

// ---- C4 滑条刻度音（`OsuSliderBar.cs:52-84`，星级范围滑块）------------------------------------------------------

test('C4 notchPitch：0.99 + 随机[0, 0.02) + 归一化值 × 0.2；0 或 1 时再 −0.5', () => {
  assert.ok(Math.abs(notchPitch(0.5, () => 0) - 1.09) < 1e-12)
  assert.ok(Math.abs(notchPitch(0.25, () => 0.5) - (0.99 + 0.01 + 0.05)) < 1e-12)
  assert.ok(Math.abs(notchPitch(0, () => 0) - (0.99 - 0.5)) < 1e-12)
  assert.ok(Math.abs(notchPitch(1, () => 0) - (0.99 + 0.2 - 0.5)) < 1e-12)
})

test('C4 notch 采样器：<= 30 ms 不播、> 30 ms 播；值没变不播（也不更新时间戳）；初始上一次的值是 0', () => {
  const { hub, clock } = make()
  const notch = createSongSelectSounds(hub).notchSampler()
  const ticks = () => hub.events().filter((e) => e.sample === 'notchTick')
  notch.change(0, 0) // 等于初始值 0 ⇒ 不播
  assert.equal(ticks().length, 0)
  notch.change(1, 0.1)
  assert.equal(ticks().length, 1)
  clock.now += 30 // 恰好 30 ms：<= 30 不播
  notch.change(2, 0.2)
  assert.equal(ticks().length, 1)
  clock.now += 1 // 距上次播放 31 ms
  notch.change(2, 0.2)
  assert.equal(ticks().length, 2)
  clock.now += 100
  notch.change(2, 0.2) // 值没变
  assert.equal(ticks().length, 2)
  // 上一次「值没变」的跳过没有更新时间戳：紧接着换个值，距上次播放已久，照播
  notch.change(3, 0.3)
  assert.equal(ticks().length, 3)
})

test('C4 notch 采样器：两个采样器各有自己的时间戳与上一次的值（上界下界各一个）', () => {
  const { hub, clock } = make()
  const sounds = createSongSelectSounds(hub)
  const lower = sounds.notchSampler()
  const upper = sounds.notchSampler()
  lower.change(1, 0.1)
  clock.now += 5
  upper.change(1, 0.1)
  assert.equal(hub.events().filter((e) => e.sample === 'notchTick').length, 2)
})

// ---- C2 / C3 开关与复选框、OsuPopover ----------------------------------------------------------------------------

test('C2 / C3 checkToggle：开音 / 关音，不节流', () => {
  const { sounds, plays } = make()
  sounds.checkToggle(true)
  sounds.checkToggle(false)
  sounds.checkToggle(false)
  assert.equal(plays('checkOn').length, 1)
  assert.equal(plays('checkOff').length, 2)
})

test('E22 OsuPopover：弹出、收起各一条（浮层缺省样本，声像 0）', () => {
  const { sounds, plays } = make()
  sounds.popoverOpen()
  sounds.popoverClose()
  assert.equal(plays('overlayPopIn').length, 1)
  assert.equal(plays('overlayPopOut').length, 1)
  assert.equal(plays('overlayPopIn')[0]!.pan, 0)
})
