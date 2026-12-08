// #198「对齐 stable」：暂停层与失败层的皮肤版式（`stableMenu.ts`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stableMenuView } from './stableMenu.ts'
import type { StableImage } from './stablePlayKit.ts'

const img = (url: string): StableImage => ({ url, width: 200, height: 80 })
const PAUSE = ['continue', 'retry', 'quit'] as const
const FAIL = ['retry', 'quit'] as const

test('没有皮肤（对齐 lazer、内置皮肤、还没装好）：原生版式', () => {
  const view = stableMenuView(undefined, 'pause', PAUSE)
  assert.equal(view.layout, false)
  assert.equal(view.background, null)
  assert.deepEqual(view.buttons, [null, null, null])
})

test('暂停层：pause-overlay 铺底按高度、不拉伸；按钮在 224 / 400 / 576（768 高的画面里）', () => {
  const view = stableMenuView(
    { pauseOverlay: img('o'), failBackground: img('f'), menuButtons: { continue: img('c'), retry: img('r'), quit: img('q') } },
    'pause',
    PAUSE,
  )
  assert.equal(view.layout, true)
  assert.deepEqual(view.background, { image: img('o'), fit: 'height' })
  assert.deepEqual(
    view.buttons.map((b) => [b?.image?.url ?? null, b?.y]),
    [
      ['c', 224 / 768],
      ['r', 400 / 768],
      ['q', 576 / 768],
    ],
  )
})

test('失败层：fail-background 拉伸铺满；重试 400、退出 576', () => {
  const view = stableMenuView({ pauseOverlay: img('o'), failBackground: img('f'), menuButtons: { continue: img('c'), retry: img('r'), quit: img('q') } }, 'fail', FAIL)
  assert.deepEqual(view.background, { image: img('f'), fit: 'stretch' })
  assert.deepEqual(
    view.buttons.map((b) => [b?.image?.url, b?.y]),
    [
      ['r', 400 / 768],
      ['q', 576 / 768],
    ],
  )
})

test('缺哪张图那一处用原生：只有铺底时按钮保持原生版式；只缺一颗按钮时，那一颗画原生按钮、仍放在 stable 的位置', () => {
  const onlyBg = stableMenuView({ pauseOverlay: img('o'), failBackground: null, menuButtons: { continue: null, retry: null, quit: null } }, 'pause', PAUSE)
  assert.equal(onlyBg.layout, false)
  assert.deepEqual(onlyBg.background, { image: img('o'), fit: 'height' })
  assert.deepEqual(onlyBg.buttons, [null, null, null])

  const noFailBg = stableMenuView({ pauseOverlay: img('o'), failBackground: null, menuButtons: { continue: null, retry: null, quit: null } }, 'fail', FAIL)
  assert.equal(noFailBg.background, null, '失败层不拿暂停层的铺底')

  const mixed = stableMenuView({ pauseOverlay: null, failBackground: null, menuButtons: { continue: img('c'), retry: null, quit: img('q') } }, 'pause', PAUSE)
  assert.equal(mixed.layout, true)
  assert.deepEqual(
    mixed.buttons.map((b) => [b?.image?.url ?? null, b?.y]),
    [
      ['c', 224 / 768],
      [null, 400 / 768],
      ['q', 576 / 768],
    ],
  )
})
