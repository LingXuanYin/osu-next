// 共享 logo 占位登记的 seam：`claimLogo`（默认登记）与 `createLogoRegistry`（同一套逻辑，测试用独立实例）、
// `acceptsLogoClick`（点击门）。
//
// 规则：owner 切换时交接起点取上一个 owner 最后一次报告的帧；release 只清掉自己（当前 owner 仍是自己时才清），
// 所以新屏认领与旧屏释放的先后无关；点击门照 OsuLogo.cs:383（Alpha > 0.2），过渡屏只悬停、不点击。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LOGO_POINTER_MIN_ALPHA,
  acceptsLogoClick,
  claimLogo,
  createLogoRegistry,
  currentLogoOwner,
  reportLogoFrame,
} from './logoSlot.ts'
import type { LogoSlot } from './logoSlot.ts'
import type { LogoFrame } from './logoHandoff.ts'

function slot(owner: LogoSlot['owner'], over: Partial<LogoSlot> = {}): LogoSlot {
  return { owner, geometry: () => null, input: 'click', disabled: false, ...over }
}

function frame(cx: number): LogoFrame {
  return { cx, cy: 300, diameter: 320, scale: 0.4, alpha: 1 }
}

test('第一个 owner 认领：没有交接起点（handoffFrom 为 null），当前 owner 为它', () => {
  const reg = createLogoRegistry()
  const a = reg.claim(slot('menu'))
  assert.equal(a.handoffFrom, null)
  assert.equal(reg.owner(), 'menu')
})

test('release 只清掉自己：持有者释放后当前 owner 为 null', () => {
  const reg = createLogoRegistry()
  const a = reg.claim(slot('menu'))
  a.release()
  assert.equal(reg.owner(), null)
})

test('release 先后无关：旧 owner 在新 owner 认领之后再释放，不影响新 owner', () => {
  const reg = createLogoRegistry()
  const menu = reg.claim(slot('menu'))
  const select = reg.claim(slot('select'))
  menu.release()
  assert.equal(reg.owner(), 'select')
  select.release()
  assert.equal(reg.owner(), null)
})

test('交接起点取上一个 owner 最后一次报告的帧（几何与值），不取更早的', () => {
  const reg = createLogoRegistry()
  const menu = reg.claim(slot('menu'))
  reg.report(frame(400))
  reg.report(frame(410))
  menu.release()
  const select = reg.claim(slot('select'))
  assert.deepEqual(select.handoffFrom, { owner: 'menu', last: frame(410) })
})

test('owner 释放之后仍在报告的帧也算交接起点（过渡动画中 logo 没有 owner，但还在动）', () => {
  const reg = createLogoRegistry()
  const select = reg.claim(slot('select'))
  reg.report(frame(1000))
  select.release()
  reg.report(frame(1000))
  const menu = reg.claim(slot('menu'))
  assert.deepEqual(menu.handoffFrom, { owner: 'select', last: frame(1000) })
})

test('上一个 owner 从未报告过帧时，交接起点为 null', () => {
  const reg = createLogoRegistry()
  reg.claim(slot('menu'))
  const select = reg.claim(slot('select'))
  assert.equal(select.handoffFrom, null)
})

test('默认登记（claimLogo / reportLogoFrame / currentLogoOwner）与独立实例行为一致', () => {
  const c = claimLogo(slot('loader'))
  try {
    assert.equal(currentLogoOwner(), 'loader')
    reportLogoFrame(frame(300))
    const s = claimLogo(slot('select'))
    try {
      assert.deepEqual(s.handoffFrom, { owner: 'loader', last: frame(300) })
      assert.equal(currentLogoOwner(), 'select')
    } finally {
      s.release()
    }
    assert.equal(currentLogoOwner(), null)
  } finally {
    c.release()
  }
})

test('点击门：alpha 正好 0.2 不接收，0.21 接收（OsuLogo.cs:383，Alpha > 0.2）', () => {
  assert.equal(LOGO_POINTER_MIN_ALPHA, 0.2)
  assert.equal(acceptsLogoClick(slot('menu'), 0.2), false)
  assert.equal(acceptsLogoClick(slot('menu'), 0.21), true)
})

test('点击门：交接中 alpha 为 0 的 logo 不接收；完全不透明的接收', () => {
  assert.equal(acceptsLogoClick(slot('select'), 0), false)
  assert.equal(acceptsLogoClick(slot('select'), 1), true)
})

test('点击门：过渡屏是 hover 输入，不走点击开局；禁用的 owner 不接收', () => {
  assert.equal(acceptsLogoClick(slot('loader', { input: 'hover' }), 1), false)
  assert.equal(acceptsLogoClick(slot('select', { disabled: true }), 1), false)
})
