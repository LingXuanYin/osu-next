// 39e 段 2（D375）：osu 命中圈数字——真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 在 Node 里渲染，断言读 Pixi 场景图（不读像素；像素由 tests/39e-skin-number-fonts.spec.ts 覆盖）。
//
// 桩同 `OsuPlayfieldRenderer.failDrop.test.mts`（Image 按 data URI 读尺寸、window、document 与字体加载）。
// 期望值是手算的字面数字，出处：
//   - 数字 = 连击内序号 + 1：LegacyMainCirclePiece.cs:151（`(index.NewValue + 1).ToString()`）、OsuHitObject.cs:185-209；
//   - 字形整体 0.8 倍（OsuLegacySkinTransformer.cs:259 `hitcircle_text_scale = 0.8f`）× 圈身缩放；单字上限 OBJECT_DIMENSIONS×2/0.8 = 320（:264）；
//   - 字距 = -HitCircleOverlap（LegacySpriteText.cs:55），缺省 -2、前缀缺省 default（LegacySkinExtensions.cs:153-154、:179-180）；
//   - 取不到字形回落 {前缀}-?，全缺跳过（TextBuilder.cs:133-134）。
//
// 已知偏离（官方行为是沿皮肤链取 classic 默认皮肤的 default-0..9，画旧版位图数字；classic 贴图不是 MIT、不可抄，本仓用内置数字当它的替身）：
// 整套缺 `default-0` 时画内置数字、不报错——这几条用例只断言「不报错、画内置数字」，不当作官方行为。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite, Text, type Texture } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import type { LegacyGlyphSnapshot } from '../../skin/legacyGlyphHook.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'

const WIDTH = 1280
const HEIGHT = 720

const HEADER = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
`

/** 同一连击 12 个圈（3000、3050…3550），再一个新连击的圈（3600）。t = 3000 时全部可见（出现窗 [time-1200, time+200]）。 */
const COMBO_MAP =
  HEADER +
  [
    ...Array.from({ length: 12 }, (_, i) => `${60 + i * 30},100,${3000 + i * 50},${i === 0 ? 5 : 1},0,0:0:0:0:`),
    '300,250,3600,5,0,0:0:0:0:',
  ].join('\n') +
  '\n'

interface Setup {
  readonly stage: Container
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
}

async function setup(t: TestContext, mapText: string, skin: { files: Record<string, Uint8Array>; ini?: string } | null): Promise<Setup> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (skin) {
    const layer = new LegacySkinLayer({
      files: new Map(Object.entries(skin.files)),
      ini: skin.ini === undefined ? null : parseSkinIni(skin.ini, { onWarning: () => {} }),
      comboColours: null,
    })
    await applyImportedSkin(layer, 'hit-circle-number-fixture')
    stubs.onCleanup(() => clearImportedSkin())
  }
  const stage = new Container()
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(mapText, { onWarning: () => {} }))
  return { stage, renderer, ruleset }
}

/** 圈的容器，按谱面顺序（先出现的在前）。326 起物件层按 zIndex 排、先出现的在上，所以倒序 zIndex 就是谱面顺序（不再靠子节点的创建顺序）。 */
function circleContainers(stage: Container): Container[] {
  const layer = stage.children.find((c) => c.label === 'osu-objects') as Container
  return (layer.children.filter((c) => !c.label) as Container[]).sort((a, b) => b.zIndex - a.zIndex)
}

/**
 * 数字所在的那一层（17b 之后的圈结构）：`container > shakeBox > [approach, ...]`；
 * 皮肤有 `hitcircle` 时是 legacy 种类（数字与字形行直接在 shakeBox 里），否则是内置 argon 种类（它们在 shakeBox 的 `piece` 里）。
 */
function numberHost(circle: Container): Container {
  const shakeBox = circle.children[0] as Container
  const second = shakeBox.children[1]
  return second instanceof Sprite ? shakeBox : (second as Container)
}

/** 内置外观路径：圈里可见的 Text。 */
function builtinNumber(circle: Container): string | null {
  const text = numberHost(circle).children.find((c) => c instanceof Text && c.visible) as Text | undefined
  return text ? text.text : null
}

/** 皮肤路径：圈里字形行（容器）的可见精灵。 */
function glyphSprites(circle: Container): Sprite[] {
  const row = glyphRowOf(circle)
  return row ? (row.children.filter((c) => c.visible) as Sprite[]) : []
}

function glyphRowOf(circle: Container): Container | undefined {
  return numberHost(circle).children.find((c) => !(c instanceof Sprite) && !(c instanceof Text) && c.children.length > 0 && c.visible) as Container | undefined
}

/** 字形 PNG：数字 n 的宽 = 30 + 2n（原生像素），高 40，各不相同，用宽就能认出是哪个字形。 */
function digitFiles(prefix: string, only?: readonly number[]): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {}
  for (let n = 0; n < 10; n++) {
    if (only && !only.includes(n)) continue
    out[`${prefix}-${n}.png`] = pngOfSize(30 + 2 * n, 40)
  }
  return out
}
const widthOfDigit = (n: number): number => 30 + 2 * n

test('内置外观：同一连击里第 n 个圈显示 n，超过 9 不回绕，新连击重新从 1 开始（D375）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, null)
  renderer.render(ruleset, 3000)
  const shown = circleContainers(stage).map(builtinNumber)
  assert.deepEqual(shown, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '1'])
})

test('内置外观：滑条头的数字是滑条自己在连击里的序号 + 1', async (t) => {
  // 圈(新连击) | 滑条(新连击) 圈：连击内序号 0 | 0 1 → 数字 1 | 1 2（点击序号 % 9 的旧算法会给 1 2 3）
  const map = HEADER + '100,100,3000,5,0,0:0:0:0:\n200,100,3200,6,0,L|300:100,1,100\n300,200,3400,1,0,0:0:0:0:\n'
  const { stage, renderer, ruleset } = await setup(t, map, null)
  renderer.render(ruleset, 3000)
  assert.deepEqual(circleContainers(stage).map(builtinNumber), ['1', '1', '2'])
})

test('皮肤有数字图集（default-0..9）：圈上画的是皮肤字形，纹理对应各数位，内置 Text 不显示', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files: digitFiles('default') })
  renderer.render(ruleset, 3000)
  const circles = circleContainers(stage)
  for (const c of circles) assert.equal(builtinNumber(c), null, '皮肤字形接管之后内置数字不显示')
  // 第 1、9、12 个圈：数字 1 / 9 / 12，字形的原生宽 = 30 + 2n
  assert.deepEqual(glyphSprites(circles[0]!).map((s) => (s.texture as Texture).width), [widthOfDigit(1)])
  assert.deepEqual(glyphSprites(circles[8]!).map((s) => (s.texture as Texture).width), [widthOfDigit(9)])
  assert.deepEqual(glyphSprites(circles[11]!).map((s) => (s.texture as Texture).width), [widthOfDigit(1), widthOfDigit(2)])
  // 新连击的圈重新从 1 开始
  assert.deepEqual(glyphSprites(circles[12]!).map((s) => (s.texture as Texture).width), [widthOfDigit(1)])
})

test('皮肤字形整体乘 0.8 再乘圈身缩放（半径 / OBJECT_RADIUS 64）× 画布缩放', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files: digitFiles('default') })
  renderer.render(ruleset, 3000)
  const row = glyphRowOf(circleContainers(stage)[0]!)!
  const canvasScale = createOsuPlayfieldTransform(WIDTH, HEIGHT).scale
  const radius = ruleset.circleStates[0]!.radius // CS 5：官方 OBJECT_RADIUS 64 × 缩放 0.5 × 取整补偿 1.00041
  assert.ok(Math.abs(radius - 32.01312) < 1e-4, `CS 5 的半径应是 32.01312，实际 ${radius}`)
  const expected = 0.8 * (radius / 64) * canvasScale // OsuLegacySkinTransformer.cs:259 × 圈身缩放
  assert.ok(Math.abs(row.scale.x - expected) < 1e-9, `字形行缩放：期望 ${expected}，实际 ${row.scale.x}`)
  assert.ok(Math.abs(row.scale.y - expected) < 1e-9)
})

test('字距随 HitCircleOverlap：缺省 -2（间距 +2，字形拉开）；声明 10 则间距 -10', async (t) => {
  const first = await setup(t, COMBO_MAP, { files: digitFiles('default') })
  first.renderer.render(first.ruleset, 3000)
  const defaultRow = glyphSprites(circleContainers(first.stage)[11]!) // 数字 "12"
  // Overlap = -2 → 间距 = +2：第二个字形的左边 = 第一个字形的宽 + 2
  assert.equal(defaultRow[1]!.x - defaultRow[0]!.x, widthOfDigit(1) + 2)
})

test('字距随 HitCircleOverlap：声明 10 → 间距 -10', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files: digitFiles('default'), ini: '[Fonts]\nHitCircleOverlap: 10\n' })
  renderer.render(ruleset, 3000)
  const sprites = glyphSprites(circleContainers(stage)[11]!)
  assert.equal(sprites[1]!.x - sprites[0]!.x, widthOfDigit(1) - 10)
})

test('HitCirclePrefix 自定前缀：字形取自 {前缀}-N', async (t) => {
  const files = digitFiles('num')
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files, ini: '[Fonts]\nHitCirclePrefix: num\n' })
  renderer.render(ruleset, 3000)
  assert.deepEqual(glyphSprites(circleContainers(stage)[4]!).map((s) => (s.texture as Texture).width), [widthOfDigit(5)])
})

test('单字显示宽超过 320（命中圈上限）按居中裁切到 320', async (t) => {
  const files = { ...digitFiles('default'), 'default-1.png': pngOfSize(500, 40) }
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files })
  renderer.render(ruleset, 3000)
  const sprite = glyphSprites(circleContainers(stage)[0]!)[0]!
  assert.equal(sprite.width, 320)
})

test('缺个别字形：{前缀}-? 回落；{前缀}-? 也没有则跳过那一位', async (t) => {
  // 只有 0、1、3-9 与 default-?（宽 17）：第 2 个圈的数字 "2" 回落成 -?
  const withFallback = await setup(t, COMBO_MAP, { files: { ...digitFiles('default', [0, 1, 3, 4, 5, 6, 7, 8, 9]), 'default-?.png': pngOfSize(17, 40) } })
  withFallback.renderer.render(withFallback.ruleset, 3000)
  assert.deepEqual(glyphSprites(circleContainers(withFallback.stage)[1]!).map((s) => (s.texture as Texture).width), [17])
})

test('缺个别字形且没有 -?：那一位被跳过（不占位）；数字 12 缺 2 时只剩 1', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files: digitFiles('default', [0, 1, 3, 4, 5, 6, 7, 8, 9]) })
  renderer.render(ruleset, 3000)
  const circles = circleContainers(stage)
  // 比较宽度（原生数字），不比较 Sprite 对象：失败时 Sprite 的循环引用会让断言的 diff 大到把进程撑爆（326 之前因此 OOM 挂了 200 多秒）。
  assert.deepEqual(glyphSprites(circles[1]!).map((s) => (s.texture as Texture).width), [], '数字 2 没有字形也没有回落：整行为空')
  assert.deepEqual(glyphSprites(circles[11]!).map((s) => (s.texture as Texture).width), [widthOfDigit(1)], '12 缺 2：只剩 1')
})

test('已知偏离：整套缺 default-0（官方沿链取 classic 的位图数字，本仓用内置数字替身）——画内置数字、不报错', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files: digitFiles('default', [1, 2, 3, 4, 5, 6, 7, 8, 9]) })
  renderer.render(ruleset, 3000)
  assert.deepEqual(circleContainers(stage).slice(0, 3).map(builtinNumber), ['1', '2', '3'])
  assert.deepEqual(glyphSprites(circleContainers(stage)[0]!), [])
})

test('测试钩子 __owLegacyGlyphs：皮肤路径读到每个圈的字形贴图名与文字；内置外观读到 Text 的文字', async (t) => {
  const skinned = await setup(t, COMBO_MAP, { files: digitFiles('default') })
  skinned.renderer.render(skinned.ruleset, 3000)
  const hook = (globalThis as unknown as { window: { __owLegacyGlyphs?: () => LegacyGlyphSnapshot } }).window.__owLegacyGlyphs
  assert.ok(hook, '渲染器应当已经把 __owLegacyGlyphs 装到 window 上')
  const snapshot = hook()
  assert.equal(snapshot.mode, 'osu')
  assert.equal(snapshot.entries.length, 13)
  const twelfth = snapshot.entries[11]!
  assert.equal(twelfth.mount, 'hitCircle')
  assert.equal(twelfth.kind, 'glyphs')
  assert.equal(twelfth.text, '12')
  assert.deepEqual(twelfth.glyphs.map((g) => g.textureName), ['default-1', 'default-2'])
  assert.ok(twelfth.bounds && twelfth.bounds.width > 0)
})

test('测试钩子 __owLegacyGlyphs：内置外观读到 Text 的文字', async (t) => {
  const { renderer, ruleset } = await setup(t, COMBO_MAP, null)
  renderer.render(ruleset, 3000)
  const hook = (globalThis as unknown as { window: { __owLegacyGlyphs?: () => LegacyGlyphSnapshot } }).window.__owLegacyGlyphs!
  const entries = hook().entries
  assert.deepEqual(entries.map((e) => [e.kind, e.text]).slice(8, 11), [['builtin', '9'], ['builtin', '10'], ['builtin', '11']])
})

test('皮肤字形跟着圈的淡入淡出（内置圈身 + 皮肤字形）：字形行沿父级相乘后的 alpha 等于圈片的 alpha', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files: digitFiles('default') })
  renderer.render(ruleset, 2000) // 第 0 个圈（3000）：AR5 的 preempt 1200、淡入 400 → 1800 起淡入，2000 时在中途
  const circle = circleContainers(stage)[0]!
  const host = numberHost(circle)
  const row = glyphRowOf(circle)!
  assert.ok(host.alpha > 0 && host.alpha < 1, `圈片 alpha 应在淡入中途，实际 ${host.alpha}`)
  assert.equal(host.alpha * row.alpha, host.alpha)
})

test('皮肤有 hitcircle 与数字图集：legacy 圈身，字形行 alpha 与 body 一致，内置 Text 不显示', async (t) => {
  const files = { ...digitFiles('default'), 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) }
  const { stage, renderer, ruleset } = await setup(t, COMBO_MAP, { files })
  renderer.render(ruleset, 2000)
  const circle = circleContainers(stage)[0]!
  const shakeBox = circle.children[0] as Container
  const body = shakeBox.children[1] as Sprite
  const row = glyphRowOf(circle)!
  assert.ok(body.alpha > 0 && body.alpha < 1, `body alpha 应在淡入中途，实际 ${body.alpha}`)
  assert.equal(row.alpha, body.alpha)
  assert.equal(builtinNumber(circle), null)
  assert.equal(glyphSprites(circle).length, 1) // 第 0 个圈显示 1
})
