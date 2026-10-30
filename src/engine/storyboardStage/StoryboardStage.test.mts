// 36c 2a：`StoryboardStage` 的单测——真实的 Pixi 场景树（无渲染器），真实的 `StoryboardTextureCache` 配假解码器。
// 断言的都是「画出来会是什么样」的可观察量：场景树里的在场集合与顺序、精灵的包围盒（视口坐标）、混合模式、tint、遮罩矩形、
// 池的规模、销毁后的状态。真实的像素合成（stencil 遮罩、加法混合、渲染组嵌套）只能在浏览器里验证（2b）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite } from 'pixi.js'
import { StoryboardStage } from './StoryboardStage.ts'
import { StoryboardTextureCache } from './textureCache.ts'
import { makeTexture, makeLayer, makeSprite, makeStoryboard, cmd, type SpriteSpec } from './fixtures.ts'
import { dimToTint } from '../backdrop/dimTransition.ts'
import type { Storyboard } from '../../storyboard/types.ts'
import { computeCanvas } from '../../storyboard/layout.ts'
import { resourceCounts } from '../backdrop/resourceCounts.ts'
import { spriteFramePaths } from './math.ts'

/** 素材字节 = [宽, 高]；解码 = 按字节造一个对应尺寸的纹理。 */
function makeCache(sizes: Record<string, [number, number]> = {}, fallback: [number, number] = [100, 50]) {
  const handles: Array<{ path: string; disposed: boolean }> = []
  const requested: string[] = []
  const cache = new StoryboardTextureCache({
    resolveAsset: (name) => {
      const [w, h] = sizes[name] ?? fallback
      return new Uint8Array([w, h])
    },
    decode: async (bytes) => {
      const texture = makeTexture(bytes[0], bytes[1])
      const record = { path: '', disposed: false }
      handles.push(record)
      return {
        texture,
        dispose() {
          record.disposed = true
          texture.destroy(true)
        },
      }
    },
  })
  const origRequest = cache.request.bind(cache)
  cache.request = (path: string) => {
    requested.push(path)
    origRequest(path)
  }
  return { cache, handles, requested }
}

async function readyStage(
  storyboard: Storyboard,
  options: { scope?: 'underlay' | 'overlay'; width?: number; height?: number; sizes?: Record<string, [number, number]>; layerRenderGroups?: boolean } = {},
) {
  const { cache, handles, requested } = makeCache(options.sizes)
  const paths = new Set<string>()
  for (const layer of storyboard.layers) for (const e of layer.elements) if (e.kind === 'sprite' || e.kind === 'animation') for (const p of spriteFramePaths(e)) paths.add(p)
  await cache.prefetch(paths)
  const stage = new StoryboardStage({
    storyboard,
    scope: options.scope ?? 'underlay',
    cache,
    width: options.width ?? 640,
    height: options.height ?? 480,
    layerRenderGroups: options.layerRenderGroups,
  })
  return { stage, cache, handles, requested }
}

const visibleFrom = (start: number, end: number, extra: Partial<Record<string, unknown>> = {}) => ({
  alpha: [cmd(start, start, 1, 1), cmd(end, end, 1, 1)],
  ...extra,
})

function oneSprite(spec: SpriteSpec, layer = 'Foreground'): Storyboard {
  return makeStoryboard([makeLayer(layer, [makeSprite({ ...spec, layer })])])
}

function layerHolder(stage: StoryboardStage, name: string): Container {
  const h = stage.root.getChildByLabel(`sb-layer:${name}`)
  assert.ok(h, `没有图层 ${name}`)
  return h
}

// ---------------------------------------------------------------------------
// 图层结构
// ---------------------------------------------------------------------------
test('图层：按 depth 降序摆在根下；underlay 不含 Overlay，overlay 只含 Overlay', async () => {
  const sb = makeStoryboard([
    makeLayer('Foreground', []),
    makeLayer('Overlay', []),
    makeLayer('Video', []),
    makeLayer('Pass', []),
    makeLayer('Background', []),
    makeLayer('Fail', []),
  ])
  const under = await readyStage(sb, { scope: 'underlay' })
  assert.deepEqual(under.stage.root.children.map((c) => c.label), ['sb-layer:Video', 'sb-layer:Background', 'sb-layer:Fail', 'sb-layer:Pass', 'sb-layer:Foreground'])
  const over = await readyStage(sb, { scope: 'overlay' })
  assert.deepEqual(over.stage.root.children.map((c) => c.label), ['sb-layer:Overlay'])
})

test('遮罩：普通层的 holder 挂着遮罩，Video 层没有；遮罩矩形 = 外层画布（1920×1080 视口 + 4:3 故事板 → x=240,w=1440）', async () => {
  const sb = makeStoryboard([makeLayer('Video', []), makeLayer('Background', []), makeLayer('Foreground', [])])
  const { stage } = await readyStage(sb, { width: 1920, height: 1080 })
  assert.ok(!layerHolder(stage, 'Video').mask, 'Video 层不遮罩')
  assert.ok(layerHolder(stage, 'Background').mask)
  assert.ok(layerHolder(stage, 'Foreground').mask)
  const state = stage.getState()
  const byName = Object.fromEntries(state.layers.map((l) => [l.name, l]))
  assert.equal(byName.Video.masked, false)
  assert.equal(byName.Video.maskRect, null)
  assert.deepEqual(byName.Background.maskRect, { x: 240, y: 0, width: 1440, height: 1080 })
  assert.deepEqual(byName.Foreground.maskRect, { x: 240, y: 0, width: 1440, height: 1080 })
  // 遮罩 Graphics 的实际几何跟着矩形走。
  const mask = layerHolder(stage, 'Foreground').mask as Container
  const b = mask.getLocalBounds()
  assert.deepEqual([b.x, b.y, b.width, b.height], [240, 0, 1440, 1080])
})

test('遮罩与内容变换随 resize 重算：宽屏故事板铺满 16:9 视口；视口变窄时按宽度缩放并上下居中', async () => {
  const sb = makeStoryboard([makeLayer('Foreground', [])], true)
  const { stage } = await readyStage(sb, { width: 1920, height: 1080 })
  assert.deepEqual(stage.getState().layers[0].maskRect, { x: 0, y: 0, width: 1920, height: 1080 })
  stage.resize(800, 800)
  const r = stage.getState().layers[0].maskRect!
  assert.ok(Math.abs(r.width - 800) < 1e-9 && Math.abs(r.height - 450) < 1e-9 && Math.abs(r.y - 175) < 1e-9)
  const content = layerHolder(stage, 'Foreground').getChildByLabel('sb-content:Foreground')!
  assert.ok(Math.abs(content.scale.x - 450 / 480) < 1e-12)
  // 内层 640×480 容器在 16:9 画布里水平居中：spriteOffsetX = offsetX + (widthPx − 640·scale)/2。
  assert.ok(Math.abs(content.position.x - (800 - 640 * (450 / 480)) / 2) < 1e-9)
})

test('渲染组：每层内容容器默认是渲染组，layerRenderGroups=false 时不是', async () => {
  const sb = makeStoryboard([makeLayer('Foreground', [])])
  assert.equal((await readyStage(sb)).stage.getState().layers[0].renderGroup, true)
  assert.equal((await readyStage(sb, { layerRenderGroups: false })).stage.getState().layers[0].renderGroup, false)
})

test('Video 槽：underlay 实例有，在 Video 层 holder 里、位于内容容器之前；overlay 实例没有', async () => {
  const sb = makeStoryboard([makeLayer('Video', []), makeLayer('Foreground', []), makeLayer('Overlay', [])])
  const under = await readyStage(sb, { scope: 'underlay' })
  const slot = under.stage.videoSlot
  assert.ok(slot)
  const holder = layerHolder(under.stage, 'Video')
  assert.equal(slot.parent, holder)
  assert.ok(holder.children.indexOf(slot) < holder.children.indexOf(holder.getChildByLabel('sb-content:Video')!))
  assert.equal((await readyStage(sb, { scope: 'overlay' })).stage.videoSlot, null)
  const rect = under.stage.getCanvasRect()
  assert.deepEqual(rect, { x: 0, y: 0, width: 640, height: 480 })
})

// ---------------------------------------------------------------------------
// 在场集合与求值
// ---------------------------------------------------------------------------
test('在场集合是时间的纯函数：进入前 0 个，区间内 1 个，离开后 0 个，倒着 seek 回来仍是 1 个', async () => {
  const sb = oneSprite({ commands: visibleFrom(1000, 3000) })
  const { stage } = await readyStage(sb)
  const counts: number[] = []
  for (const t of [500, 1500, 3500, 1500, 999, 1000, 2999, 3000]) {
    stage.update(t, true, 0)
    counts.push(stage.getState().layers[0].childCount)
  }
  assert.deepEqual(counts, [0, 1, 0, 1, 0, 1, 1, 0])
})

test('几何：居中原点的精灵，640×480 视口里包围盒 = 纹理尺寸、中心在 (x,y)；视口放大 2 倍后包围盒同比放大', async () => {
  const sb = oneSprite({ at: { x: 200, y: 100 }, commands: visibleFrom(0, 1000) })
  const a = await readyStage(sb)
  a.stage.update(500, true, 0)
  const s = a.stage.getState().sprites[0]
  assert.deepEqual(s.bounds, { x: 150, y: 75, width: 100, height: 50 })
  const b = await readyStage(sb, { width: 1280, height: 960 })
  b.stage.update(500, true, 0)
  assert.deepEqual(b.stage.getState().sprites[0].bounds, { x: 300, y: 150, width: 200, height: 100 })
})

test('几何：16:9 视口里 4:3 故事板的内层坐标 (0,0) 落在 spriteOffsetX 而不是视口左缘', async () => {
  const sb = oneSprite({ origin: 'TopLeft', at: { x: 0, y: 0 }, commands: visibleFrom(0, 1000) })
  const { stage } = await readyStage(sb, { width: 1920, height: 1080 })
  stage.update(500, true, 0)
  const s = stage.getState().sprites[0]
  // 4:3 画布在 1920×1080 里 offsetX=240，内层容器与画布同宽（4:3）→ 精灵 (0,0) 在视口 x=240。缩放 1080/480=2.25。
  assert.deepEqual(s.bounds, { x: 240, y: 0, width: 225, height: 112.5 })
})

test('旋转：90° 让 100×50 的居中精灵变成 50×100；缩放与向量缩放相乘', async () => {
  const rotated = await readyStage(oneSprite({ commands: { ...visibleFrom(0, 1000), rotation: [cmd(0, 0, 90, 90)] } }))
  rotated.stage.update(500, true, 0)
  const b = rotated.stage.getState().sprites[0]
  assert.equal(b.angle, 90)
  assert.ok(Math.abs(b.bounds.width - 50) < 1e-9 && Math.abs(b.bounds.height - 100) < 1e-9)
  const scaled = await readyStage(oneSprite({ commands: { ...visibleFrom(0, 1000), scale: [cmd(0, 0, 2, 2)], vectorScale: [cmd(0, 0, { x: 1, y: 0.5 }, { x: 1, y: 0.5 })] } }))
  scaled.stage.update(500, true, 0)
  const sc = scaled.stage.getState().sprites[0]
  assert.deepEqual(sc.scale, [2, 1])
  assert.ok(Math.abs(sc.bounds.width - 200) < 1e-9 && Math.abs(sc.bounds.height - 50) < 1e-9)
})

test('D188 原点镜像：左上角原点的精灵水平翻转后，包围盒仍是未翻转时的那个矩形（不偏到另一侧）', async () => {
  const base = { origin: 'TopLeft' as const, at: { x: 100, y: 100 } }
  const plain = await readyStage(oneSprite({ ...base, commands: visibleFrom(0, 1000) }))
  plain.stage.update(500, true, 0)
  const flipped = await readyStage(oneSprite({ ...base, commands: { ...visibleFrom(0, 1000), flipH: [cmd(0, 0, true, true)] } }))
  flipped.stage.update(500, true, 0)
  const negVec = await readyStage(oneSprite({ ...base, commands: { ...visibleFrom(0, 1000), vectorScale: [cmd(0, 0, { x: -1, y: 1 }, { x: -1, y: 1 })] } }))
  negVec.stage.update(500, true, 0)
  const both = await readyStage(oneSprite({ ...base, commands: { ...visibleFrom(0, 1000), flipH: [cmd(0, 0, true, true)], vectorScale: [cmd(0, 0, { x: -1, y: 1 }, { x: -1, y: 1 })] } }))
  both.stage.update(500, true, 0)
  const plainBox = plain.stage.getState().sprites[0].bounds
  assert.deepEqual(plainBox, { x: 100, y: 100, width: 100, height: 50 })
  const f = flipped.stage.getState().sprites[0]
  assert.deepEqual(f.bounds, plainBox, '翻转后矩形不变')
  assert.deepEqual(f.anchor, [1, 0], '原点镜像成右上')
  assert.equal(f.scale[0], -1)
  assert.deepEqual(negVec.stage.getState().sprites[0].bounds, plainBox, '负向量缩放同理')
  assert.deepEqual(both.stage.getState().sprites[0].bounds, plainBox, '翻转 + 负缩放 = 没翻，原点不调整')
  assert.deepEqual(both.stage.getState().sprites[0].anchor, [0, 0])
  // 垂直翻转：左上 → 左下。
  const vflip = await readyStage(oneSprite({ ...base, commands: { ...visibleFrom(0, 1000), flipV: [cmd(0, 0, true, true)] } }))
  vflip.stage.update(500, true, 0)
  assert.deepEqual(vflip.stage.getState().sprites[0].bounds, plainBox)
  assert.deepEqual(vflip.stage.getState().sprites[0].anchor, [0, 1])
})

test('D186 alpha：>1 取小数部分；恰为整数倍时不画；恰为 1 画满；低于阈值不画', async () => {
  const sb = oneSprite({ commands: { alpha: [cmd(0, 1000, 1.5, 1.5)] } })
  const a = await readyStage(sb)
  a.stage.update(10, true, 0)
  assert.ok(Math.abs(a.stage.getState().sprites[0].alpha - 0.5) < 1e-12, '1.5 → 0.5（旧实现 min(1,α) 会画满）')

  const cases: Array<[number, number | null]> = [
    [1, 1],
    [0.25, 0.25],
    [2, null],
    [3, null],
    [2.75, 0.75],
    [0, null],
    [0.00005, null],
    [0.00011, 0.00011],
  ]
  for (const [value, expected] of cases) {
    const { stage } = await readyStage(oneSprite({ commands: { alpha: [cmd(0, 1000, value, value)] } }))
    stage.update(10, true, 0)
    const sprites = stage.getState().sprites
    if (expected === null) assert.equal(sprites.length, 0, `alpha=${value} 应不画`)
    else {
      assert.equal(sprites.length, 1, `alpha=${value} 应画`)
      assert.ok(Math.abs(sprites[0].alpha - expected) < 1e-12, `alpha=${value} → ${sprites[0].alpha}`)
    }
  }
})

test('闪烁：alpha 命令从 0 线性升到 4，画出来的 alpha 是锯齿（每过 1 回绕）', async () => {
  const sb = oneSprite({ commands: { alpha: [cmd(0, 1000, 0, 4)] } })
  const { stage } = await readyStage(sb)
  const seen: number[] = []
  for (const t of [100, 400, 600, 900]) {
    stage.update(t, true, 0)
    const s = stage.getState().sprites[0]
    seen.push(s ? s.alpha : 0)
  }
  // 原值 0.4、1.6、2.4、3.6 → 0.4、0.6、0.4、0.6
  const expected = [0.4, 0.6, 0.4, 0.6]
  seen.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `t#${i}: ${v}`))
})

test('混合模式与颜色：additive → blendMode add；colour → tint（8 位）', async () => {
  const sb = oneSprite({ commands: { ...visibleFrom(0, 1000), additive: [cmd(0, 0, true, true)], colour: [cmd(0, 0, { r: 255, g: 128, b: 0 }, { r: 255, g: 128, b: 0 })] } })
  const { stage } = await readyStage(sb)
  stage.update(500, true, 0)
  const s = stage.getState().sprites[0]
  assert.equal(s.additive, true)
  assert.equal(s.tint, 0xff8000)
  const plain = await readyStage(oneSprite({ commands: visibleFrom(0, 1000) }))
  plain.stage.update(500, true, 0)
  assert.equal(plain.stage.getState().sprites[0].additive, false)
  assert.equal(plain.stage.getState().sprites[0].tint, 0xffffff)
})

test('动画：随时钟切帧，路径带序号；LoopForever 回绕；纹理取自对应帧', async () => {
  const sb = oneSprite({
    kind: 'animation',
    path: 'sb/boom.png',
    frameCount: 3,
    frameDelayMs: 100,
    loopType: 'LoopForever',
    commands: visibleFrom(1000, 5000),
  })
  const { stage } = await readyStage(sb, { sizes: { 'sb/boom0.png': [10, 10], 'sb/boom1.png': [20, 20], 'sb/boom2.png': [30, 30] } })
  const seen: Array<[string, number]> = []
  for (const t of [1000, 1099, 1100, 1250, 1300, 1450]) {
    stage.update(t, true, 0)
    const s = stage.getState().sprites[0]
    seen.push([s.path, s.bounds.width])
  }
  assert.deepEqual(seen, [
    ['sb/boom0.png', 10],
    ['sb/boom0.png', 10],
    ['sb/boom1.png', 20],
    ['sb/boom2.png', 30],
    ['sb/boom0.png', 10],
    ['sb/boom1.png', 20],
  ])
})

test('纹理未就绪：不画、只发起请求；就绪后下一帧出现；找不到素材的永远不画', async () => {
  const sb = makeStoryboard([makeLayer('Foreground', [makeSprite({ path: 'late.png', commands: visibleFrom(0, 1000) }), makeSprite({ path: 'gone.png', commands: visibleFrom(0, 1000) })])])
  const cache = new StoryboardTextureCache({
    resolveAsset: (name) => (name.startsWith('gone') ? undefined : new Uint8Array([40, 20])),
    decode: async (bytes) => {
      const texture = makeTexture(bytes[0], bytes[1])
      return { texture, dispose: () => texture.destroy(true) }
    },
  })
  const stage = new StoryboardStage({ storyboard: sb, scope: 'underlay', cache, width: 640, height: 480 })
  stage.update(500, true, 0)
  assert.equal(stage.getState().sprites.length, 0)
  assert.equal(cache.status('late.png'), 'loading', '精灵在场且纹理未就绪时必须发起请求')
  assert.equal(cache.status('gone.png'), 'missing', '找不到素材是同步确认的')
  await new Promise((r) => setTimeout(r, 5))
  stage.update(516, true, 0)
  assert.deepEqual(stage.getState().sprites.map((s) => s.path), ['late.png'])
  stage.update(532, true, 0)
  assert.deepEqual(stage.getState().sprites.map((s) => s.path), ['late.png'])
  stage.dispose()
  cache.dispose()
})

test('绘制顺序 = 元素顺序：中间的精灵离场再回来，仍按原顺序排', async () => {
  const sb = makeStoryboard([
    makeLayer('Foreground', [
      makeSprite({ path: 'a.png', commands: visibleFrom(0, 10000) }),
      makeSprite({ path: 'b.png', commands: visibleFrom(1000, 2000) }),
      makeSprite({ path: 'c.png', commands: visibleFrom(0, 10000) }),
    ]),
  ])
  const { stage } = await readyStage(sb)
  const order = (t: number): string[] => {
    stage.update(t, true, 0)
    return stage.getState().sprites.map((s) => s.path)
  }
  assert.deepEqual(order(500), ['a.png', 'c.png'])
  assert.deepEqual(order(1500), ['a.png', 'b.png', 'c.png'])
  assert.deepEqual(order(2500), ['a.png', 'c.png'])
  assert.deepEqual(order(1500), ['a.png', 'b.png', 'c.png'])
})

test('跨图层顺序：深度大的先画（Background 在 Foreground 下面）；同一时刻各层精灵各归各层', async () => {
  const sb = makeStoryboard([
    makeLayer('Foreground', [makeSprite({ path: 'fg.png', layer: 'Foreground', commands: visibleFrom(0, 1000) })]),
    makeLayer('Background', [makeSprite({ path: 'bg.png', layer: 'Background', commands: visibleFrom(0, 1000) })]),
  ])
  const { stage } = await readyStage(sb)
  stage.update(500, true, 0)
  assert.deepEqual(stage.getState().sprites.map((s) => `${s.layer}:${s.path}`), ['Background:bg.png', 'Foreground:fg.png'])
})

test('池：反复进出场不增长——同时在场最多 1 个，则壳总数恒为 1', async () => {
  const sprites = []
  for (let i = 0; i < 40; i++) sprites.push(makeSprite({ path: `s${i % 4}.png`, commands: visibleFrom(i * 100, i * 100 + 90) }))
  const { stage } = await readyStage(makeStoryboard([makeLayer('Foreground', sprites)]))
  let maxLive = 0
  for (let t = 0; t < 4200; t += 7) {
    stage.update(t, true, 0)
    const l = stage.getState().layers[0]
    maxLive = Math.max(maxLive, l.aliveCount)
    assert.ok(l.aliveCount + l.poolSize <= 2, `t=${t}: 在场 ${l.aliveCount} + 池 ${l.poolSize}`)
  }
  assert.equal(maxLive, 1)
})

test('Fail / Pass 层随 passing 显隐（官方 health ≥ 0.5）；隐藏的层不求值', async () => {
  const sb = makeStoryboard([
    makeLayer('Fail', [makeSprite({ path: 'f.png', layer: 'Fail', commands: visibleFrom(0, 1000) })]),
    makeLayer('Pass', [makeSprite({ path: 'p.png', layer: 'Pass', commands: visibleFrom(0, 1000) })]),
    makeLayer('Foreground', [makeSprite({ path: 'x.png', commands: visibleFrom(0, 1000) })]),
  ])
  const { stage } = await readyStage(sb)
  const visibleLayers = (passing: boolean): string[] => {
    stage.update(500, passing, 0)
    return stage.getState().layers.filter((l) => l.visible).map((l) => l.name)
  }
  assert.deepEqual(visibleLayers(true), ['Pass', 'Foreground'])
  assert.deepEqual(visibleLayers(false), ['Fail', 'Foreground'])
  assert.deepEqual(visibleLayers(true), ['Pass', 'Foreground'])
  const sprites = stage.getState().sprites
  assert.deepEqual(sprites.map((s) => s.layer), ['Pass', 'Foreground'])
})

// ---------------------------------------------------------------------------
// dim
// ---------------------------------------------------------------------------
test('dim：root.tint = Gray(1-dim)；snap 立即到位；retarget 走 OutQuint，update 的返回值 = 色调有变化或过渡进行中', async () => {
  const { stage } = await readyStage(oneSprite({ commands: visibleFrom(0, 1000) }))
  stage.setDim(0.7, 0, { snap: true })
  assert.equal(stage.update(10, true, 0), true, '色调从初值（白）变到 dim 后的灰，那一帧要重画')
  assert.equal(stage.root.tint, 0x4d4d4d)
  assert.equal(stage.update(10, true, 16), false, '稳态：没有变化')
  stage.setDim(0, 1000, { durationMs: 800 })
  assert.equal(stage.update(10, true, 1400), true)
  assert.equal(stage.root.tint, dimToTint(0.7 - 0.7 * 0.96875))
  assert.equal(stage.update(10, true, 1800), true, '走完的那一帧 tint 仍然变到终值，要重画')
  assert.equal(stage.root.tint, 0xffffff)
  assert.equal(stage.update(10, true, 1816), false)
  assert.equal(stage.getState().dim, 0)
})

test('dim 对加法精灵同样生效：tint 在根容器上，加法精灵的混合发生在已经被乘过的颜色上', async () => {
  const { stage } = await readyStage(oneSprite({ commands: { ...visibleFrom(0, 1000), additive: [cmd(0, 0, true, true)] } }))
  stage.setDim(0.7, 0, { snap: true })
  stage.update(10, true, 0)
  const s = stage.getState().sprites[0]
  assert.equal(s.additive, true)
  assert.equal(stage.getState().tint, 0x4d4d4d)
  // 精灵自己的 tint 保持白色——dim 不是写进每个精灵，而是整个容器相乘。
  assert.equal(s.tint, 0xffffff)
})

// ---------------------------------------------------------------------------
// 销毁
// ---------------------------------------------------------------------------
test('dispose：场景树清空、精灵销毁、纹理不被销毁（归缓存）、从父节点摘掉、可重复调用', async () => {
  const sb = makeStoryboard([
    makeLayer('Foreground', [makeSprite({ path: 'a.png', commands: visibleFrom(0, 1000) }), makeSprite({ path: 'b.png', commands: visibleFrom(0, 500) })]),
  ])
  const { stage, cache, handles } = await readyStage(sb)
  let spriteDestroyCalls = 0
  const originalDestroy = Sprite.prototype.destroy
  Sprite.prototype.destroy = function (this: Sprite, ...args: Parameters<typeof originalDestroy>) {
    spriteDestroyCalls++
    return originalDestroy.apply(this, args)
  }
  const sharedTextures = ['a.png', 'b.png'].map((p) => cache.get(p)!)
  const parent = new Container()
  parent.addChild(stage.root)
  stage.update(250, true, 0)
  stage.update(750, true, 0) // 一个在场、一个回池
  const ownedSprites = [...stage.root.getChildByLabel('sb-layer:Foreground')!.getChildByLabel('sb-content:Foreground')!.children]
  assert.equal(ownedSprites.length, 1)
  try {
    stage.dispose()
    stage.dispose()
  } finally {
    Sprite.prototype.destroy = originalDestroy
  }
  assert.equal(spriteDestroyCalls, 2, '在场的与回池的壳都必须销毁，且各销毁一次')
  assert.equal(parent.children.length, 0)
  assert.equal(stage.root.destroyed, true)
  assert.ok(ownedSprites.every((s) => s.destroyed))
  assert.ok(handles.every((h) => !h.disposed), '纹理归缓存，stage 不得销毁')
  assert.ok(sharedTextures.length === 2 && sharedTextures.every((t) => !t.destroyed), '精灵销毁（含 texture 选项）不得连带销毁缓存里的纹理')
  assert.equal(stage.update(0, true, 0), false)
  assert.equal(stage.getState().layers.length, 0)
  cache.dispose()
  assert.ok(handles.every((h) => h.disposed))
})

test('空故事板与全空图层：不抛、没有在场精灵', async () => {
  const { stage } = await readyStage(makeStoryboard([]))
  stage.update(1000, true, 0)
  assert.deepEqual(stage.getState().layers, [])
  const empty = await readyStage(makeStoryboard([makeLayer('Foreground', [])]))
  empty.stage.update(1000, true, 0)
  assert.equal(empty.stage.getState().sprites.length, 0)
})

test('视口尺寸为 0 时整个根隐藏、不求值；恢复后再出现', async () => {
  const { stage } = await readyStage(oneSprite({ commands: visibleFrom(0, 1000) }))
  stage.resize(0, 0)
  assert.equal(stage.root.visible, false)
  assert.equal(stage.getCanvasRect(), null)
  assert.equal(stage.getState().canvas, null)
  stage.update(500, true, 0)
  assert.equal(stage.getState().sprites.length, 0)
  stage.resize(640, 480)
  assert.equal(stage.root.visible, true)
  stage.update(500, true, 0)
  assert.equal(stage.getState().sprites.length, 1)
})

test('随机 seek 序列：子节点永远 = 在场元素按元素顺序（小变动走差量、大变动走整体重建，两条路径都被走到）', async () => {
  let seed = 1234567
  const rand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  const N = 240
  const life: Array<[number, number]> = []
  const sprites = []
  for (let i = 0; i < N; i++) {
    const start = Math.floor(rand() * 20000)
    const end = start + 200 + Math.floor(rand() * 4000)
    life.push([start, end])
    // 每个精灵一个独立路径，状态里的 path 就是它的身份。
    sprites.push(makeSprite({ path: `e${i}.png`, commands: visibleFrom(start, end) }))
  }
  const { stage } = await readyStage(makeStoryboard([makeLayer('Foreground', sprites)]), { sizes: Object.fromEntries(sprites.map((s) => [s.path, [8, 8] as [number, number]])) })
  const aliveAt = (t: number): string[] => {
    const out: string[] = []
    for (let i = 0; i < N; i++) if (t >= life[i][0] && t < life[i][1]) out.push(`e${i}.png`)
    return out
  }
  let t = 0
  let bigJumps = 0
  let smallSteps = 0
  for (let step = 0; step < 600; step++) {
    if (rand() < 0.1) {
      t = Math.floor(rand() * 24000)
      bigJumps++
    } else {
      t += Math.floor(rand() * 60)
      smallSteps++
    }
    stage.update(t, true, 0)
    const state = stage.getState(10000)
    const expected = aliveAt(t)
    assert.deepEqual(state.sprites.map((s) => s.path), expected, `t=${t}`)
    assert.equal(state.layers[0].childCount, expected.length)
    assert.equal(state.layers[0].aliveCount, expected.length)
  }
  assert.ok(bigJumps > 20 && smallSteps > 400)
  const syncs = stage.getState().layers[0].syncs
  assert.ok(syncs.incremental > 50, `差量路径被走到 ${syncs.incremental} 次`)
  assert.ok(syncs.rebuild > 5, `整体重建路径被走到 ${syncs.rebuild} 次`)
})

test('同步路径的选择：少量进出场走差量，同一帧进场超过阈值才整体重建', async () => {
  const few = makeStoryboard([makeLayer('Foreground', [makeSprite({ path: 'a.png', commands: visibleFrom(100, 200) }), makeSprite({ path: 'b.png', commands: visibleFrom(300, 400) })])])
  const f = await readyStage(few)
  for (const t of [0, 150, 250, 350, 450]) f.stage.update(t, true, 0)
  assert.deepEqual(f.stage.getState().layers[0].syncs, { incremental: 4, rebuild: 0 })

  const many = makeStoryboard([makeLayer('Foreground', Array.from({ length: 60 }, (_, i) => makeSprite({ path: `m${i}.png`, commands: visibleFrom(100, 200) })))])
  const m = await readyStage(many)
  m.stage.update(0, true, 0)
  m.stage.update(150, true, 0)
  assert.equal(m.stage.getState(1000).layers[0].childCount, 60)
  assert.deepEqual(m.stage.getState().layers[0].syncs, { incremental: 0, rebuild: 1 })
  m.stage.update(250, true, 0)
  assert.deepEqual(m.stage.getState().layers[0].syncs, { incremental: 0, rebuild: 2 }, '60 个同帧离场也超过阈值')
  assert.equal(m.stage.getState().layers[0].childCount, 0)
})

test('隐藏的层与完全隐藏的故事板都不求值：没有任何素材请求发生', async () => {
  const sb = makeStoryboard([
    makeLayer('Fail', [makeSprite({ path: 'f.png', layer: 'Fail', commands: visibleFrom(0, 1000) })]),
    makeLayer('Pass', [makeSprite({ path: 'p.png', layer: 'Pass', commands: visibleFrom(0, 1000) })]),
  ])
  const { cache, requested } = makeCache()
  const stage = new StoryboardStage({ storyboard: sb, scope: 'underlay', cache, width: 640, height: 480 })
  stage.update(500, true, 0)
  assert.deepEqual([...requested], ['p.png'], 'passing 时 Fail 层被隐藏，不求值、不请求素材')
  stage.update(500, false, 0)
  assert.deepEqual([...requested].sort(), ['f.png', 'p.png'])

  const hidden = makeCache()
  const stage2 = new StoryboardStage({ storyboard: sb, scope: 'underlay', cache: hidden.cache, width: 640, height: 480 })
  stage2.setShown(false, 0, { snap: true })
  stage2.update(500, true, 0) // alpha 从 1 变到 0 的那一帧允许求值
  hidden.requested.length = 0
  stage2.update(500, true, 16)
  stage2.update(900, true, 32)
  assert.deepEqual(hidden.requested, [], '完全隐藏且色调不再变化：不求值')
  stage2.setShown(true, 48, { snap: true })
  stage2.update(500, true, 48)
  assert.deepEqual([...hidden.requested], ['p.png'])
})

test('snap 会终止进行中的 dim 过渡（目标相同也一样）；setShown(true) 能从隐藏恢复', async () => {
  const { stage } = await readyStage(oneSprite({ commands: visibleFrom(0, 100000) }))
  stage.setDim(0.7, 0, { durationMs: 800 })
  assert.equal(stage.update(10, true, 100), true)
  stage.setDim(0.7, 100, { snap: true })
  assert.equal(stage.update(10, true, 100), true, 'tint 从过渡中间值跳到终值')
  assert.equal(stage.update(10, true, 116), false, 'snap 之后过渡不再进行')
  assert.equal(stage.root.tint, dimToTint(0.7))

  stage.setShown(false, 200, { snap: true })
  stage.update(10, true, 200)
  assert.equal(stage.root.alpha, 0)
  stage.setShown(true, 300, { durationMs: 800 })
  assert.equal(stage.update(10, true, 400), true)
  assert.ok(stage.root.alpha > 0 && stage.root.alpha < 1)
  assert.equal(stage.update(10, true, 1100), true)
  assert.equal(stage.update(10, true, 1116), false)
  assert.equal(stage.root.alpha, 1)
  assert.equal(stage.getState().shown, true)
})

test('getState：maxSprites 封顶；canvas / passing 如实回报', async () => {
  const sprites = [0, 1, 2].map((i) => makeSprite({ path: `s${i}.png`, commands: visibleFrom(0, 1000) }))
  const { stage } = await readyStage(makeStoryboard([makeLayer('Foreground', sprites)]), { width: 1920, height: 1080 })
  stage.update(500, false, 0)
  assert.equal(stage.getState(2).sprites.length, 2)
  assert.equal(stage.getState().sprites.length, 3)
  const state = stage.getState()
  assert.equal(state.passing, false)
  assert.deepEqual(state.canvas, computeCanvas(1920, 1080, 4 / 3))
  assert.equal(state.scope, 'underlay')
  assert.equal(state.texture.ready, 3)
})

test('销毁后的调用：update 为 false（即使有进行中的过渡）、resize 不复活画布、全部子容器与遮罩都已销毁', async () => {
  const sb = makeStoryboard([makeLayer('Video', []), makeLayer('Foreground', [makeSprite({ path: 'a.png', commands: visibleFrom(0, 1000) })])])
  const { stage } = await readyStage(sb)
  stage.setDim(1, 0, { durationMs: 800 })
  stage.update(10, true, 100)
  const parts: Container[] = []
  for (const holder of stage.root.children) parts.push(holder, ...holder.children)
  assert.ok(parts.length >= 6, 'Video 层（holder、槽、内容）与 Foreground 层（holder、遮罩、内容）')
  stage.dispose()
  assert.ok(parts.every((p) => p.destroyed), '每个层容器、遮罩、内容容器、槽都要销毁')
  assert.equal(stage.update(10, true, 200), false)
  stage.resize(1280, 720)
  assert.equal(stage.getCanvasRect(), null)
  assert.equal(stage.getState().canvas, null)
  stage.setDim(0, 0)
  stage.setShown(false, 0)
})

test('图层里没有任何元素（编译表里没有该层的条目）也能建、能更新、能销毁', async () => {
  const sb = makeStoryboard([makeLayer('Background', []), makeLayer('Foreground', [])])
  const { stage } = await readyStage(sb)
  stage.update(0, true, 0)
  assert.deepEqual(stage.getState().layers.map((l) => l.entryCount), [0, 0])
  stage.dispose()
})

test('ShowDimContent：setShown(false) 后根 alpha 走 OutQuint 降到 0，完全隐藏且过渡结束后不再求值；重新显示的第一帧立即正确（纯函数，无需追赶）', async () => {
  const { stage } = await readyStage(oneSprite({ commands: visibleFrom(0, 100000) }))
  stage.update(1000, true, 0)
  assert.equal(stage.getState().layers[0].aliveCount, 1)
  assert.equal(stage.getState().shown, true)

  stage.setShown(false, 2000, { durationMs: 800 })
  assert.equal(stage.update(2400, true, 2400), true)
  assert.ok(Math.abs(stage.root.alpha - (1 - 0.96875)) < 1e-12)
  assert.equal(stage.getState().shown, false)
  assert.equal(stage.update(2800, true, 2800), true, 'alpha 走到 0 的那一帧')
  assert.equal(stage.update(2816, true, 2816), false)
  assert.equal(stage.root.alpha, 0)

  // 隐藏期间跳到别处：不求值，在场数保持上一次的值。
  stage.update(50000, true, 3000)
  assert.equal(stage.getState().layers[0].aliveCount, 1, '隐藏期间不求值')
  stage.setShown(true, 4000, { snap: true })
  stage.update(50000, true, 4000)
  assert.equal(stage.root.alpha, 1)
  assert.equal(stage.getState().sprites.length, 1)
  assert.equal(stage.getState().sprites[0].path, 'sb/a.png')
})

test('同一帧一个离场一个进场：被摘下的壳不得被同帧进场的元素复用，顺序保持元素顺序', async () => {
  const sb = makeStoryboard([
    makeLayer('Foreground', [
      makeSprite({ path: 'a.png', commands: visibleFrom(0, 100) }), // 0：t=100 离场
      makeSprite({ path: 'c.png', commands: visibleFrom(0, 10000) }), // 1
      makeSprite({ path: 'd.png', commands: visibleFrom(0, 10000) }), // 2
      makeSprite({ path: 'b.png', commands: visibleFrom(100, 10000) }), // 3：t=100 进场
    ]),
  ])
  const { stage } = await readyStage(sb)
  stage.update(50, true, 0)
  assert.deepEqual(stage.getState().sprites.map((s) => s.path), ['a.png', 'c.png', 'd.png'])
  const before = [...stage.root.getChildByLabel('sb-layer:Foreground')!.getChildByLabel('sb-content:Foreground')!.children]
  stage.update(100, true, 0)
  assert.deepEqual(stage.getState().sprites.map((s) => s.path), ['c.png', 'd.png', 'b.png'])
  const after = stage.root.getChildByLabel('sb-layer:Foreground')!.getChildByLabel('sb-content:Foreground')!.children
  assert.equal(after.length, 3)
  assert.ok(!after.includes(before[0]), '离场的 a 的壳不能立刻变成进场的 b（同帧不复用）')
  stage.update(150, true, 0) // 下一帧起可以复用
  stage.update(5000, true, 0)
  assert.deepEqual(stage.getState().sprites.map((s) => s.path), ['c.png', 'd.png', 'b.png'])
})

test('资源计数：精灵壳按「曾同时在场的最大数」创建（池复用不涨），销毁后回到基线', async () => {
  const base = resourceCounts().stageSprites
  const sb = makeStoryboard([
    makeLayer('Foreground', [
      makeSprite({ path: 'a.png', commands: visibleFrom(0, 100) }),
      makeSprite({ path: 'b.png', commands: visibleFrom(0, 100) }),
      makeSprite({ path: 'c.png', commands: visibleFrom(200, 300) }),
    ]),
  ])
  const { stage } = await readyStage(sb)
  stage.update(50, true, 0)
  assert.equal(resourceCounts().stageSprites - base, 2)
  stage.update(250, true, 0) // a、b 同帧离场、c 进场：同帧摘下的壳不复用，所以多建 1 个
  assert.equal(resourceCounts().stageSprites - base, 3)
  stage.update(50, true, 0)
  stage.update(250, true, 0)
  stage.update(50, true, 0)
  assert.equal(resourceCounts().stageSprites - base, 3, '之后来回进出场全部从池里取，不再新建')
  stage.dispose()
  assert.equal(resourceCounts().stageSprites - base, 0)
})
