// 51 R1 / T2-17、T2-25：taiko 判定飘字的颜色读 `--judgement-*` 令牌（`src/app.css`），与 osu、mania 的判定字和结算页同一出处、
// 同一张结果 → 令牌名表（`judgementColourVar`），不在渲染器里写死 hex（docs/SPEC.md:26「组件只允许应用这些 token」）。
// 真实的 `TaikoPlayfieldRenderer`，在 Node 里渲染；断言读判定层里 `Text` 的 tint。令牌值取生产构建压成的 `#rrggbb` 写法，期望值是令牌本身。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Text } from 'pixi.js'
import { HitResult } from '../../scoring/hitResult.ts'
import { fakeDocument, hitState, installBrowserStubs, rulesetOf } from './taikoRendererTestKit.mts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'

const TOKENS: Readonly<Record<string, string>> = {
  '--judgement-great': '#8f70eb',
  '--judgement-ok': '#30a66b',
  '--judgement-miss': '#f01997',
}

/** kit 的桩之上再换两处：`getComputedStyle` 读 `tokens`；画布上下文的 `fillStyle` 认 `#rrggbb`（与真画布一样读回小写，认不出的赋值保留上一次），其余照 kit 的桩。 */
async function rendererWithTokens(t: TestContext, tokens: Readonly<Record<string, string>>): Promise<{ renderer: TaikoPlayfieldRenderer; judgementLayer: Container }> {
  installBrowserStubs(t)
  const base = fakeDocument.createElement().getContext() as unknown as Record<string | symbol, unknown>
  let fill = '#000000'
  const ctx = new Proxy(
    {},
    {
      get: (_t, prop) => (prop === 'fillStyle' ? fill : base[prop]),
      set: (_t, prop, value) => {
        if (prop === 'fillStyle' && /^#[0-9a-fA-F]{6}$/.test(String(value))) fill = String(value).toLowerCase()
        return true
      },
    },
  )
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: () => ({ width: 1, height: 1, getContext: () => ctx }), fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => tokens[name] ?? '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  const renderer = await TaikoPlayfieldRenderer.create(stage, 1280, 720)
  t.after(() => renderer.dispose())
  const judgementLayer = stage.children.find((c) => c.label === 'taiko-judgement') as Container | undefined
  assert.ok(judgementLayer, '舞台上应有 taiko-judgement 层')
  return { renderer, judgementLayer }
}

function tintsByText(layer: Container): Map<string, number> {
  const out = new Map<string, number>()
  for (const child of layer.children) {
    assert.ok(child instanceof Text, '判定层里应是 Text')
    if (child.visible) out.set(child.text, child.tint)
  }
  return out
}

test('判定飘字颜色：Great / Ok / Miss 各取 --judgement-great / --judgement-ok / --judgement-miss 令牌色', async (t) => {
  const { renderer, judgementLayer } = await rendererWithTokens(t, TOKENS)
  const ruleset = rulesetOf([
    hitState(1000, 0, 0.1, { judged: true, result: HitResult.Great }),
    hitState(1050, 1, 0.1, { judged: true, result: HitResult.Ok }),
    hitState(1100, 2, 0.1, { judged: true, result: HitResult.Miss }),
  ])
  renderer.render(ruleset, 1000)
  const tints = tintsByText(judgementLayer)
  assert.equal(tints.get('GREAT'), 0x8f70eb, 'GREAT')
  assert.equal(tints.get('OK'), 0x30a66b, 'OK')
  assert.equal(tints.get('MISS'), 0xf01997, 'MISS')
})

test('判定飘字颜色：没有令牌可读（getComputedStyle 给空串）时是无彩色的白', async (t) => {
  const { renderer, judgementLayer } = await rendererWithTokens(t, {})
  renderer.render(rulesetOf([hitState(1000, 0, 0.1, { judged: true, result: HitResult.Great })]), 1000)
  assert.equal(tintsByText(judgementLayer).get('GREAT'), 0xffffff)
})
