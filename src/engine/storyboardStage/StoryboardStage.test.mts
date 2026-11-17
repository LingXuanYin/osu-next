// 36c 2a：`StoryboardStage` 的单测——真实的 Pixi 场景树（无渲染器），真实的 `StoryboardTextureCache` 配假解码器。
// 断言的都是「画出来会是什么样」的可观察量：场景树里的在场集合与顺序、精灵的包围盒（视口坐标）、混合模式、tint、遮罩矩形、
// 池的规模、销毁后的状态。真实的像素合成（stencil 遮罩、加法混合、渲染组嵌套）只能在浏览器里验证（2b）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite } from 'pixi.js'
import { StoryboardStage } from './StoryboardStage.ts'
import { StoryboardTextureCache } from './textureCache.ts'
import { makeTexture, makeLayer, makeSprite, makeStoryboard, makeVideoElement, makeVideoHost, cmd, type SpriteSpec } from './fixtures.ts'
import type { StoryboardVideoOptions } from './storyboardVideoEntity.ts'
import type { StoryboardVideo } from '../../storyboard/types.ts'
import { dimToTint } from '../backdrop/dimTransition.ts'
import type { Storyboard } from '../../storyboard/types.ts'
import { computeCanvas } from '../../storyboard/layout.ts'
import { resourceCounts } from '../backdrop/resourceCounts.ts'
import { spriteFramePaths } from './math.ts'
import { StoryboardFramePlan } from '../../storyboard/spriteFrames.ts'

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
  options: { scope?: 'underlay' | 'overlay'; width?: number; height?: number; sizes?: Record<string, [number, number]>; layerRenderGroups?: boolean; resolveVideo?: (video: StoryboardVideo) => StoryboardVideoOptions | null; shown?: boolean } = {},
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
    resolveVideo: options.resolveVideo,
    shown: options.shown,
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
  // Foreground 里放一个精灵：官方 onlyHasVideoElements 对空故事板为真（All() 对空集），空的会是 16:9 画布（DrawableStoryboard.cs:68-70）
  const sb = makeStoryboard([makeLayer('Video', []), makeLayer('Background', []), makeLayer('Foreground', [makeSprite({ commands: visibleFrom(0, 100) })])])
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
  const sb = makeStoryboard([makeLayer('Video', []), makeLayer('Foreground', [makeSprite({ commands: visibleFrom(0, 100) })]), makeLayer('Overlay', [])])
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

test('D374：帧数 ≤ 0 的动画不画、不请求任何素材（官方 `TextureAnimation` 没有帧、精灵没有贴图）；生命周期照常（同层别的精灵不受影响）', async () => {
  const sb = makeStoryboard([
    makeLayer('Foreground', [
      makeSprite({ kind: 'animation', path: 'sb/zero.png', frameCount: 0, frameDelayMs: 100, commands: visibleFrom(0, 5000) }),
      makeSprite({ kind: 'animation', path: 'sb/neg.png', frameCount: -3, frameDelayMs: 100, commands: visibleFrom(0, 5000) }),
      makeSprite({ path: 'sb/plain.png', commands: visibleFrom(0, 5000) }),
    ]),
  ])
  const { stage, requested } = await readyStage(sb)
  for (const t of [0, 1000, 4999]) {
    stage.update(t, true, 0)
    assert.deepEqual(stage.getState().sprites.map((s) => s.path), ['sb/plain.png'], `t=${t}`)
  }
  assert.ok(!requested.some((p) => p.includes('zero') || p.includes('neg')), `不该为没有帧的动画请求素材：${requested.join(',')}`)
})

// 37c：`UseSkinSprites` 的帧计划与来自皮肤的纹理（官方 `DrawableStoryboardAnimation.skinSourceChanged`：帧数取皮肤里连续有几张，不看 FrameCount）。
async function skinStage(storyboard: Storyboard, skinTextures: Record<string, { size: [number, number]; scaleAdjust?: number }>) {
  const skin = {
    has: (name: string) => name in skinTextures,
    texture: (name: string) => (name in skinTextures ? { bytes: new Uint8Array(skinTextures[name].size), mime: 'image/png', scaleAdjust: skinTextures[name].scaleAdjust ?? 1 } : undefined),
  }
  const cache = new StoryboardTextureCache({
    resolveAsset: () => new Uint8Array([100, 50]),
    decode: async (bytes) => {
      const texture = makeTexture(bytes[0], bytes[1])
      return { texture, dispose: () => texture.destroy(true) }
    },
    skin,
  })
  const frames = new StoryboardFramePlan(skin)
  const paths = new Set<string>()
  for (const layer of storyboard.layers) for (const e of layer.elements) if (e.kind === 'sprite' || e.kind === 'animation') for (const p of frames.framesOf(e)) paths.add(p)
  await cache.prefetch(paths)
  const stage = new StoryboardStage({ storyboard, scope: 'underlay', cache, frames, width: 640, height: 480 })
  return { stage, cache }
}

test('UseSkinSprites 动画：帧数取皮肤里的（2 张），循环周期按 2 帧算而不是 FrameCount（9）；每帧的纹理取自皮肤', async () => {
  const sb = oneSprite({ kind: 'animation', path: 'boom.png', frameCount: 9, frameDelayMs: 100, loopType: 'LoopForever', commands: visibleFrom(1000, 5000) })
  const { stage } = await skinStage(sb, { boom0: { size: [10, 10] }, boom1: { size: [20, 20] } })
  const seen: Array<[string, number]> = []
  for (const t of [1000, 1100, 1200, 1300]) {
    stage.update(t, true, 0)
    const s = stage.getState().sprites[0]
    seen.push([s.path, s.bounds.width])
  }
  assert.deepEqual(seen, [
    ['skin:boom0', 10],
    ['skin:boom1', 20],
    ['skin:boom0', 10],
    ['skin:boom1', 20],
  ])
})

test('UseSkinSprites 动画：FrameCount 为 0 时官方照样取皮肤的帧（走皮肤那一支，不看 FrameCount）', async () => {
  const sb = oneSprite({ kind: 'animation', path: 'boom.png', frameCount: 0, frameDelayMs: 100, commands: visibleFrom(0, 5000) })
  const { stage } = await skinStage(sb, { boom0: { size: [10, 10] } })
  stage.update(500, true, 0)
  assert.deepEqual(stage.getState().sprites.map((s) => s.path), ['skin:boom0'])
})

test('皮肤里 @2x 的图（ScaleAdjust = 2）显示成一半大（官方 `Size = Texture.DisplayWidth/Height`，`DrawableStoryboardSprite.cs:129`）；故事板自己的文件不缩', async () => {
  const sb = makeStoryboard([makeLayer('Foreground', [makeSprite({ path: 'hd.png', at: { x: 100, y: 100 }, commands: visibleFrom(0, 1000) }), makeSprite({ path: 'own.png', at: { x: 300, y: 100 }, commands: visibleFrom(0, 1000) })])])
  const { stage } = await skinStage(sb, { hd: { size: [40, 20], scaleAdjust: 2 } })
  stage.update(500, true, 0)
  const byPath = Object.fromEntries(stage.getState().sprites.map((s) => [s.path, s.bounds]))
  assert.equal(byPath['skin:hd'].width, 20)
  assert.equal(byPath['skin:hd'].height, 10)
  assert.equal(byPath['own.png'].width, 100)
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

// ---------------------------------------------------------------------------
// 37b 段 B：视频实体。`<video>` 与 blob URL 是注入的假实现（`fixtures.ts` 的 `makeVideoHost`），纹理是 BufferImageSource。
// 官方出处见 `storyboardVideo.ts` 头注释与 `37b-evidence/segB/rules.txt`；断言值来自官方规则，不来自本仓现状。
// ---------------------------------------------------------------------------

const VIDEO_START = 1000
const VIDEO_SECONDS = 10
const VIDEO_PIXELS = { width: 64, height: 36 } // 16:9

/** 只含一条视频的故事板（官方：所有元素都是视频 → 画布 16:9）+ 一个假宿主；元数据已读到（时长 10 s，64×36）。 */
async function videoStage(spec: Parameters<typeof makeVideoElement>[0] = {}, options: { width?: number; height?: number; load?: boolean; sprites?: boolean } = {}) {
  const host = makeVideoHost()
  const video = makeVideoElement({ startTime: VIDEO_START, ...spec })
  const elements = [makeLayer('Video', [video])]
  if (options.sprites) elements.push(makeLayer('Foreground', [makeSprite({ commands: visibleFrom(0, 100) })]))
  const sb = makeStoryboard(elements)
  const bytes = new Uint8Array([1, 2, 3, 4])
  const { stage } = await readyStage(sb, { width: options.width ?? 1280, height: options.height ?? 720, resolveVideo: () => ({ source: bytes, mime: 'video/mp4', host }) })
  const element = host.videos[0]
  if (element && options.load !== false) element.loadMetadata(VIDEO_SECONDS, VIDEO_PIXELS.width, VIDEO_PIXELS.height)
  return { stage, host, video: element, bytes }
}

/** 视口坐标下的包围盒 [x, y, 宽, 高]，容许浮点误差。 */
function closeBounds(actual: { x: number; y: number; width: number; height: number }, expected: [number, number, number, number]): void {
  const got = [actual.x, actual.y, actual.width, actual.height]
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(got[i] - expected[i]) < 1e-6, `包围盒 ${JSON.stringify(got)} 与期望 ${JSON.stringify(expected)} 不符`)
}

function videoSprite(stage: StoryboardStage): Sprite {
  const sprite = stage.videoSlot?.children[0]
  assert.ok(sprite instanceof Sprite, '视频槽里没有视频精灵')
  return sprite
}

const TEARDOWN = ['pause', 'removeAttribute:src', 'load', 'revoke:blob:fake-1', 'texture.destroy']

test('视频：没有视频来源时不建实体（状态里 videos 为空，槽是空的）', async () => {
  const sb = makeStoryboard([makeLayer('Video', [makeVideoElement({ startTime: VIDEO_START })])])
  const { stage } = await readyStage(sb, { width: 1280, height: 720 })
  assert.deepEqual(stage.getState().videos, [])
  assert.equal(stage.videoSlot?.children.length, 0)
})

test('视频：给了来源但故事板里没有视频元素时不建实体，也不创建 <video> 与 blob URL', async () => {
  const host = makeVideoHost()
  const sb = makeStoryboard([makeLayer('Video', []), makeLayer('Foreground', [makeSprite({ commands: visibleFrom(0, 100) })])])
  const { stage } = await readyStage(sb, { resolveVideo: () => ({ source: new Uint8Array([1]), mime: 'video/mp4', host }) })
  assert.deepEqual(stage.getState().videos, [])
  assert.equal(host.videos.length, 0)
  assert.equal(host.urls.length, 0)
})

test('视频：创建时静音、内联播放、preload=auto、不循环，src 是 blob URL，blob 带字节与 MIME；不用 autoplay 之类的自动播放（还没播）', async () => {
  const { host, video, bytes } = await videoStage({ path: 'sb/clip.mp4' })
  assert.equal(video.muted, true)
  assert.equal(video.playsInline, true)
  assert.equal(video.preload, 'auto')
  assert.equal(video.loop, false)
  assert.equal(video.src, 'blob:fake-1')
  assert.equal(host.blobs[0].type, 'video/mp4')
  assert.deepEqual(new Uint8Array(await host.blobs[0].arrayBuffer()), bytes)
  assert.equal(video.playCalls, 0)
})

test('视频：元数据读到之前不控制元素（不 seek、不 play），状态里 alpha 为 0', async () => {
  const { stage, video } = await videoStage({}, { load: false })
  stage.update(VIDEO_START + 2000, true, 0)
  assert.equal(video.playCalls, 0)
  assert.deepEqual(video.seeks, [])
  assert.equal(stage.getState().videos[0]?.alpha, 0)
})

test('视频：起点之前不播（停在 0 秒），起点之后才播（DrawableStoryboardVideo.cs:70 位置 = 时钟 − 起点；videoShouldPlay）', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START - 500, true, 0)
  assert.equal(video.playCalls, 0)
  assert.equal(video.paused, true)
  assert.equal(stage.getState().videos[0]?.started, false)
  assert.equal(stage.getState().videos[0]?.targetS, 0)
  stage.update(VIDEO_START + 2000, true, 0)
  assert.equal(video.playCalls, 1)
  const state = stage.getState().videos[0]
  assert.equal(state?.started, true)
  assert.equal(state?.targetS, 2)
  assert.equal(state?.currentS, 2, '起点后第一帧元素还在 0 秒，偏差超过门槛，seek 到 2 秒')
})

test('视频：偏差不超过 0.3 s 不 seek，超过才 seek（本仓门槛，videoNeedsResync）', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START + 2000, true, 0)
  video.seeks.length = 0
  video.currentTime = 2.2 // 偏差 0.2
  video.seeks.length = 0
  stage.update(VIDEO_START + 2000, true, 0)
  assert.deepEqual(video.seeks, [], '偏差 0.2 s 不动元素')
  video.currentTime = 2.5 // 偏差 0.5
  video.seeks.length = 0
  stage.update(VIDEO_START + 2000, true, 0)
  assert.deepEqual(video.seeks, [2], '偏差 0.5 s seek 回目标时刻')
})

test('视频：播放速率跟游玩速率（调用方给的 rate），读回来的值进状态；缺省 1', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START + 2000, true, 0)
  assert.equal(video.playbackRate, 1)
  stage.update(VIDEO_START + 2100, true, 0, { playing: true, rate: 1.5 })
  assert.equal(video.playbackRate, 1.5)
  assert.equal(stage.getState().videos[0]?.playbackRate, 1.5)
  stage.update(VIDEO_START + 2200, true, 0, { playing: true, rate: 0.75 })
  assert.equal(video.playbackRate, 0.75)
})

test('视频：音轨暂停（playing=false）时暂停元素，恢复后再播', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START + 2000, true, 0)
  assert.equal(video.paused, false)
  stage.update(VIDEO_START + 2000, true, 0, { playing: false, rate: 1 })
  assert.equal(video.paused, true)
  assert.equal(video.playCalls, 1)
  stage.update(VIDEO_START + 2100, true, 0, { playing: true, rate: 1 })
  assert.equal(video.paused, false)
  assert.equal(video.playCalls, 2)
})

test('视频：放完不循环不重播（Video.cs:32-42 Loop 默认假；位置夹在时长），之后每帧都不再 play、不再 seek', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START + 5000, true, 0)
  assert.equal(video.playCalls, 1)
  video.seeks.length = 0
  stage.update(VIDEO_START + VIDEO_SECONDS * 1000, true, 0)
  assert.equal(video.paused, true, '到时长即停')
  assert.equal(stage.getState().videos[0]?.targetS, VIDEO_SECONDS)
  video.currentTime = VIDEO_SECONDS // 元素自己播到末尾
  video.ended = true
  video.seeks.length = 0
  for (const t of [11_100, 12_000, 20_000, 60_000]) stage.update(t + VIDEO_START, true, 0)
  assert.equal(video.playCalls, 1, '放完之后不再 play')
  assert.deepEqual(video.seeks, [], '放完之后不再 seek')
  assert.equal(stage.getState().videos[0]?.alpha, 0)
})

test('视频：元素比时钟先播完（ended 先为真）也不 play（play 会跳回 0 重播）', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START + 9900, true, 0)
  assert.equal(video.playCalls, 1)
  video.currentTime = VIDEO_SECONDS
  video.paused = true
  video.ended = true // 元素已到末尾，时钟还差 0.1 s
  video.seeks.length = 0
  stage.update(VIDEO_START + 9950, true, 0)
  assert.equal(video.playCalls, 1)
  assert.deepEqual(video.seeks, [])
})

test('视频：音轨倒回起点前（重开一局）后元素回到 0 并重新播', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START + VIDEO_SECONDS * 1000 + 500, true, 0)
  video.currentTime = VIDEO_SECONDS
  video.paused = true
  video.ended = true
  stage.update(VIDEO_START + 2000, true, 0) // 倒回
  assert.equal(video.currentTime, 2)
  assert.equal(video.paused, false)
})

test('视频：淡入淡出的不透明度进状态（线性 500 ms；终点前 500 ms 起淡出）', async () => {
  const { stage } = await videoStage()
  stage.update(VIDEO_START + 250, true, 0)
  assert.equal(stage.getState().videos[0]?.alpha, 0.5)
  stage.update(VIDEO_START + 3000, true, 0)
  assert.equal(stage.getState().videos[0]?.alpha, 1)
  stage.update(VIDEO_START + VIDEO_SECONDS * 1000 - 250, true, 0)
  assert.equal(stage.getState().videos[0]?.alpha, 0.5)
  stage.update(VIDEO_START + VIDEO_SECONDS * 1000, true, 0)
  assert.equal(stage.getState().videos[0]?.alpha, 0)
})

test('视频：error 事件 → 撤销（pause → removeAttribute(src) → load → revoke → 纹理），不再播，不 console.error，槽里的精灵摘掉', async () => {
  const { stage, host, video } = await videoStage()
  stage.update(VIDEO_START + 2000, true, 0)
  assert.equal(video.playCalls, 1)
  const seen: unknown[][] = []
  const originalError = console.error
  console.error = (...args: unknown[]) => void seen.push(args)
  try {
    host.log.length = 0
    video.fire('error')
    assert.deepEqual(host.log, TEARDOWN)
    const state = stage.getState().videos[0]
    assert.equal(state?.errored, true)
    assert.equal(state?.revoked, true)
    for (const t of [3000, 4000, 8000]) stage.update(t, true, 0)
    assert.equal(video.playCalls, 1, '失败后不再尝试')
    assert.equal(stage.videoSlot?.children.length, 0)
  } finally {
    console.error = originalError
  }
  assert.deepEqual(seen, [], '失败不报 console.error')
})

test('视频：play() 被拒（NotAllowedError）→ 撤销并标记失败；自己 pause() 打断的 AbortError 不算失败', async () => {
  const denied = await videoStage()
  denied.video.playResult = 'NotAllowedError'
  denied.stage.update(VIDEO_START + 2000, true, 0)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(denied.stage.getState().videos[0]?.errored, true)
  assert.equal(denied.stage.getState().videos[0]?.revoked, true)

  const aborted = await videoStage()
  aborted.video.playResult = 'AbortError'
  aborted.stage.update(VIDEO_START + 2000, true, 0)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(aborted.stage.getState().videos[0]?.errored, false)
  assert.equal(aborted.stage.getState().videos[0]?.revoked, false)
})

test('视频：dispose 的撤销顺序与 jukebox 一致：pause → removeAttribute(src) → load → revokeObjectURL（最后），随后销毁纹理', async () => {
  const { stage, host, video } = await videoStage()
  stage.update(VIDEO_START + 2000, true, 0)
  host.log.length = 0
  stage.dispose()
  assert.deepEqual(host.log, TEARDOWN)
  assert.equal(video.src, '')
  assert.deepEqual(host.revoked, ['blob:fake-1'])
  stage.dispose()
  assert.deepEqual(host.revoked, ['blob:fake-1'], '重复 dispose 不二次撤销')
})

test('视频：加载中途 dispose（元数据未到、从未播过）也撤销干净，之后迟到的事件被忽略', async () => {
  const { stage, host, video } = await videoStage({}, { load: false })
  host.log.length = 0
  stage.dispose()
  assert.deepEqual(host.log, TEARDOWN)
  assert.equal(video.playCalls, 0)
  video.fire('error')
  video.fire('loadedmetadata')
  assert.deepEqual(host.revoked, ['blob:fake-1'])
  assert.equal(stage.update(VIDEO_START + 2000, true, 0), false)
})

test('视频：只有视频的故事板，画布是 16:9；加了普通元素的非宽屏故事板是 4:3（DrawableStoryboard.cs:68-70）', async () => {
  const only = await videoStage({}, { width: 1600, height: 900 })
  const onlyCanvas = only.stage.getState().canvas
  assert.deepEqual([onlyCanvas?.widthPx, onlyCanvas?.heightPx], [1600, 900])
  const mixed = await videoStage({}, { width: 1600, height: 900, sprites: true })
  const mixedCanvas = mixed.stage.getState().canvas
  assert.deepEqual([mixedCanvas?.widthPx, mixedCanvas?.heightPx], [1200, 900])
})

test('视频摆放：无缩放命令时按 Fill 铺满画布（16:9 视频、16:9 画布 → 1280×720，居中），起点之前不显示', async () => {
  const { stage } = await videoStage()
  const sprite = videoSprite(stage)
  stage.update(VIDEO_START - 100, true, 0)
  assert.equal(sprite.visible, false)
  stage.update(VIDEO_START + 3000, true, 0)
  assert.equal(sprite.visible, true)
  closeBounds(sprite.getBounds(), [0, 0, 1280, 720])
  assert.equal(sprite.alpha, 1)
})

test('视频摆放：有缩放命令时不 Fill，按视频像素 × 单位(=画布高/480=1.5) × 缩放：64×36 × 1.5 × 0.5 = 48×27，居中', async () => {
  const { stage } = await videoStage({ commands: { scale: [cmd(0, 0, 0.5, 0.5)] } })
  stage.update(VIDEO_START + 3000, true, 0)
  closeBounds(videoSprite(stage).getBounds(), [640 - 24, 360 - 13.5, 48, 27])
})

test('视频摆放：位置命令相对画布中心（锚点 Centre、初始 (0,0)）；翻转取负', async () => {
  const { stage } = await videoStage({ commands: { x: [cmd(0, 0, 100, 100)], y: [cmd(0, 0, -40, -40)], flipH: [cmd(0, 0, true, true)] } })
  stage.update(VIDEO_START + 3000, true, 0)
  const sprite = videoSprite(stage)
  assert.ok(Math.abs(sprite.position.x - (640 + 150)) < 1e-9 && Math.abs(sprite.position.y - (360 - 60)) < 1e-9)
  assert.ok(sprite.scale.x < 0 && sprite.scale.y > 0, 'FlipH 取负 x 缩放')
})

test('视频摆放：视频槽里的精灵随视口缩放而重新摆放（下一帧）', async () => {
  const { stage } = await videoStage()
  stage.update(VIDEO_START + 3000, true, 0)
  stage.resize(640, 360)
  stage.update(VIDEO_START + 3100, true, 0)
  closeBounds(videoSprite(stage).getBounds(), [0, 0, 640, 360])
})

// 多条 Video 事件：游玩里 Video 层每个可画元素都建 drawable（`DrawableStoryboardLayer.cs` 对每个 `IsDrawable` 元素 `CreateDrawable`），不挑「主视频」。
test('视频：状态里的 seekCount 数 resync 的次数（端到端用它证明播放速率设对了：速率不对会反复 seek）', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START + 2000, true, 0)
  assert.equal(stage.getState().videos[0].seekCount, 1, '第一次对齐：0 → 2 s')
  video.currentTime = 2.2
  stage.update(VIDEO_START + 2000, true, 0)
  assert.equal(stage.getState().videos[0].seekCount, 1, '偏差 0.2 s 不 seek')
  video.currentTime = 5
  stage.update(VIDEO_START + 2000, true, 0)
  assert.equal(stage.getState().videos[0].seekCount, 2)
})

test('视频：多条 Video 事件各建一个实体，各用自己路径的字节、各按自己的起点播放', async () => {
  const host = makeVideoHost()
  const sb = makeStoryboard([makeLayer('Video', [makeVideoElement({ startTime: 1000, path: 'a.mp4' }), makeVideoElement({ startTime: 5000, path: 'b.mp4' })])])
  const bytesOf: Record<string, Uint8Array> = { 'a.mp4': new Uint8Array([1, 1]), 'b.mp4': new Uint8Array([2, 2, 2]) }
  const asked: string[] = []
  const { stage } = await readyStage(sb, {
    width: 1280,
    height: 720,
    resolveVideo: (video) => {
      asked.push(video.path)
      return { source: bytesOf[video.path], mime: 'video/mp4', host }
    },
  })
  assert.deepEqual(asked, ['a.mp4', 'b.mp4'])
  assert.equal(host.videos.length, 2)
  assert.deepEqual(host.blobs.map((b) => b.size), [2, 3], '各用自己路径那份字节，不是都用第一条的')
  for (const v of host.videos) v.loadMetadata(VIDEO_SECONDS, VIDEO_PIXELS.width, VIDEO_PIXELS.height)
  stage.update(3000, true, 0)
  const [a, b] = stage.getState().videos
  assert.deepEqual([a.path, b.path], ['a.mp4', 'b.mp4'])
  assert.deepEqual([a.startMs, b.startMs], [1000, 5000])
  assert.equal(a.targetS, 2, 'a 起点 1000：音轨 3000 → 视频 2 s')
  assert.equal(b.targetS, 0, 'b 起点 5000 还没到：停在 0')
  assert.equal(host.videos[0].playCalls, 1)
  assert.equal(host.videos[1].playCalls, 0)
  stage.update(6000, true, 0)
  assert.equal(stage.getState().videos[1].targetS, 1)
  assert.equal(host.videos[1].playCalls, 1)
})

test('视频：某一条取不到字节（resolveVideo 返回 null）只影响那一条，另一条照常', async () => {
  const host = makeVideoHost()
  const sb = makeStoryboard([makeLayer('Video', [makeVideoElement({ startTime: 1000, path: 'missing.mp4' }), makeVideoElement({ startTime: 2000, path: 'b.mp4' })])])
  const { stage } = await readyStage(sb, { resolveVideo: (video) => (video.path === 'b.mp4' ? { source: new Uint8Array([9]), mime: 'video/mp4', host } : null) })
  assert.equal(host.videos.length, 1)
  assert.deepEqual(stage.getState().videos.map((v) => v.path), ['b.mp4'])
})

test('视频：一条失败（play 被拒）只撤销那一条，另一条继续', async () => {
  const host = makeVideoHost()
  const sb = makeStoryboard([makeLayer('Video', [makeVideoElement({ startTime: 0, path: 'a.mp4' }), makeVideoElement({ startTime: 0, path: 'b.mp4' })])])
  const { stage } = await readyStage(sb, { width: 1280, height: 720, resolveVideo: () => ({ source: new Uint8Array([1]), mime: 'video/mp4', host }) })
  for (const v of host.videos) v.loadMetadata(VIDEO_SECONDS, VIDEO_PIXELS.width, VIDEO_PIXELS.height)
  host.videos[0].playResult = 'NotAllowedError'
  stage.update(1000, true, 0)
  await Promise.resolve()
  await Promise.resolve()
  const [a, b] = stage.getState().videos
  assert.equal(a.errored, true)
  assert.equal(a.revoked, true)
  assert.equal(b.errored, false)
  assert.equal(b.revoked, false)
})

test('视频：初始不显示（shown: false）时不取字节、不建 <video>；之后显示才建', async () => {
  const host = makeVideoHost()
  const sb = makeStoryboard([makeLayer('Video', [makeVideoElement({ startTime: VIDEO_START })])])
  let asked = 0
  const { stage } = await readyStage(sb, {
    width: 1280,
    height: 720,
    shown: false,
    resolveVideo: () => {
      asked++
      return { source: new Uint8Array([1]), mime: 'video/mp4', host }
    },
  })
  stage.update(0, true, 0)
  assert.equal(asked, 0)
  assert.equal(host.videos.length, 0)
  assert.equal(stage.getState().shown, false)
  stage.setShown(true, 0, { snap: true })
  assert.equal(asked, 1)
  assert.equal(host.videos.length, 1)
})

test('视频：整层隐藏后视频暂停且不再 seek；重新显示后追回位置继续播', async () => {
  const { stage, video } = await videoStage()
  stage.update(VIDEO_START + 3000, true, 0)
  assert.equal(video.paused, false)
  stage.setShown(false, 0, { snap: true })
  stage.update(VIDEO_START + 3100, true, 0)
  assert.equal(video.paused, true, '隐藏后暂停')
  video.seeks.length = 0
  stage.update(VIDEO_START + 6000, true, 0)
  stage.update(VIDEO_START + 7000, true, 0)
  assert.deepEqual(video.seeks, [], '隐藏期间不逐帧 seek')
  stage.setShown(true, 0, { snap: true })
  stage.update(VIDEO_START + 7100, true, 0)
  assert.deepEqual(video.seeks, [7.1], '重新显示：偏差超过 0.3 s，seek 回目标时刻')
  assert.equal(video.paused, false)
})

test('视频：update 的返回值——视频在播且可见时为真（画面每帧都在变），放完淡出后为假', async () => {
  const { stage } = await videoStage()
  assert.equal(stage.update(VIDEO_START + 3000, true, 0), true)
  assert.equal(stage.update(VIDEO_START + 3100, true, 0), true)
  stage.update(VIDEO_START + VIDEO_SECONDS * 1000 + 100, true, 0)
  assert.equal(stage.update(VIDEO_START + VIDEO_SECONDS * 1000 + 200, true, 0), false)
})
