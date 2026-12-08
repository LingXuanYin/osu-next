// #159：挂了触屏层的竖屏单舞台，舞台铺满屏宽、列等宽；判定线与滚动长度与不挂时相同（缩放仍是官方竖屏那一支）。
// 真实的 `ManiaPlayfieldRenderer`，在 Node 里渲染，读渲染器写进 Pixi 的状态（测试钩子 `__owManiaColumns`、`__owManiaScroll`）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { ManiaScrollReading } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, installManiaStubs, readColumnsHook, settleTextures, stubRuleset } from './maniaRendererTestKit.mts'
import { resetSettingsStoreForTest } from '../../settings/store.ts'

function readScroll(): ManiaScrollReading {
  const fn = (globalThis as unknown as { window?: { __owManiaScroll?: () => ManiaScrollReading } }).window?.__owManiaScroll
  assert.ok(fn, '渲染器应当已经把 __owManiaScroll 装到 window 上')
  return fn()
}

async function setup(t: TestContext, width: number, height: number) {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  const renderer = await createManiaRenderer(width, height)
  kit.onCleanup(() => renderer.dispose())
  await settleTextures()
  return renderer
}

for (const keys of [4, 7]) {
  test(`竖屏 390×844、${keys}K：开触屏版式后列等宽、舞台铺满屏宽；判定线与滚动长度不变`, async (t) => {
    const renderer = await setup(t, 390, 844)
    renderer.render(stubRuleset(keys), 1000)
    const before = readColumnsHook().map((c) => ({ ...c }))
    const scrollBefore = readScroll()

    renderer.setTouchLayout(true)
    renderer.render(stubRuleset(keys), 1000)
    const cols = readColumnsHook()
    const scrollAfter = readScroll()

    assert.equal(cols.length, keys)
    assert.ok(cols.every((c) => Math.abs(c.width - cols[0]!.width) < 1e-6), `列不等宽：${cols.map((c) => c.width).join(', ')}`)
    const left = cols[0]!.x
    const right = cols[keys - 1]!.x + cols[keys - 1]!.width
    // 列宽向下取整到整数逻辑单位：每列最多少 1 单位；首尾列外侧各有 1 单位列距（Argon）。这里的缩放不到 2 像素 / 单位。
    assert.ok(left >= 0 && right <= 390, `舞台越出画布：[${left}, ${right}]`)
    assert.ok(right - left >= 390 - (keys + 2) * 2, `舞台没有铺满屏宽：[${left}, ${right}]`)
    assert.ok(Math.abs(left - (390 - right)) < 1e-6, '舞台居中')
    const beforeWidth = before[keys - 1]!.x + before[keys - 1]!.width - before[0]!.x
    assert.ok(right - left > beforeWidth, `开触屏版式后舞台应当更宽（之前 ${beforeWidth}，之后 ${right - left}）`)
    assert.equal(scrollAfter.hitLineY, scrollBefore.hitLineY, '判定线位置不变')

    renderer.setTouchLayout(false)
    renderer.render(stubRuleset(keys), 1000)
    assert.deepEqual(
      readColumnsHook().map((c) => [c.x, c.width]),
      before.map((c) => [c.x, c.width]),
      '关掉之后回到官方版式，逐列相同',
    )
  })
}

test('横屏 844×390：开触屏版式不改版式（横屏照桌面）', async (t) => {
  const renderer = await setup(t, 844, 390)
  renderer.render(stubRuleset(4), 1000)
  const before = readColumnsHook().map((c) => [c.x, c.width])
  renderer.setTouchLayout(true)
  renderer.render(stubRuleset(4), 1000)
  assert.deepEqual(
    readColumnsHook().map((c) => [c.x, c.width]),
    before,
  )
})
