// 43q 段 1：选歌页换图的交叉淡化——每一刻两层的不透明度（纯函数）。
// 官方 `BackgroundScreenBeatmap.cs:104-118`：旧图 `FadeOut(250)`（缓动 None = 线性）后 `Expire()`；新图 `FadeInFromZero(500, Easing.OutQuint)`。
// 期望值全部手算（OutQuint(t) = 1 − (1 − t)^5），不拿被测函数的中间结果算期望。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crossfadeAlphas, expireLayers, layerAlpha, swapLayers, type CrossfadeLayer } from './backgroundCrossfade.ts'

const near = (actual: number, expected: number, msg?: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${msg ?? ''} 实际 ${actual}，期望 ${expected}`)

test('换图开始那一刻：旧图满不透明度、新图 0', () => {
  assert.deepEqual(crossfadeAlphas({ startMs: 1000, nowMs: 1000 }), { outgoing: 1, incoming: 0 })
})

test('开始前（时钟比起点早）夹在起点值，不外推', () => {
  assert.deepEqual(crossfadeAlphas({ startMs: 1000, nowMs: 900 }), { outgoing: 1, incoming: 0 })
})

test('125 ms：旧图线性掉到 0.5；新图 OutQuint(0.25) = 1 − 0.75^5 = 0.7626953125', () => {
  const a = crossfadeAlphas({ startMs: 1000, nowMs: 1125 })
  near(a.outgoing, 0.5, '旧图')
  near(a.incoming, 0.7626953125, '新图')
})

test('250 ms：旧图正好到 0；新图 OutQuint(0.5) = 1 − 0.5^5 = 0.96875', () => {
  const a = crossfadeAlphas({ startMs: 1000, nowMs: 1250 })
  near(a.outgoing, 0, '旧图')
  near(a.incoming, 0.96875, '新图')
})

test('500 ms：新图正好到 1；之后都停在 1 与 0', () => {
  assert.deepEqual(crossfadeAlphas({ startMs: 1000, nowMs: 1500 }), { outgoing: 0, incoming: 1 })
  assert.deepEqual(crossfadeAlphas({ startMs: 1000, nowMs: 9000 }), { outgoing: 0, incoming: 1 })
})

test('中途换图：旧图从「当时的不透明度」接着线性淡出，不是从 1 重来', () => {
  // 新图在第 125 ms 时是 0.7626953125，它变成旧图后再过 125 ms（淡出总长 250 的一半）剩一半。
  const a = crossfadeAlphas({ startMs: 5000, nowMs: 5125, outgoingFromAlpha: 0.7626953125 })
  near(a.outgoing, 0.38134765625)
})

// ---- 层的集合：同时存在的图不超过两张，被挤掉的交给调用方撤销 --------------------------------------------------------------

type L = CrossfadeLayer<string>
const names = (layers: readonly L[]) => layers.map((l) => l.item)

test('第一张图：从 0 淡入，没有旧图可淡出', () => {
  const { layers, dropped } = swapLayers<string>([], 'A', 1000)
  assert.deepEqual(names(layers), ['A'])
  assert.deepEqual(dropped, [])
  assert.equal(layerAlpha(layers[0]!, 1000), 0)
  near(layerAlpha(layers[0]!, 1250), 0.96875)
  assert.equal(layerAlpha(layers[0]!, 1500), 1)
})

test('换图：旧图（原本满）250 ms 线性淡出，新图 500 ms 淡入，两层同时存在', () => {
  const first = swapLayers<string>([], 'A', 0).layers
  const { layers, dropped } = swapLayers(first, 'B', 2000)
  assert.deepEqual(names(layers), ['A', 'B'])
  assert.deepEqual(dropped, [])
  near(layerAlpha(layers[0]!, 2125), 0.5, 'A 淡出')
  near(layerAlpha(layers[1]!, 2125), 0.7626953125, 'B 淡入')
})

test('快速连换：正在淡入的那张接着变旧图，更早的旧图直接挤掉并交给调用方撤销', () => {
  const afterA = swapLayers<string>([], 'A', 1000).layers
  const afterB = swapLayers(afterA, 'B', 1125).layers // A 在 1125 时是 0.7626953125，开始淡出
  near(layerAlpha(afterB[0]!, 1125), 0.7626953125)
  // 1200：B 淡入了 75 ms，OutQuint(0.15) = 1 − 0.85^5 = 0.5562946875
  const { layers, dropped } = swapLayers(afterB, 'C', 1200)
  assert.deepEqual(dropped, ['A'])
  assert.deepEqual(names(layers), ['B', 'C'])
  near(layerAlpha(layers[0]!, 1200), 0.5562946875, 'B 从当前值开始淡出')
  assert.equal(layerAlpha(layers[1]!, 1200), 0, 'C 从 0 开始')
  assert.ok(layers.length <= 2)
})

test('换成「没有图」：当前图淡出，没有新层（底下的兜底渐变露出来）', () => {
  const afterA = swapLayers<string>([], 'A', 0).layers
  const { layers, dropped } = swapLayers(afterA, null, 3000)
  assert.deepEqual(names(layers), ['A'])
  assert.deepEqual(dropped, [])
  near(layerAlpha(layers[0]!, 3125), 0.5)
})

test('已经在淡出的旧图，遇到下一次换图不重新计时', () => {
  const afterA = swapLayers<string>([], 'A', 0).layers
  const fading = swapLayers(afterA, null, 3000).layers // A 在 3000 开始淡出
  const { layers } = swapLayers(fading, 'B', 3100)
  assert.deepEqual(names(layers), ['A', 'B'])
  near(layerAlpha(layers[0]!, 3100), 0.6, 'A 仍按 3000 起的 250 ms 线性：100/250 → 0.6')
})

test('没有图也没有层：什么都不发生', () => {
  const { layers, dropped } = swapLayers<string>([], null, 10)
  assert.deepEqual(layers, [])
  assert.deepEqual(dropped, [])
})

test('instant（过渡屏用，观感不变）：不做淡入淡出，新图立刻满、旧图全部交出', () => {
  const afterA = swapLayers<string>([], 'A', 0, true).layers
  assert.equal(layerAlpha(afterA[0]!, 0), 1)
  const { layers, dropped } = swapLayers(afterA, 'B', 50, true)
  assert.deepEqual(names(layers), ['B'])
  assert.deepEqual(dropped, ['A'])
  assert.equal(layerAlpha(layers[0]!, 50), 1)
})

test('expireLayers：淡出满 250 ms 才移除；还没满的原样留着', () => {
  const afterA = swapLayers<string>([], 'A', 0).layers
  const afterB = swapLayers(afterA, 'B', 2000).layers
  const early = expireLayers(afterB, 2249)
  assert.deepEqual(names(early.layers), ['A', 'B'])
  assert.deepEqual(early.dropped, [])
  const late = expireLayers(afterB, 2250)
  assert.deepEqual(names(late.layers), ['B'])
  assert.deepEqual(late.dropped, ['A'])
})
