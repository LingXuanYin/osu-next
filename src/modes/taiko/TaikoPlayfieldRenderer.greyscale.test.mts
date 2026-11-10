// 39j：载入时转灰阶（官方 `LegacyTextureLoaderStore`）接进 taiko 的皮肤贴图桥。Node 里没有真的解码，桩把画布像素读成不透明白，
// 这里只验证「名单里的名字走了画布取像素这一步、名单外的没走」；转换公式与名单规则在 `src/skin/legacyGreyscale.test.mts`，像素结果在浏览器端到端。
// 夹具：`taikohitcircle`（taiko-don / taiko-kat 两个逻辑名）、`taiko-roll-middle`（不在名单）。

import { test } from 'node:test'
import { greyscaleReads, createRenderer, installBrowserStubs, pngOfSize, withImportedSkin } from './taikoRendererTestKit.mts'
import assert from 'node:assert/strict'

test('39j 灰阶：taikohitcircle 经画布转灰阶（don、kat 各取一次），taiko-roll-middle 不转', async (t) => {
  const { onCleanup } = installBrowserStubs(t)
  await withImportedSkin(onCleanup, { 'taikohitcircle.png': pngOfSize(100, 100), 'taiko-roll-middle.png': pngOfSize(100, 100) }, 'greyscale-fixture')
  const before = greyscaleReads.count
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  assert.equal(greyscaleReads.count - before, 2, 'taiko-don、taiko-kat 两个逻辑名各转一次；taiko-rollbody 不转')
})

test('39j 灰阶：内置皮肤不经画布取像素', async (t) => {
  installBrowserStubs(t)
  const before = greyscaleReads.count
  const renderer = await createRenderer(1280, 720)
  t.after(() => renderer.dispose())
  assert.equal(greyscaleReads.count - before, 0)
})
