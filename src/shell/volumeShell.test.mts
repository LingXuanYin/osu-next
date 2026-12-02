// 38f：volumeShell.ts 的单测——DOM 滚轮事件 → 控制器的入口（各屏的规则、工具栏音乐按钮）。

import test from 'node:test'
import assert from 'node:assert/strict'
import { applyMusicButtonWheel, applyVolumeWheel, type WheelEventLike } from './volumeShell.ts'
import { createVolumeController, type VolumeBusPort, type VolumeMeterId } from './volumeControl.ts'

function setup() {
  const values: Record<VolumeMeterId, number> = { effect: 0.6, master: 0.6, music: 0.6, hitsound: 0.6 }
  const port: VolumeBusPort = { read: (m) => values[m], write: (m, v) => void (values[m] = v) }
  const controller = createVolumeController(port, { setMuted: () => {} })
  return { values, controller }
}

function wheel(deltaY: number, over: Partial<WheelEventLike> = {}): WheelEventLike & { prevented: boolean } {
  const e = {
    deltaY,
    deltaMode: 0,
    altKey: false,
    prevented: false,
    preventDefault() {
      e.prevented = true
    },
    ...over,
  }
  return e
}

const FLAGS = { isPaused: false, locksVolume: true } as const

test('主菜单：纯滚轮向上 → 控制器收到一格正向滚动，事件被 preventDefault', () => {
  const { controller, values } = setup()
  const e = wheel(-100)
  assert.equal(applyVolumeWheel(controller, e, 'menu', FLAGS, 0), true)
  assert.equal(e.prevented, true)
  assert.equal(controller.overlay().visible, true, '隐藏时第一格只出浮层（官方 VolumeOverlay.Adjust）')
  assert.equal(values.master, 0.6)
  applyVolumeWheel(controller, wheel(-100), 'menu', FLAGS, 10)
  assert.equal(values.master, 0.61, '第二格起改主音量')
  applyVolumeWheel(controller, wheel(100), 'menu', FLAGS, 400) // 隔了 150 ms 以上，加速复位
  assert.equal(values.master, 0.6, '向下滚是减')
})

test('选歌页：纯滚轮不处理（归列表），Alt+滚轮处理', () => {
  const { controller } = setup()
  const plain = wheel(-100)
  assert.equal(applyVolumeWheel(controller, plain, 'select', FLAGS, 0), false)
  assert.equal(plain.prevented, false, '不处理就不 preventDefault，列表照常收')
  assert.equal(controller.overlay().visible, false)
  const alt = wheel(-100, { altKey: true })
  assert.equal(applyVolumeWheel(controller, alt, 'select', FLAGS, 0), true)
  assert.equal(controller.overlay().visible, true)
})

test('游玩屏：锁定（默认之外的用户设置）且没按 Alt 时不处理；暂停放行；不锁时放行', () => {
  const { controller } = setup()
  assert.equal(applyVolumeWheel(controller, wheel(-100), 'playing', { isPaused: false, locksVolume: true }, 0), false)
  assert.equal(applyVolumeWheel(controller, wheel(-100, { altKey: true }), 'playing', { isPaused: false, locksVolume: true }, 0), true)
  const second = setup()
  assert.equal(applyVolumeWheel(second.controller, wheel(-100), 'playing', { isPaused: true, locksVolume: true }, 0), true)
  const third = setup()
  assert.equal(applyVolumeWheel(third.controller, wheel(-100), 'playing', { isPaused: false, locksVolume: false }, 0), true)
})

test('滚动量为 0 不处理', () => {
  const { controller } = setup()
  assert.equal(applyVolumeWheel(controller, wheel(0), 'menu', FLAGS, 0), false)
})

test('工具栏音乐按钮：先选中 Master 再调主音量，不看屏幕也不看 Alt（ToolbarMusicButton.cs:105-110）', () => {
  const { controller, values } = setup()
  controller.handleAction('increaseVolume', false, 0) // 出浮层
  controller.selectMeter('music') // 之前选中的是 music
  const e = wheel(-100)
  assert.equal(applyMusicButtonWheel(controller, e, 10), true)
  assert.equal(e.prevented, true)
  assert.equal(controller.overlay().selected, 'master')
  assert.equal(values.master, 0.61)
  assert.equal(values.music, 0.6)
})

test('工具栏音乐按钮：浮层隐藏时第一格只出浮层并选中 Master', () => {
  const { controller, values } = setup()
  assert.equal(applyMusicButtonWheel(controller, wheel(-100), 0), true)
  assert.equal(controller.overlay().visible, true)
  assert.equal(values.master, 0.6)
})
