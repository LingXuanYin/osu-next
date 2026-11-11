// 21e 补做（leader 批准改 `playerEntryLayers.ts`）：入场层只挂 `scene.contentRoot` 一个子节点。
// 场景的写法照 `GameplayScene.test.mts`：真实的 Pixi 场景树，假渲染器 / 假滤镜 / 假解码器。
//
// 断言：
//   1. 层序：stage 上是 `[backdrop.root, loader-background-dim, player-entry]`；入场层只有 `contentRoot` 一个子节点；
//      `contentRoot` 的子节点顺序仍是 `[under.root, fountainRoot, playfieldRoot, over.root]`（05c 加入 fountainRoot）。
//   2. 坐标：入场到 t = 0（缩放 0.7）后再写失败内容层（缩放 0.85、旋转 1°），`playfieldRoot` 上一点的全局坐标等于
//      `c + Ls·Cs·R·(p − c)`（c = 画布中心，Ls = 入场缩放，Cs = 失败缩放，R = 1° 的旋转）。期望值是字面数字，附手算式，不调被测代码。
//   3. 销毁：`scene.dispose()` 之后 `entry.dispose()` 不抛错，stage 清空。
//
// 拔线（第二阶段之前在 mut-copy 副本里做，见 21e 补做说明）：副本里把构造函数改回分别挂 `under.root` / `playfieldRoot` / `over.root`，
// 断言 1 与断言 2 应当红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { GameplayScene } from '../../engine/storyboardStage/GameplayScene.ts'
import type { BackdropRenderer, BlurFilterHandle } from '../../engine/backdrop/Backdrop.ts'
import type { ImageTextureHandle } from '../../engine/backdrop/imageTexture.ts'
import { cmd, makeLayer, makeSprite, makeStoryboard, makeTexture } from '../../engine/storyboardStage/fixtures.ts'
import { PlayerEntryLayers } from './playerEntryLayers.ts'

const noopRenderer: BackdropRenderer = { render() {} }
const noopBlur: BlurFilterHandle = { setPlan() {}, attach() {}, detach() {}, destroy() {} }

/** 照 `GameplayScene.test.mts` 的 `storyboard()`：三个图层，底层、玩法之外的故事板与覆盖层都有精灵。 */
function storyboard() {
  const visible = { alpha: [cmd(0, 100000, 1, 1)] }
  return makeStoryboard([
    makeLayer('Background', [makeSprite({ layer: 'Background', path: 'bg.png', commands: visible })]),
    makeLayer('Foreground', [makeSprite({ path: 'fg.png', commands: visible }), makeSprite({ kind: 'animation', path: 'an.png', frameCount: 2, frameDelayMs: 100, commands: { alpha: [cmd(5, 100000, 1, 1)] } })]),
    makeLayer('Overlay', [makeSprite({ layer: 'Overlay', path: 'ov.png', commands: visible })]),
  ])
}

async function decodeStub(): Promise<ImageTextureHandle> {
  return { texture: makeTexture(16, 16), dispose() {} }
}

/** 一个真实的场景（带故事板，所以 under / over 都存在）与它的舞台。 */
function makeScene(width = 640, height = 480) {
  const stage = new Container()
  const scene = new GameplayScene({
    stage,
    renderer: noopRenderer,
    width,
    height,
    dpr: 1,
    storyboard: storyboard(),
    resolveAsset: () => new Uint8Array([20, 10]),
    decode: decodeStub,
    createFallbackTexture: () => makeTexture(4, 4),
    blur: noopBlur,
  })
  return { stage, scene }
}

function childByLabel(parent: Container, label: string): Container {
  const hit = parent.children.find((c) => c.label === label)
  assert.ok(hit, `舞台上应有 label 为 ${label} 的节点`)
  return hit
}

test('层序：stage 上是 [背景, 压暗层, 入场层]；入场层只挂 contentRoot；contentRoot 的子节点顺序不变（under < playfieldRoot < over）', () => {
  const { stage, scene } = makeScene()
  const entry = new PlayerEntryLayers(stage, scene, 640, 480)

  assert.equal(stage.children.length, 3, '舞台上只有背景、压暗层、入场层三个节点')
  assert.equal(stage.children[0], scene.backdrop.root)
  assert.equal(stage.children[1]!.label, 'loader-background-dim')
  assert.equal(stage.children[2]!.label, 'player-entry')

  const layer = childByLabel(stage, 'player-entry')
  assert.deepEqual(layer.children, [scene.contentRoot], '入场层的子节点只有 contentRoot')
  assert.equal(scene.contentRoot.parent, layer, 'contentRoot 挂在入场层下面')

  assert.deepEqual(scene.contentRoot.children, [scene.under!.root, scene.fountainRoot, scene.playfieldRoot, scene.over!.root], 'contentRoot 的子节点顺序与构造时一致（05c：喷泉层夹在故事板垫层与玩法根之间）')
  // 玩法根与故事板不再直接挂在舞台或入场层上。
  assert.equal(scene.playfieldRoot.parent, scene.contentRoot)
  assert.equal(scene.under!.root.parent, scene.contentRoot)
  assert.equal(scene.over!.root.parent, scene.contentRoot)

  entry.dispose()
  scene.dispose()
})

test('坐标：入场到缩放 0.7 之后，失败内容层（缩放 0.85、旋转 1°）叠加上去，玩法根上的点映到舞台上 = c + Ls·Cs·R·(p − c)（不是两次偏移，也不绕左上角）', () => {
  const { stage, scene } = makeScene(640, 480)
  const entry = new PlayerEntryLayers(stage, scene, 640, 480)
  // t = 0：入场缩放为 0.7（`loaderTimeline` 的 `CONTENT_SCALE_START`，`tween` 在 t <= 0 时取起点）。
  entry.apply(0)
  const layer = childByLabel(stage, 'player-entry')
  assert.ok(Math.abs(layer.scale.x - 0.7) < 1e-12, `入场缩放应为 0.7，实际 ${layer.scale.x}`)

  scene.setFailContent({ scale: 0.85, rotationDeg: 1, colour: 1 })

  // 手算（c = (320, 240)，Ls = 0.7，Cs = 0.85，θ = 1°，cosθ = 0.9998476951563913，sinθ = 0.01745240643728351）：
  //   p = (100, 50)：p − c = (−220, −190)；R(p−c) = (cosθ·(−220) − sinθ·(−190), sinθ·(−220) + cosθ·(−190)) = (−216.6505357113, −193.8105914959)
  //   期望 = c + 0.7 × 0.85 × R(p−c) = (191.0929312518, 124.6826980599)
  //   p = (600, 420)：p − c = (280, 180)；R(p−c) = (276.8159214851, 184.8592589306)；期望 = (484.7054732836, 349.9912590637)
  const p1 = scene.playfieldRoot.toGlobal({ x: 100, y: 50 })
  assert.ok(Math.abs(p1.x - 191.0929312518) < 1e-4, `点 (100,50) 的 x：期望 191.0929312518，实际 ${p1.x}`)
  assert.ok(Math.abs(p1.y - 124.6826980599) < 1e-4, `点 (100,50) 的 y：期望 124.6826980599，实际 ${p1.y}`)
  const p2 = scene.playfieldRoot.toGlobal({ x: 600, y: 420 })
  assert.ok(Math.abs(p2.x - 484.7054732836) < 1e-4, `点 (600,420) 的 x：期望 484.7054732836，实际 ${p2.x}`)
  assert.ok(Math.abs(p2.y - 349.9912590637) < 1e-4, `点 (600,420) 的 y：期望 349.9912590637，实际 ${p2.y}`)

  // 画布中心是不动点：c 映到 c（两次中心映射合起来仍是中心到中心）。
  const center = scene.playfieldRoot.toGlobal({ x: 320, y: 240 })
  assert.ok(Math.abs(center.x - 320) < 1e-9 && Math.abs(center.y - 240) < 1e-9, `画布中心应不动，实际 (${center.x}, ${center.y})`)

  entry.dispose()
  scene.dispose()
})

/** 压暗层的不透明度（舞台上 label 为 `loader-background-dim` 的那块黑）。 */
function dimAlpha(stage: Container): number {
  return childByLabel(stage, 'loader-background-dim').alpha
}

test('压暗层的亮度（16e）：缺省 0.8 即不透明度 0.2；放行前由调用方逐帧写入（悬停预览撤掉压暗），放行后从最后写入的值起 250 ms 线性回到 1', () => {
  const { stage, scene } = makeScene()
  const entry = new PlayerEntryLayers(stage, scene, 640, 480)
  assert.ok(Math.abs(dimAlpha(stage) - 0.2) < 1e-12, '缺省亮度 0.8')

  assert.equal(entry.setPreReleaseBrightness(1), true, '值变了：返回 true，调用方要补渲染')
  assert.equal(dimAlpha(stage), 0, '预览中压暗层撤掉')
  assert.equal(entry.setPreReleaseBrightness(1), false, '值没变：返回 false')
  entry.apply(-1)
  assert.equal(dimAlpha(stage), 0, '放行前的 apply 不把它改回 0.8')

  // 放行时亮度是 1：之后一直是 1（官方 `Player.OnEntering` 的 FadeColour(White) 从 1 走到 1）。
  entry.apply(100)
  assert.equal(dimAlpha(stage), 0)

  entry.setPreReleaseBrightness(0.9)
  entry.apply(125)
  assert.ok(Math.abs(dimAlpha(stage) - 0.05) < 1e-12, '从 0.9 起 125 ms：亮度 0.95，不透明度 0.05')
  entry.apply(250)
  assert.equal(dimAlpha(stage), 0)

  entry.dispose()
  scene.dispose()
})

test('压暗层的初值可由构造参数给（快速重开：一开始就是预览，亮度 1）', () => {
  const { stage, scene } = makeScene()
  const entry = new PlayerEntryLayers(stage, scene, 640, 480, 1)
  assert.equal(dimAlpha(stage), 0)
  entry.dispose()
  scene.dispose()
})

test('销毁：scene.dispose() 之后 entry.dispose() 不抛错，舞台清空，再次调用也不抛错', () => {
  const { stage, scene } = makeScene()
  const entry = new PlayerEntryLayers(stage, scene, 640, 480)
  entry.apply(0)
  scene.dispose()
  assert.doesNotThrow(() => entry.dispose())
  assert.doesNotThrow(() => entry.dispose())
  assert.equal(stage.children.length, 0, '舞台清空')
})
