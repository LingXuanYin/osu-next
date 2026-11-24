// 36c 2a：`GameplayScene` 的单测——真实的 Pixi 场景树，假渲染器 / 假滤镜 / 假解码器。
// 重点：场景树的层序（背景 < 故事板 < 玩法 < Overlay）、`playfieldRoot` 把各模式渲染器的 `addChildAt(body, 0)` 关在自己里面、
// 背景图的所有权与竞态、产品视觉与测试钩子覆盖的优先级、销毁的完整性与顺序、钩子的挂摘。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Graphics, Sprite } from 'pixi.js'
import { GameplayScene, RESOURCE_COUNTS_HOOK, type GameplaySceneOptions } from './GameplayScene.ts'
import type { BackdropRenderer, BlurFilterHandle } from '../backdrop/Backdrop.ts'
import type { ImageTextureHandle } from '../backdrop/imageTexture.ts'
import type { HookHost } from '../backdrop/hooks.ts'
import type { BackdropState } from '../backdrop/Backdrop.ts'
import { cmd, makeLayer, makeSprite, makeStoryboard, makeTexture, makeVideoElement, makeVideoHost } from './fixtures.ts'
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

function makeScene(
  options: {
    storyboard?: ReturnType<typeof storyboard> | null
    decode?: ReturnType<typeof fakeDecode>
    resolved?: string[]
    resolveVideo?: GameplaySceneOptions['resolveVideo']
    storyboardShown?: boolean
    skin?: GameplaySceneOptions['skin']
    letterboxInBreaks?: boolean
  } = {},
) {
  const stage = new Container()
  const d = options.decode ?? fakeDecode()
  const resolved = options.resolved ?? []
  const scene = new GameplayScene({
    skin: options.skin,
    resolveVideo: options.resolveVideo,
    storyboardShown: options.storyboardShown,
    letterboxInBreaks: options.letterboxInBreaks,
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

test('场景树：背景在舞台上；内容层（contentRoot）里是 underlay 故事板 < kiai 喷泉层 < 玩法根 < overlay 故事板；没有故事板时是喷泉层 < 玩法根（官方 Player.cs:438-458 的底层组顺序是故事板、letterbox、喷泉，叠层组里 Overlay 层代理在 HUD 之前）', () => {
  const { scene, stage } = makeScene()
  assert.deepEqual(stage.children, [scene.backdrop.root, scene.contentRoot])
  assert.deepEqual(scene.contentRoot.children, [scene.under!.root, scene.fountainRoot, scene.playfieldRoot, scene.over!.root])
  const bare = makeScene({ storyboard: null })
  assert.deepEqual(bare.stage.children, [bare.scene.backdrop.root, bare.scene.contentRoot])
  assert.deepEqual(bare.scene.contentRoot.children, [bare.scene.fountainRoot, bare.scene.playfieldRoot])
  assert.equal(bare.scene.under, null)
  assert.equal(bare.scene.over, null)
  assert.equal(bare.scene.textures, null)
})

test('341 黑边：LetterboxInBreaks 开着时，内容层里夹在故事板与喷泉之间（官方 Player.cs:449-452 的底层组：故事板、letterbox、喷泉）；没有故事板时夹在喷泉之前', () => {
  const { scene, stage } = makeScene({ letterboxInBreaks: true })
  assert.deepEqual(stage.children, [scene.backdrop.root, scene.contentRoot])
  assert.equal(scene.contentRoot.children.length, 5)
  const [under, letterbox, fountain, playfield, over] = scene.contentRoot.children
  assert.equal(under, scene.under!.root)
  assert.ok(letterbox instanceof Graphics, '黑边是一个 Graphics')
  assert.equal(letterbox.label, 'break-letterbox')
  assert.deepEqual([fountain, playfield, over], [scene.fountainRoot, scene.playfieldRoot, scene.over!.root])
  const bare = makeScene({ storyboard: null, letterboxInBreaks: true })
  assert.equal(bare.scene.contentRoot.children.length, 3)
  assert.equal(bare.scene.contentRoot.children[0].label, 'break-letterbox')
  assert.deepEqual(bare.scene.contentRoot.children.slice(1), [bare.scene.fountainRoot, bare.scene.playfieldRoot])
})

test('341 黑边几何：上下各一块全宽、高 0.125 × 屏高的黑矩形（官方 LetterboxOverlay.cs:24 的 letterbox_height）；resize 之后跟着新的屏高改', () => {
  const { scene } = makeScene({ letterboxInBreaks: true }) // 640 × 480：每块 60 px
  const lb = scene.contentRoot.getChildByLabel('break-letterbox') as Graphics
  const hit = (x: number, y: number): boolean => lb.containsPoint({ x, y })
  assert.deepEqual([0, 59, 60, 239, 420, 479].map((y) => hit(10, y)), [true, true, false, false, true, true])
  assert.equal(hit(639, 30), true, '右边缘也是满的')
  scene.resize(640, 400) // 每块 50 px：下块从 350 开始
  assert.deepEqual([49, 50, 349, 350].map((y) => hit(10, y)), [true, false, false, true])
})

test('341 黑边不透明度：setLetterboxAlpha 写活的节点，0 时不可见；建好时不可见；没有标志时读数为 null、调用是空操作', () => {
  const { scene } = makeScene({ letterboxInBreaks: true })
  assert.deepEqual(scene.letterboxState(), { alpha: 0, visible: false })
  scene.setLetterboxAlpha(0.5)
  assert.deepEqual(scene.letterboxState(), { alpha: 0.5, visible: true })
  scene.setLetterboxAlpha(0)
  assert.deepEqual(scene.letterboxState(), { alpha: 0, visible: false })
  // 只读钩子（e2e 读它；键名是接缝的一部分，这里写死）。
  const host: HookHost = {}
  const off = scene.installHooks(() => 0, host)
  scene.setLetterboxAlpha(1)
  assert.deepEqual((host.__owBreakLetterboxState as () => unknown)(), { alpha: 1, visible: true })
  off()
  assert.equal('__owBreakLetterboxState' in host, false, '钩子随摘挂一并摘掉')

  const plain = makeScene()
  assert.equal(plain.scene.letterboxState(), null)
  plain.scene.setLetterboxAlpha(1)
  assert.equal(plain.scene.letterboxState(), null)
})

test('341 黑边销毁：scene.dispose 之后黑边节点已销毁，钩子也摘掉', () => {
  const { scene } = makeScene({ letterboxInBreaks: true })
  const lb = scene.contentRoot.getChildByLabel('break-letterbox') as Graphics
  const host: HookHost = {}
  scene.installHooks(() => 0, host)
  scene.dispose()
  assert.equal(lb.destroyed, true)
  assert.equal('__owBreakLetterboxState' in host, false)
})

test('playfieldRoot 把模式渲染器的 addChildAt(body, 0) 关在自己里面：滑条主体不会沉到背景 / 故事板之下', () => {
  const { scene, stage } = makeScene()
  const body = new Sprite()
  const other = new Sprite()
  scene.playfieldRoot.addChild(other)
  scene.playfieldRoot.addChildAt(body, 0) // OsuPlayfieldRenderer.ts:359 的写法
  assert.equal(scene.contentRoot.children.indexOf(scene.playfieldRoot), 2)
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

// 37c：`UseSkinSprites`——故事板声明了才问皮肤；皮肤里有的预载皮肤那份（键 `skin:…`、字节取自皮肤），没有的仍是故事板自己的文件。
test('UseSkinSprites：声明了就走皮肤优先（预载的是皮肤那份，皮肤没有的回落到归档）；没声明时皮肤即使有同名图也不看', async () => {
  const skin = {
    has: (name: string) => name === 'fg' || name === 'an0' || name === 'an1' || name === 'an2',
    texture: (name: string) => (name === 'fg' ? { bytes: new Uint8Array([7, 7]), mime: 'image/png', scaleAdjust: 1 } : name.startsWith('an') ? { bytes: new Uint8Array([9, 9]), mime: 'image/png', scaleAdjust: 1 } : undefined),
  }
  const declared = { ...storyboard(), useSkinSprites: true }
  const resolved: string[] = []
  const d = fakeDecode()
  const withSkin = makeScene({ storyboard: declared, resolved, decode: d, skin })
  await withSkin.scene.prefetchStoryboard()
  // bg / ov 皮肤里没有 → 归档；fg 与动画（皮肤里有 3 张帧，忽略 FrameCount = 2）→ 皮肤，从不去问归档。
  assert.deepEqual(resolved, ['bg.png', 'ov.png'])
  assert.deepEqual(
    d.calls.map((c) => c.bytes[0]),
    [20, 7, 20, 9, 9, 9],
    '解码顺序 = 首次出现时间：bg（归档）、fg（皮肤）、ov（归档），动画 3 帧（皮肤）',
  )
  assert.equal(withSkin.scene.textures!.status('skin:fg'), 'ready')
  assert.equal(withSkin.scene.textures!.status('skin:an2'), 'ready')
  withSkin.scene.dispose()

  const plainResolved: string[] = []
  const plain = makeScene({ storyboard: storyboard(), resolved: plainResolved, skin })
  await plain.scene.prefetchStoryboard()
  assert.deepEqual(plainResolved, ['bg.png', 'fg.png', 'ov.png', 'an0.png', 'an1.png'], '没声明 UseSkinSprites：皮肤不参与')
  plain.scene.dispose()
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

test('内容层中心：pivot 与 position 都在画布中心，resize 之后跟着变（官方 Content 的 Anchor/Origin = Centre）', () => {
  const { scene } = makeScene()
  assert.deepEqual([scene.contentRoot.pivot.x, scene.contentRoot.pivot.y], [320, 240])
  assert.deepEqual([scene.contentRoot.position.x, scene.contentRoot.position.y], [320, 240])
  scene.resize(1280, 720)
  assert.deepEqual([scene.contentRoot.pivot.x, scene.contentRoot.pivot.y], [640, 360])
  assert.deepEqual([scene.contentRoot.position.x, scene.contentRoot.position.y], [640, 360])
})

test('失败演出：beginFail 之后黑块在内容层第 0 位、遮罩挂上并跟着 resize 改尺寸；setFailContent(null) 之后全部复原', () => {
  const { scene } = makeScene()
  scene.beginFail()
  const black = scene.contentRoot.children[0]
  assert.equal(black.label, 'fail-black')
  // Pixi 的 `mask` 类型是 `number | Container | null`，这里按 label 取遮罩子节点，再断言它就是内容层的遮罩。
  const maskShape = scene.contentRoot.getChildByLabel('fail-mask')
  assert.ok(maskShape, '遮罩作为内容层的子节点在树上')
  assert.equal(scene.contentRoot.mask, maskShape, '内容层的遮罩就是那个子节点')
  // 黑块与遮罩都铺满画布（640 × 480）。
  assert.deepEqual([black.getLocalBounds().width, black.getLocalBounds().height], [640, 480])
  scene.resize(1280, 720)
  assert.deepEqual([black.getLocalBounds().width, black.getLocalBounds().height], [1280, 720])
  assert.deepEqual([maskShape!.getLocalBounds().width, maskShape!.getLocalBounds().height], [1280, 720])

  scene.setFailContent({ scale: 0.85, rotationDeg: 1, colour: 128 / 255 })
  assert.equal(scene.contentRoot.scale.x, 0.85)
  assert.equal(scene.contentRoot.tint, 0x808080)
  scene.setFailContent(null)
  assert.equal(scene.contentRoot.scale.x, 1)
  assert.equal(scene.contentRoot.scale.y, 1)
  assert.equal(scene.contentRoot.rotation, 0)
  assert.equal(scene.contentRoot.tint, 0xffffff)
  // Pixi 的 `mask` 读数是 `_maskEffect?.mask`：摘掉之后是 undefined（不是 null）。判据是「不再是那个遮罩」。
  assert.ok(scene.contentRoot.mask == null, '遮罩摘掉')
  assert.equal(scene.contentRoot.children.some((c) => c.label === 'fail-black' || c.label === 'fail-mask'), false, '黑块与遮罩销毁、不再在树上')
  assert.deepEqual(scene.contentRoot.children, [scene.under!.root, scene.fountainRoot, scene.playfieldRoot, scene.over!.root])
})

test('失败演出的旋转以弧度写进 Pixi（1° = π/180 弧度）', () => {
  const { scene } = makeScene()
  scene.setFailContent({ scale: 1, rotationDeg: 1, colour: 1 })
  assert.ok(Math.abs(scene.contentRoot.rotation - Math.PI / 180) < 1e-12)
  assert.equal(scene.contentRoot.tint, 0xffffff)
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
  const content = scene.contentRoot
  const textureHandles = [...d.handles]
  scene.beginFail()
  scene.dispose()
  scene.dispose()
  assert.equal(stage.children.length, 0)
  assert.equal(under.root.destroyed, true)
  assert.equal(over.root.destroyed, true)
  assert.equal(playfield.destroyed, true)
  assert.equal(content.destroyed, true, '内容层在最后销毁')
  assert.ok(content.mask == null, '销毁前遮罩引用已摘掉（Pixi 读数为 undefined）')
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

// ---- 37b 段 C：视频（按视频元素给来源，经 underlay 的视频槽）----

function videoStoryboard() {
  return makeStoryboard([makeLayer('Video', [makeVideoElement({ startTime: 1000, path: 'a.mp4' }), makeVideoElement({ startTime: 2000, path: 'b.mp4' })]), makeLayer('Overlay', [])])
}

function videoScene(extra: { storyboardShown?: boolean } = {}) {
  const host = makeVideoHost()
  const asked: string[] = []
  const made = makeScene({
    storyboard: videoStoryboard(),
    storyboardShown: extra.storyboardShown,
    resolveVideo: (video) => {
      asked.push(video.path)
      return { source: new Uint8Array([1]), mime: 'video/mp4', host }
    },
  })
  return { ...made, host, asked }
}

test('视频：resolveVideo 只给 underlay（Video 层在那里）；每个视频元素各调用一次、各建一个实体', () => {
  const { scene, host, asked } = videoScene()
  assert.deepEqual(asked, ['a.mp4', 'b.mp4'])
  assert.equal(host.videos.length, 2)
  assert.equal(scene.under!.getState().videos.length, 2)
  assert.deepEqual(scene.over!.getState().videos, [])
  scene.dispose()
})

test('视频：update 的第 4 个参数把音轨播放状态传给视频（暂停时视频暂停、速率跟游玩速率）', () => {
  const { scene, host } = videoScene()
  for (const v of host.videos) v.loadMetadata(10, 64, 36)
  scene.update(3000, true, 0, { playing: true, rate: 1.5 })
  assert.equal(host.videos[0].paused, false)
  assert.equal(host.videos[0].playbackRate, 1.5)
  scene.update(3100, true, 16, { playing: false, rate: 1.5 })
  assert.equal(host.videos[0].paused, true)
  scene.dispose()
})

test('视频：storyboardShown 为 false 进入时不取字节、不建 <video>；产品视觉把故事板开出来才建（总开关）', () => {
  const { scene, host, asked } = videoScene({ storyboardShown: false })
  scene.update(0, true, 0)
  assert.deepEqual(asked, [])
  assert.equal(host.videos.length, 0)
  scene.setProductVisual({ backdropDim: 0.7, blurSigma: 0, storyboardDim: 0.7, storyboardShown: true }, 0, { snap: true })
  assert.equal(host.videos.length, 2)
  scene.dispose()
})

test('视频：销毁场景撤销全部视频（先 pause、去 src、load，再撤销 blob URL）', () => {
  const { scene, host } = videoScene()
  scene.dispose()
  assert.deepEqual(host.revoked, ['blob:fake-1', 'blob:fake-2'])
  const log = host.log
  for (const url of host.urls) {
    const revokeAt = log.indexOf(`revoke:${url}`)
    assert.ok(revokeAt > log.lastIndexOf('load', revokeAt), `撤销 ${url} 之前要已经 load()`)
  }
})
