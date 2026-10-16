// 36c：`guessImageMime`（背景图与故事板素材解码用的 MIME 猜测）的单测。
// 它接替了删除的 `backgroundVisuals.guessImageMimeType`（`BackgroundLayer.svelte` 随 36c 删除后生产里没有调用方）；
// 差别：未知扩展名按 `image/png` 交给解码器去判（`<img>` 按内容嗅探，MIME 只是提示），而不是返回 `null`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { guessImageMime } from './imageTexture.ts'

test('已知图片扩展名 → MIME，大小写不敏感', () => {
  assert.equal(guessImageMime('bg.jpg'), 'image/jpeg')
  assert.equal(guessImageMime('bg.JPEG'), 'image/jpeg')
  assert.equal(guessImageMime('BG.PNG'), 'image/png')
  assert.equal(guessImageMime('sb/a.gif'), 'image/gif')
  assert.equal(guessImageMime('sb/a.bmp'), 'image/bmp')
  assert.equal(guessImageMime('bg.webp'), 'image/webp')
})

test('未知扩展名或没有扩展名 → image/png（交给解码器按内容判断）', () => {
  assert.equal(guessImageMime('bg.tiff'), 'image/png')
  assert.equal(guessImageMime('no-extension'), 'image/png')
  assert.equal(guessImageMime(''), 'image/png')
})
