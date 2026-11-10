// 18b 段 A 块 E 单测（skinTextureBridge.ts 的 `maxDisplaySizeFor`）：旧版 taiko 命中、漏判、强击与小节线的显示尺寸上限。
//
// **预期值纪律**：官方只有 `GetTextures` 收到 `maxSize` 时才裁切（`LegacySkinExtensions.cs:86-87`，pinned-b11b274d）。
// 下列调用都不传 `maxSize`：小节线 `GetTexture("taiko-barline")`（`LegacyBarLine.cs:17`）；命中与漏判
// `GetAnimation(name, true, false)`（`TaikoLegacySkinTransformer.cs:172`、`:181`）；强击 `GetAnimation($"{hitName}k", true, false)`（`:185`）。
// 圆形鼓点仍经 `maxSize: max_circle_sprite_size` 传入，上限 160（`LegacyCirclePiece.cs:58-60`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maxDisplaySizeFor } from './skinTextureBridge.ts'

test('18b 新增的旧版小节线与命中、漏判、强击精灵不裁切（官方调用不传 maxSize）', () => {
  for (const name of ['taiko-barline', 'taiko-hit0', 'taiko-hit100', 'taiko-hit300', 'taiko-hit100k', 'taiko-hit300k']) {
    assert.equal(maxDisplaySizeFor(name), Infinity, `${name} 应当不裁切`)
  }
})

test('圆形鼓点（LegacyCirclePiece 系）仍裁到 160', () => {
  for (const name of ['taiko-don', 'taiko-kat', 'taiko-hit-overlay', 'taiko-big', 'taiko-big-overlay']) {
    assert.equal(maxDisplaySizeFor(name), 160, `${name} 应当裁到 160`)
  }
})

test('既有不裁切的元素保持 Infinity（这次改动不误伤）', () => {
  for (const name of ['taiko-rollbody', 'taiko-roll-end', 'taiko-swell', 'taiko-roll-tick', 'taiko-glow']) {
    assert.equal(maxDisplaySizeFor(name), Infinity, name)
  }
})
