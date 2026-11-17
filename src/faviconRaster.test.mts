// 155：站点图标（`public/favicon.svg`）要便宜到能在渲染进程主线程上随手光栅化。
//
// 浏览器在页面第一次出声（主菜单点 logo 的点击音）、媒体会话变成活动时，经 `blink.mojom.ImageDownloader` 把站点图标下载下来、在渲染进程主线程上
// 整张光栅化（媒体会话的来源图标；远端 trace：`AudioFocusManager` → `MediaControllerImageObserver` → `ImageDownloader` → `SVGImage::DataChanged`
// → `SkCanvas::drawPicture`）。原来的图标带 15 层 `feGaussianBlur` 光晕，这一下光栅化 87–107 ms，正好落在点击之后的第 2–4 帧上
// （`close-2026-11-14/c-perfx.md` 155 节）。所以图标里不放滤镜、蒙版、模糊这类逐像素卷积的效果；渐变与路径可以。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const favicon = readFileSync(fileURLToPath(new URL('../public/favicon.svg', import.meta.url)), 'utf8')

test('站点图标里没有滤镜、蒙版与模糊（主线程光栅化的代价随它们按像素成倍涨）', () => {
  const heavy = ['<filter', '<mask', 'feGaussianBlur', 'feDropShadow', 'filter=', 'mask=', 'clip-path=']
  assert.deepEqual(
    heavy.filter((token) => favicon.includes(token)),
    [],
  )
})

test('站点图标是一个小文件（≤ 2 KB）：几条路径、至多一个渐变', () => {
  assert.ok(favicon.length <= 2048, `favicon.svg 有 ${favicon.length} 字节`)
})
