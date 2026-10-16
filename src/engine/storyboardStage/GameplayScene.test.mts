// 36c 2a：`GameplayScene` 的单测——真实的 Pixi 场景树，假渲染器 / 假滤镜 / 假解码器。
// 重点：场景树的层序（背景 < 故事板 < 玩法 < Overlay）、`playfieldRoot` 把各模式渲染器的 `addChildAt(body, 0)` 关在自己里面、
// 背景图的所有权与竞态、产品视觉与测试钩子覆盖的优先级、销毁的完整性与顺序、钩子的挂摘。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite } from 'pixi.js'
import { GameplayScene, RESOURCE_COUNTS_HOOK } from './GameplayScene.ts'
import type { BackdropRenderer, BlurFilterHandle } from '../backdrop/Backdrop.ts'
import type { ImageTextureHandle } from '../backdrop/imageTexture.ts'
import type { HookHost } from '../backdrop/hooks.ts'
import type { BackdropState } from '../backdrop/Backdrop.ts'
import { cmd, makeLayer, makeSprite, makeStoryboard, makeTexture } from './fixtures.ts'
import { resourceCounts } from '../backdrop/resourceCounts.ts'

const noopRenderer: BackdropRenderer = { render() {} }
const noopBlur: BlurFilterHandle = { setPlan() {}, attach() {}, detach() {}, destroy() {} }

interface FakeHandle extends ImageTextureHandle {
  disposed: boolean
}

function fakeDecode() {
  const handles: FakeHandle[] = []
  const calls: Array<{ bytes: Uint8Array; mime: string }> = []
  const gates: Array<() => void> = []
  let gated = false
  let failNext = false
  const decode = async (bytes: Uint8Array, mime: string): Promise<ImageTextureHandle> => {
    calls.push({ bytes, mime })
    if (failNext) {
      failNext = false
      throw new Error('bad image')
    }
    if (gated) await new Promise<void>((r) => gates.push(r))
    const texture = makeTexture(bytes[0] || 16, bytes[1] || 16)
    const handle: FakeHandle = {
      texture,
      disposed: false,
      dispose() {
        handle.disposed = true
        texture.destroy(true)
      },
    }
    handles.push(handle)
    return handle
  }
  return {
    decode,
    handles,
    calls,
    gate: () => (gated = true),
    open: () => {
      gated = false
      gates.splice(0).forEach((r) => r())
    },
    /** 按发起的相反顺序放行（后发起的先完成）。 */
    openReversed: () => {
      gated = false
      gates.splice(0).reverse().forEach((r) => r())
    },
    failNext: () => (failNext = true),
  }
}

function storyboard() {
  const visible = { alpha: [cmd(0, 100000, 1, 1)] }
  return makeStoryboard([
    makeLayer('Background', [makeSprite({ layer: 'Background', path: 'bg.png', commands: visible })]),
    makeLayer('Foreground', [makeSprite({ path: 'fg.png', commands: visible }), makeSprite({ kind: 'animation', path: 'an.png', frameCount: 2, frameDelayMs: 100, commands: { alpha: [cmd(5, 100000, 1, 1)] } })]),
    makeLayer('Overlay', [makeSprite({ layer: 'Overlay', path: 'ov.png', commands: visible })]),
  ])
}

function makeScene(options: { storyboard?: ReturnType<typeof storyboard> | null; decode?: ReturnType<typeof fakeDecode>; resolved?: string[] } = {}) {
  const stage = new Container()
  const d = options.decode ?? fakeDecode()
  const resolved = options.resolved ?? []
  const scene = new GameplayScene({
    stage,
    renderer: noopRenderer,
    width: 640,
    height: 480,
    dpr: 1,
    storyboard: options.storyboard === undefined ? storyboard() : options.storyboard,
    resolveAsset: (name) => {
      resolved.push(name)
      return new Uint8Array([20, 10])
    },
    decode: d.decode,
    createFallbackTexture: () => makeTexture(4, 4),
    blur: noopBlur,
  })
  return { scene, stage, d, resolved }
}

test('场景树：背景 < 故事板(underlay) < 玩法根 < 故事板(overlay)；没有故事板时只有背景与玩法根', () => {
  const { scene, stage } = makeScene()
  assert.deepEqual(stage.children, [scene.backdrop.root, scene.under!.root, scene.playfieldRoot, scene.over!.root])
  const bare = makeScene({ storyboard: null })
  assert.deepEqual(bare.stage.children, [bare.scene.backdrop.root, bare.scene.playfieldRoot])
  assert.equal(bare.scene.under, null)
  assert.equal(bare.scene.over, null)
  assert.equal(bare.scene.textures, null)
})

test('playfieldRoot 把模式渲染器的 addChildAt(body, 0) 关在自己里面：滑条主体不会沉到背景 / 故事板之下', () => {
  const { scene, stage } = makeScene()
  const body = new Sprite()
  const other = new Sprite()
  scene.playfieldRoot.addChild(other)
  scene.playfieldRoot.addChildAt(body, 0) // OsuPlayfieldRenderer.ts:359 的写法
  assert.equal(stage.children.indexOf(scene.playfieldRoot), 2)
  assert.deepEqual(scene.playfieldRoot.children, [body, other])
  // 舞台根上仍然是背景在最底。
  assert.equal(stage.children[0], scene.backdrop.root)
})

test('背景图：解码后交给 Backdrop（带 MIME），第二次设置销毁旧句柄；设 null 回到兜底并销毁句柄', async () => {
  const { scene, d } = makeScene()
  await scene.setBackground(new Uint8Array([200, 100]), 'bg.JPG', d.decode)
  assert.equal(d.calls[0].mime, 'image/jpeg')
  assert.equal(scene.backdrop.getState(0).mode, 'image')
  assert.deepEqual(scene.backdrop.getState(0).imageSize, { width: 200, height: 100 })
  await scene.setBackground(new Uint8Array([40, 30]), 'bg2.png', d.decode)
  assert.equal(d.handles[0].disposed, true, '旧句柄必须销毁')
  assert.equal(d.handles[1].disposed, false)
  assert.equal(d.calls[1].mime, 'image/png')
  await scene.setBackground(null, null)
  assert.equal(scene.backdrop.getState(0).mode, 'fallback')
  assert.equal(d.handles[1].disposed, true)
})

test('背景图竞态：先发后到的旧解码结果被丢弃并销毁，以最后一次设置为准', async () => {
  const { scene, d } = makeScene()
  d.gate()
  const first = scene.setBackground(new Uint8Array([10, 10]), 'a.png', d.decode)
  const second = scene.setBackground(new Uint8Array([20, 20]), 'b.png', d.decode)
  d.open()
  await Promise.all([first, second])
  assert.equal(d.handles.length, 2)
  assert.equal(scene.backdrop.getState(0).imageSize?.width, 20)
  assert.equal(d.handles.filter((h) => h.disposed).length, 1, '被取代的那个必须销毁')
  assert.equal(d.handles[0].disposed, true)
})

test('背景图解码失败：保持渐变兜底，留一条告警，不抛', async () => {
  const warns: unknown[][] = []
  const original = console.warn
  console.warn = (...a: unknown[]) => void warns.push(a)
  try {
    const { scene, d } = makeScene()
    d.failNext()
    await scene.setBackground(new Uint8Array([1, 1]), 'broken.png', d.decode)
    assert.equal(scene.backdrop.getState(0).mode, 'fallback')
    assert.equal(warns.length, 1)
    assert.match(String(warns[0][0]), /broken\.png/)
  } finally {
    console.warn = original
  }
})

test('销毁后才到的背景图解码结果当场销毁，不进入 Backdrop', async () => {
  const { scene, d } = makeScene()
  d.gate()
  const pending = scene.setBackground(new Uint8Array([10, 10]), 'a.png', d.decode)
  scene.dispose()
  d.open()
  await pending
  assert.equal(d.handles.length, 1)
  assert.equal(d.handles[0].disposed, true)
})

test('prefetchStoryboard：预载全部帧素材（动画的每一帧都要），按首次出现时间排序（同时间保持图层顺序）', async () => {
  const resolved: string[] = []
  const { scene } = makeScene({ resolved })
  await scene.prefetchStoryboard()
  // lifetimeStart：bg / fg / ov 都是 0，动画是 5 → 先 bg、fg、ov，最后动画的两帧。
  assert.deepEqual(resolved, ['bg.png', 'fg.png', 'ov.png', 'an0.png', 'an1.png'])
  assert.equal(scene.textures!.stats().ready, 5)
  // 第二次预载不重复解码。
  await scene.prefetchStoryboard()
  assert.equal(resolved.length, 5)
})

test('产品视觉与钩子覆盖：覆盖优先；设 null 回到产品值；覆盖 dim 同时作用于背景与两个故事板', () => {
  const { scene } = makeScene()
  scene.setProductVisual({ backdropDim: 0.7, blurSigma: 0, storyboardDim: 0.7 }, 0, { snap: true })
  scene.update(0, true, 0)
  assert.equal(scene.backdrop.root.tint, 0x4d4d4d)
  assert.equal(scene.under!.root.tint, 0x4d4d4d)

  scene.setOverride({ dim: 0.1 }, 100)
  scene.update(0, true, 100)
  assert.equal(scene.backdrop.root.tint, 0xe6e6e6)
  assert.equal(scene.under!.root.tint, 0xe6e6e6)
  assert.equal(scene.over!.root.tint, 0xe6e6e6)

  scene.setOverride({ blurSigma: 15 }, 200)
  scene.update(0, true, 200)
  assert.equal(scene.backdrop.getState(200).blurTarget, 15)
  assert.equal(scene.backdrop.root.tint, 0x4d4d4d, '没覆盖 dim 时 dim 回到产品值')

  scene.setOverride(null, 300)
  scene.update(0, true, 300)
  assert.equal(scene.backdrop.getState(300).blurTarget, 0)
})

test('产品视觉的过渡：非 snap 时 dim 走 OutQuint，update 返回「画面有变化」直到到位', () => {
  const { scene } = makeScene()
  scene.setProductVisual({ backdropDim: 0, blurSigma: 0, storyboardDim: 0 }, 0, { snap: true })
  assert.equal(scene.update(0, true, 0), true)
  assert.equal(scene.update(0, true, 16), false)
  scene.setProductVisual({ backdropDim: 0.7, blurSigma: 0, storyboardDim: 0.7 }, 100, { durationMs: 800 })
  assert.equal(scene.update(0, true, 116), true)
  assert.equal(scene.update(0, true, 1000), true)
  assert.equal(scene.update(0, true, 1016), false)
  assert.equal(scene.backdrop.root.tint, 0x4d4d4d)
})

test('storyboardShown=false：两个故事板整体淡出；背景不受影响', () => {
  const { scene } = makeScene()
  scene.setProductVisual({ backdropDim: 0.7, blurSigma: 0, storyboardDim: 0.7, storyboardShown: false }, 0, { snap: true })
  scene.update(0, true, 0)
  assert.equal(scene.under!.root.alpha, 0)
  assert.equal(scene.over!.root.alpha, 0)
  assert.equal(scene.backdrop.root.alpha, 1)
})

test('update 把 trackTime / passing 转给两个故事板', () => {
  const { scene, d } = makeScene()
  void d
  scene.setProductVisual({ backdropDim: 0, blurSigma: 0, storyboardDim: 0 }, 0, { snap: true })
  return scene.prefetchStoryboard().then(() => {
    scene.update(10, true, 0)
    assert.deepEqual(scene.under!.getState().sprites.map((s) => s.path), ['bg.png', 'fg.png', 'an0.png'])
    assert.deepEqual(scene.over!.getState().sprites.map((s) => s.path), ['ov.png'])
  })
})

test('resize 同时转给背景与两个故事板', () => {
  const { scene } = makeScene()
  scene.resize(1280, 720)
  assert.deepEqual(scene.size, { width: 1280, height: 720 })
  assert.deepEqual(scene.backdrop.getState(0).viewport, { width: 1280, height: 720, dpr: 1 })
  assert.deepEqual(scene.under!.getCanvasRect(), { x: 160, y: 0, width: 960, height: 720 })
  assert.deepEqual(scene.over!.getCanvasRect(), { x: 160, y: 0, width: 960, height: 720 })
})

test('测试钩子：读 + 写 + 摘除；dispose 也会摘；覆盖经钩子生效', () => {
  const { scene } = makeScene()
  const host: HookHost = {}
  let now = 0
  const off = scene.installHooks(() => now, host)
  scene.setProductVisual({ backdropDim: 0.7, blurSigma: 0, storyboardDim: 0.7 }, 0, { snap: true })
  scene.update(0, true, 0)
  const state = (host.__owBackdropState as () => BackdropState)()
  assert.equal(state.dim, 0.7)
  ;(host.__owSetBackdropVisual as (o: unknown) => void)({ dim: 0.2 })
  now = 50
  scene.update(0, true, 50)
  assert.equal((host.__owBackdropState as () => BackdropState)().dim, 0.2)
  const sb = (host.__owStoryboardState as () => { underlay: { scope: string }; overlay: { scope: string } })()
  assert.equal(sb.underlay.scope, 'underlay')
  assert.equal(sb.overlay.scope, 'overlay')
  off()
  assert.deepEqual(Object.keys(host), [RESOURCE_COUNTS_HOOK], '只剩资源计数钩子：它跨卸载常驻')
  // dispose 也摘：先挂再 dispose。
  const host2: HookHost = {}
  scene.installHooks(() => 0, host2)
  assert.equal(Object.keys(host2).length, 4, '背景状态、背景覆盖写入、故事板状态、资源计数')
  const readScenes = (): number => (host2.__owGameplayResourceCounts as () => ReturnType<typeof resourceCounts>)().scenes
  const scenesBefore = readScenes()
  scene.dispose()
  assert.deepEqual(Object.keys(host2), [RESOURCE_COUNTS_HOOK])
  assert.equal(readScenes(), scenesBefore - 1, '卸载之后仍能读到，且场景数已回落一个')
})

test('dispose：舞台清空、故事板精灵与纹理缓存、背景图句柄全部销毁；可重复调用；之后一切调用是空操作', async () => {
  const { scene, stage, d } = makeScene()
  await scene.prefetchStoryboard()
  await scene.setBackground(new Uint8Array([10, 10]), 'a.png', d.decode)
  scene.setProductVisual({ backdropDim: 0.7, blurSigma: 0, storyboardDim: 0.7 }, 0, { snap: true })
  scene.update(10, true, 0)
  const under = scene.under!
  const over = scene.over!
  const playfield = scene.playfieldRoot
  const textureHandles = [...d.handles]
  scene.dispose()
  scene.dispose()
  assert.equal(stage.children.length, 0)
  assert.equal(under.root.destroyed, true)
  assert.equal(over.root.destroyed, true)
  assert.equal(playfield.destroyed, true)
  assert.equal(scene.backdrop.root.destroyed, true)
  assert.ok(textureHandles.length >= 6)
  assert.ok(textureHandles.every((h) => h.disposed), '故事板纹理与背景图纹理都要销毁')
  assert.equal(scene.update(0, true, 0), false)
  scene.resize(10, 10)
  scene.setProductVisual({ backdropDim: 0, blurSigma: 0, storyboardDim: 0 }, 0)
  await scene.setBackground(null, null)
})

test('背景图竞态（乱序完成）：后发起的先完成，先发起的后到时被丢弃并销毁，最终仍是最后一次设置', async () => {
  const { scene, d } = makeScene()
  d.gate()
  const first = scene.setBackground(new Uint8Array([10, 10]), 'a.png', d.decode)
  const second = scene.setBackground(new Uint8Array([20, 20]), 'b.png', d.decode)
  d.openReversed()
  await Promise.all([first, second])
  assert.equal(d.handles.length, 2)
  assert.equal(scene.backdrop.getState(0).imageSize?.width, 20, '以最后一次设置为准')
  const stale = d.handles.find((h) => h.texture.width === 10)
  const current = d.handles.find((h) => h.texture.width === 20)
  assert.equal(stale?.disposed, true)
  assert.equal(current?.disposed, false)
})

test('update 把 passing 转给两个故事板（Fail / Pass 层的显隐就靠它）', () => {
  const { scene } = makeScene()
  scene.setProductVisual({ backdropDim: 0, blurSigma: 0, storyboardDim: 0 }, 0, { snap: true })
  scene.update(10, false, 0)
  assert.equal(scene.under!.getState().passing, false)
  assert.equal(scene.over!.getState().passing, false)
  scene.update(10, true, 16)
  assert.equal(scene.under!.getState().passing, true)
  assert.equal(scene.over!.getState().passing, true)
})

test('Overlay 故事板也收到谱面时间：晚出现的 Overlay 精灵在它的时刻之前不在场、之后在场', async () => {
  const late = makeStoryboard([makeLayer('Overlay', [makeSprite({ layer: 'Overlay', path: 'late.png', commands: { alpha: [cmd(500, 100000, 1, 1)] } })])])
  const { scene } = makeScene({ storyboard: late })
  scene.setProductVisual({ backdropDim: 0, blurSigma: 0, storyboardDim: 0 }, 0, { snap: true })
  await scene.prefetchStoryboard()
  scene.update(100, true, 0)
  assert.deepEqual(scene.over!.getState().sprites.map((s) => s.path), [])
  scene.update(600, true, 16)
  assert.deepEqual(scene.over!.getState().sprites.map((s) => s.path), ['late.png'])
})

test('update 的返回值也包含故事板自己的 dim 过渡（背景没变化时）', () => {
  const { scene } = makeScene()
  scene.setProductVisual({ backdropDim: 0.3, blurSigma: 0, storyboardDim: 0 }, 0, { snap: true })
  assert.equal(scene.update(0, true, 0), true)
  assert.equal(scene.update(0, true, 16), false)
  scene.setProductVisual({ backdropDim: 0.3, blurSigma: 0, storyboardDim: 0.7 }, 100, { durationMs: 800 })
  assert.equal(scene.update(0, true, 116), true, '只有故事板在过渡，背景自己没有变化，也要报告画面有变化')
  assert.equal(scene.update(0, true, 1000), true)
  assert.equal(scene.update(0, true, 1016), false)
})

test('资源计数：场景 / RT / 兜底纹理 / 图片纹理 / 精灵壳随创建销毁成对增减，换背景图不涨，销毁后回到基线；钩子读到同一份', async () => {
  const base = resourceCounts()
  const host: HookHost = {}
  const { scene, d } = makeScene()
  scene.installHooks(() => 0, host)
  await scene.prefetchStoryboard()
  await scene.setBackground(new Uint8Array([20, 10]), 'bg.png', d.decode)
  scene.setProductVisual({ backdropDim: 0.7, blurSigma: 25, storyboardDim: 0.7 }, 0, { snap: true })
  scene.update(10, true, 0)
  const read = (): ReturnType<typeof resourceCounts> => (host.__owGameplayResourceCounts as () => ReturnType<typeof resourceCounts>)()
  let c = read()
  assert.deepEqual(c, resourceCounts(), '钩子读到的就是模块计数')
  assert.equal(c.scenes - base.scenes, 1)
  assert.equal(c.renderTextures - base.renderTextures, 1)
  assert.equal(c.fallbackTextures - base.fallbackTextures, 0, '背景图到位：渐变兜底纹理（整屏物理分辨率）已释放')
  assert.equal(c.imageTextures - base.imageTextures, 6, '故事板 5 张（含动画的 2 帧）+ 背景图 1 张')
  assert.equal(c.stageSprites - base.stageSprites, 4, 'underlay 3 个在场 + overlay 1 个在场')
  await scene.setBackground(new Uint8Array([40, 30]), 'bg2.png', d.decode)
  assert.equal(read().imageTextures - base.imageTextures, 6, '换背景图：旧的销毁、新的加入，总数不变')
  await scene.setBackground(null, null)
  assert.equal(read().imageTextures - base.imageTextures, 5)
  assert.equal(read().fallbackTextures - base.fallbackTextures, 1, '没有背景图：兜底纹理重建')
  scene.dispose()
  c = resourceCounts()
  assert.deepEqual(c, base, '销毁后全部回到基线')
})
