// 17e：catch 渲染器是「用户光标的提供者」，悬停区只看横向（真实 `CatchPlayfieldRenderer`，Node 里构造，桩同 `CatchPlayfieldRenderer.failDrop.test.mts`）。
//
// 官方（`pinned-b11b274d`）：
//   - `Playfield.Cursor` 非空（`CatchPlayfield.cs:54` 的 `CreateCursor() => new CatchCursorContainer()`；`CatchCursorContainer.cs:13` 的光标是 `Empty()`），
//     所以 `DrawableRuleset.ProvidingUserCursor`（`DrawableRuleset.cs:390`）在非回放时为真：悬停在玩法区上什么光标也不显示、菜单光标也收起；
//   - 悬停区 `CatchPlayfield.ReceivePositionalInputAt`（`CatchPlayfield.cs:37-39`）把 Y 换成玩法区的纵向中心再判：只看横向，落在玩法区宽度（512 osu px）内即可。
// 期望值里玩法区的左右边取手算：`computeTransform` 的 originX 是 osu x = 0 的画布位置，宽 512 × scale（`catchTransform.ts`）。
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { CatchPlayfieldRenderer, computeTransform } from './CatchPlayfieldRenderer.ts'

const WIDTH = 1280
const HEIGHT = 720

async function setup(t: TestContext): Promise<CatchPlayfieldRenderer> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const renderer = await CatchPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  return renderer
}

test('catch 的玩法区提供用户光标（空光标）', async (t) => {
  const renderer = await setup(t)
  assert.equal(renderer.providesCursor, true)
})

test('悬停区只看横向：玩法区宽度内（任意高度）算悬停，两侧的黑边不算（CatchPlayfield.cs:37-39）', async (t) => {
  const renderer = await setup(t)
  const k = computeTransform(WIDTH, HEIGHT)
  const left = k.originX
  const right = k.originX + 512 * k.scale
  assert.ok(left > 0 && right < WIDTH, `1280×720 下玩法区两侧留黑边：[${left}, ${right}]`)
  assert.equal(renderer.cursorProviderContains?.((left + right) / 2, 5), true, '中线、贴着顶边')
  assert.equal(renderer.cursorProviderContains?.((left + right) / 2, HEIGHT - 5), true, '中线、贴着底边')
  assert.equal(renderer.cursorProviderContains?.(left + 1, 300), true, '左边内侧')
  assert.equal(renderer.cursorProviderContains?.(right - 1, 300), true, '右边内侧')
  assert.equal(renderer.cursorProviderContains?.(left - 1, 300), false, '左边外侧')
  assert.equal(renderer.cursorProviderContains?.(right + 1, 300), false, '右边外侧')
})

test('画布尺寸变了之后悬停区跟着换算', async (t) => {
  const renderer = await setup(t)
  renderer.resize(800, 800)
  const k = computeTransform(800, 800)
  assert.equal(renderer.cursorProviderContains?.(k.originX + 1, 400), true)
  assert.equal(renderer.cursorProviderContains?.(k.originX - 1, 400), false)
  assert.equal(renderer.cursorProviderContains?.(k.originX + 512 * k.scale + 1, 400), false)
})
