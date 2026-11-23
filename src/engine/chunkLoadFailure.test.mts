// 335：分包加载失败的识别。浏览器的动态 import 失败只给出一段文字（各家不同），这里钉住这几种文字，以及普通的谱面错误不会被误认。

import test from 'node:test'
import assert from 'node:assert/strict'
import { ChunkLoadError, isChunkLoadFailure } from './chunkLoadFailure.ts'

const URL_ = 'https://example.test/assets/browserAll-3f9a1c.js'

test('各浏览器的动态 import 网络失败都算分包加载失败', () => {
  // Chromium
  assert.equal(isChunkLoadFailure(new TypeError(`Failed to fetch dynamically imported module: ${URL_}`)), true)
  // Firefox
  assert.equal(isChunkLoadFailure(new TypeError(`error loading dynamically imported module: ${URL_}`)), true)
  // Safari
  assert.equal(isChunkLoadFailure(new TypeError('Importing a module script failed.')), true)
})

test('Vite 预载 CSS 失败（vite:preloadError 的载荷）算分包加载失败', () => {
  assert.equal(isChunkLoadFailure(new Error('Unable to preload CSS for /assets/CanvasRenderer-9d2e.css')), true)
})

test('脚本本身取不到（Worker 脚本 404 等）的 ChunkLoadError 算分包加载失败', () => {
  const err = new ChunkLoadError('timeStretchWorker')
  assert.equal(err instanceof Error, true)
  assert.equal(isChunkLoadFailure(err), true)
})

test('普通的谱面错误与其他异常不算分包加载失败', () => {
  assert.equal(isChunkLoadFailure(new Error('第 3 行的 hit object 格式不对')), false)
  assert.equal(isChunkLoadFailure(new TypeError("Cannot read properties of undefined (reading 'length')")), false)
  // 分包的内容解析失败不是网络失败，不算
  assert.equal(isChunkLoadFailure(new SyntaxError("Unexpected token ';'")), false)
  assert.equal(isChunkLoadFailure(undefined), false)
  assert.equal(isChunkLoadFailure(null), false)
})
