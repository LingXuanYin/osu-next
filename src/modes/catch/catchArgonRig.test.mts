// `catchArgonLook.ts` 与 `catchArgonRig.ts` 单测（19f-b）：部件选取、tile、tint、尺寸、层转速、分层挂载、香蕉光晕组。
// 期望值按官方部件表（`ArgonFruitPiece.cs` / `ArgonDropletPiece.cs` / `ArgonBananaPiece.cs`）独立写出，不调用产品里的取值函数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BufferImageSource, Container, Rectangle, Texture } from 'pixi.js'
import { argonAtlasLayout } from './argonAtlas.ts'
import { ArgonPieceRig, type ArgonRigFrame } from './catchArgonRig.ts'
import { ARGON_HYPER_BORDER_TINT, argonLook, argonPartTileKey, argonPartTint, argonPieceKindOf } from './catchArgonLook.ts'
import { argonPieceParts } from './argonPieces.ts'

const SCALE = 0.125

function makeTiles(): Map<string, Texture> {
  const layout = argonAtlasLayout(SCALE)
  const source = new BufferImageSource({ resource: new Uint8Array(layout.width * layout.height * 4), width: layout.width, height: layout.height })
  const tiles = new Map<string, Texture>()
  for (const [key, r] of layout.rects) tiles.set(key, new Texture({ source, frame: new Rectangle(r.x, r.y, r.w, r.h), label: key }))
  return tiles
}

function makeRig(): { rig: ArgonPieceRig; normal: Container; add: Container } {
  // 与渲染器一致：两个子层挂在同一个父层下，标签 `<层>/normal`、`<层>/add`，普通在前、加法在后。
  const layer = new Container()
  layer.label = 'L'
  const normal = new Container()
  normal.label = 'L/normal'
  const add = new Container()
  add.label = 'L/add'
  layer.addChild(normal, add)
  return { rig: new ArgonPieceRig(normal, add, makeTiles()), normal, add }
}

const UNIT = 0.57 // csScaleNoFudge(4)

function frame(over: Partial<ArgonRigFrame> = {}): ArgonRigFrame {
  return { kind: 'fruit', objectTimeMs: 3000, accent: 0x336699, isHyper: false, trackTimeMs: 2800, originMs: 2400, localUnitPx: UNIT, flare: null, ...over }
}

const visibleIds = (rig: ArgonPieceRig): string[] => rig.snapshot().filter((p) => p.visible).map((p) => p.id)
const part = (rig: ArgonPieceRig, id: string) => rig.snapshot().find((p) => p.id === id)!

test('kind → piece：tinyDroplet 用 droplet 的 piece（官方 DrawableTinyDroplet 只改 ScaleFactor）', () => {
  assert.equal(argonPieceKindOf('fruit'), 'fruit')
  assert.equal(argonPieceKindOf('droplet'), 'droplet')
  assert.equal(argonPieceKindOf('tinyDroplet'), 'droplet')
  assert.equal(argonPieceKindOf('banana'), 'banana')
})

test('tint：blob 三层吃 AccentColour、白点与光晕恒白、hyper 边恒为默认 hyper 色（不吃皮肤色，ArgonFruitPiece.cs:78-88）', () => {
  const colours = { accent: 0x123456 }
  const byId = (id: string) => argonPieceParts('banana').find((p) => p.id === id)!
  assert.equal(argonPartTint(byId('large'), colours), 0x123456)
  assert.equal(argonPartTint(byId('mid'), colours), 0x123456)
  assert.equal(argonPartTint(byId('small'), colours), 0x123456)
  assert.equal(argonPartTint(byId('centre'), colours), 0xffffff)
  assert.equal(argonPartTint(byId('halo-glow'), colours), 0xffffff)
  assert.equal(argonPartTint(byId('flare-ellipse'), colours), 0xffffff)
  assert.equal(argonPartTint(byId('hyper'), colours), 0xff0000)
  assert.equal(ARGON_HYPER_BORDER_TINT, 0xff0000)
})

test('tile：blob 按 (radius, 形状下标)，hyper 光圈与大层共用形状；支持 tile 各有唯一 key', () => {
  const look = argonLook('fruit', 3000)
  const byId = (id: string) => look.parts.find((p) => p.id === id)!
  assert.equal(argonPartTileKey(byId('large'), look.random), `blob:0.5:${look.random.largeSeed}`)
  assert.equal(argonPartTileKey(byId('hyper'), look.random), `blob:0.08:${look.random.largeSeed}`)
  assert.equal(argonPartTileKey(byId('mid'), look.random), `blob:0.2:${look.random.midSeed}`)
  assert.equal(argonPartTileKey(byId('small'), look.random), `blob:0.05:${look.random.smallSeed}`)
  assert.equal(argonPartTileKey(byId('centre'), look.random), 'disc')
  const droplet = argonLook('droplet', 3000)
  assert.equal(argonPartTileKey(droplet.parts.find((p) => p.id === 'mid')!, droplet.random), `blob:0.4:${droplet.random.midSeed}`)
  const banana = argonLook('banana', 3000)
  const tiles = new Set(banana.parts.map((p) => argonPartTileKey(p, banana.random)))
  for (const k of ['disc', 'haloGlow', 'haloRing', 'flareLine']) assert.ok(tiles.has(k), k)
})

test('果实：非 hyper 时画白点 + 三层 blob；hyper 边、光晕全部不画；尺寸 = 局部单位 × UNIT（大层 1.1 倍，其余 1 倍，白点 20）', () => {
  const { rig } = makeRig()
  rig.update(frame())
  assert.deepEqual(visibleIds(rig), ['centre', 'large', 'mid', 'small'])
  assert.equal(rig.stabiliser.visible, false)
  const eps = 1e-9
  assert.ok(Math.abs(part(rig, 'centre').width - 20 * UNIT) < eps)
  assert.ok(Math.abs(part(rig, 'large').width - 1.1 * 128 * UNIT) < eps)
  assert.ok(Math.abs(part(rig, 'mid').width - 128 * UNIT) < eps)
  assert.ok(Math.abs(part(rig, 'small').height - 128 * UNIT) < eps)
  assert.deepEqual([part(rig, 'large').alpha, part(rig, 'mid').alpha, part(rig, 'small').alpha, part(rig, 'centre').alpha], [0.15, 0.5, 1, 1])
  assert.deepEqual([part(rig, 'large').tint, part(rig, 'centre').tint], [0x336699, 0xffffff])
  assert.deepEqual([part(rig, 'large').blend, part(rig, 'centre').blend], ['add', 'normal'])
})

test('果实 hyper：多一个红色加法 hyper 边（1.15 倍、alpha 1）', () => {
  const { rig } = makeRig()
  rig.update(frame({ isHyper: true }))
  assert.deepEqual(visibleIds(rig), ['centre', 'large', 'mid', 'small', 'hyper'])
  const h = part(rig, 'hyper')
  assert.equal(h.tint, 0xff0000)
  assert.equal(h.alpha, 1)
  assert.equal(h.blend, 'add')
  assert.ok(Math.abs(h.width - 1.15 * 128 * UNIT) < 1e-9)
  assert.equal(h.rotation, 0, 'hyper 边不旋转')
})

test('水滴：白点 + 两层 blob（0.7 与 0.49 倍）+ hyper 边（0.7 倍、alpha 恒 1，裁定 C）；没有小层', () => {
  const { rig } = makeRig()
  rig.update(frame({ kind: 'droplet', isHyper: true }))
  assert.deepEqual(visibleIds(rig), ['centre', 'large', 'mid', 'hyper'])
  assert.ok(Math.abs(part(rig, 'large').width - 128 * 0.7 * UNIT) < 1e-9)
  assert.ok(Math.abs(part(rig, 'mid').width - 128 * 0.7 * 0.7 * UNIT) < 1e-9)
  assert.ok(Math.abs(part(rig, 'hyper').width - 128 * 0.7 * UNIT) < 1e-9)
  assert.equal(part(rig, 'hyper').alpha, 1)
  assert.match(part(rig, 'mid').tile, /^blob:0\.4:/)
  assert.ok(Math.abs(part(rig, 'centre').width - 20 * UNIT) < 1e-9, '白点不随 layers 的 0.7 缩放')
})

test('层转速：fruit 第 0 层不转、第 1 层 +0.04·rr、第 2 层 −0.08·rr（度/毫秒）；droplet 第 0 层 −0.4·rr、第 1 层 −0.2·rr；起点是 originMs', () => {
  const { rig } = makeRig()
  const t = 5000
  rig.update(frame({ trackTimeMs: t, originMs: t })) // 刚创建：全部 0
  for (const id of ['large', 'mid', 'small']) assert.equal(part(rig, id).rotation, 0, id)
  const dt = 700
  rig.update(frame({ trackTimeMs: t + dt, originMs: t }))
  const rr = argonLook('fruit', 3000).random.rotationRandomness
  const deg = (r: number) => (r * 180) / Math.PI
  assert.ok(Math.abs(deg(part(rig, 'large').rotation) - 0) < 1e-9)
  assert.ok(Math.abs(deg(part(rig, 'mid').rotation) - 0.04 * rr * dt) < 1e-6)
  assert.ok(Math.abs(deg(part(rig, 'small').rotation) - -0.08 * rr * dt) < 1e-6)
  rig.update(frame({ kind: 'droplet', trackTimeMs: t + dt, originMs: t }))
  const rd = argonLook('droplet', 3000).random.rotationRandomness
  assert.ok(rd > 0, '水滴的 rr 不带符号')
  assert.ok(Math.abs(deg(part(rig, 'large').rotation) - -0.4 * rd * dt) < 1e-6)
  assert.ok(Math.abs(deg(part(rig, 'mid').rotation) - -0.2 * rd * dt) < 1e-6)
})

test('香蕉光晕：alpha = 部件 alpha × 窗口 alpha；光晕组按给定角度反转、X 缩放 0.4 + 0.6 / 显示缩放；左线镜像、两线中心在 ±102.4 局部单位', () => {
  const { rig } = makeRig()
  rig.update(frame({ kind: 'banana', flare: { alpha: 0.5, displayScale: 0.6, counterRotationRad: 0.3 } }))
  assert.deepEqual(visibleIds(rig), ['centre', 'large', 'mid', 'small', 'flare-ellipse', 'flare-line-left', 'flare-line-right', 'halo-glow', 'halo-ring'])
  assert.equal(rig.stabiliser.visible, true)
  assert.ok(Math.abs(rig.stabiliser.rotation - 0.3) < 1e-12)
  assert.ok(Math.abs(rig.stabiliser.scale.x - (0.4 + 0.6 / 0.6)) < 1e-12)
  assert.equal(rig.stabiliser.scale.y, 1)
  assert.ok(Math.abs(part(rig, 'flare-ellipse').alpha - 0.4 * 0.5) < 1e-12)
  assert.ok(Math.abs(part(rig, 'flare-line-left').alpha - 0.5) < 1e-12)
  assert.ok(Math.abs(part(rig, 'halo-glow').alpha - 0.1 * 0.5) < 1e-12)
  assert.ok(Math.abs(part(rig, 'halo-ring').alpha - 0.1 * 0.5) < 1e-12)
  assert.equal(part(rig, 'flare-line-left').mirrored, true)
  assert.equal(part(rig, 'flare-line-right').mirrored, false)
  assert.ok(Math.abs(part(rig, 'flare-line-left').x - -102.4 * UNIT) < 1e-9)
  assert.ok(Math.abs(part(rig, 'flare-line-right').x - 102.4 * UNIT) < 1e-9)
  assert.ok(Math.abs(part(rig, 'flare-ellipse').width - 200 * UNIT) < 1e-9)
  assert.ok(Math.abs(part(rig, 'flare-ellipse').height - 8 * UNIT) < 1e-9)
  assert.ok(Math.abs(part(rig, 'flare-line-right').width - 204.8 * UNIT) < 1e-9)
  assert.ok(Math.abs(part(rig, 'halo-glow').width - (153.6 + 100) * UNIT) < 1e-9)
  assert.ok(Math.abs(part(rig, 'halo-ring').width - 153.6 * UNIT) < 1e-9)
})

test('香蕉没有光晕（flare = null，盘上 / 掉落的香蕉）：光晕部件与光晕组全部隐藏，其余照常；显示缩放为 0 时 X 缩放不是 NaN / Infinity', () => {
  const { rig } = makeRig()
  rig.update(frame({ kind: 'banana', flare: null }))
  assert.deepEqual(visibleIds(rig), ['centre', 'large', 'mid', 'small'])
  assert.equal(rig.stabiliser.visible, false)
  rig.update(frame({ kind: 'banana', flare: { alpha: 0, displayScale: 0, counterRotationRad: 0 } }))
  assert.ok(Number.isFinite(rig.stabiliser.scale.x))
})

test('分层挂载（裁定 7）：普通混合部件在普通父节点、加法部件在加法父节点、光晕组在加法父节点的最后一个子节点', () => {
  const { rig, normal, add } = makeRig()
  rig.update(frame({ kind: 'banana', isHyper: true, flare: { alpha: 1, displayScale: 1, counterRotationRad: 0 } }))
  const normalIds = normal.children.length
  const addIds = add.children.length
  assert.equal(normalIds, 2, '普通层：白点、香蕉描边环')
  assert.equal(addIds, 6, '加法层：large / mid / small / hyper / halo-glow + 光晕组')
  assert.equal(add.children[add.children.length - 1], rig.stabiliser, '光晕组在加法层最后（`fadeContent` 在 `layers` 之上）')
  assert.equal(rig.stabiliser.children.length, 3, '光晕组：椭圆、左右渐变线')
  for (const c of normal.children) assert.equal((c as { blendMode: string }).blendMode, 'normal')
  for (const c of add.children) if (c !== rig.stabiliser) assert.equal((c as { blendMode: string }).blendMode, 'add')
  for (const c of rig.stabiliser.children) assert.equal((c as { blendMode: string }).blendMode, 'add')
  // 快照里的挂载信息读自真实场景树：子层标签与它在父层里的次序（普通 0、加法 1），光晕组里的部件也算在加法子层
  for (const p of rig.snapshot()) {
    assert.equal(p.sublayer, `L/${p.layer}`, p.id)
    assert.equal(p.sublayerOrder, p.layer === 'normal' ? 0 : 1, p.id)
  }
})

test('池化复用：同一个 rig 换 kind / 换物件时间后，部件、tile、tint 都按新物件重算；hide() 全部隐藏', () => {
  const { rig } = makeRig()
  rig.update(frame({ kind: 'fruit', objectTimeMs: 1000, accent: 0xff0000 }))
  const first = { large: part(rig, 'large').tile, mid: part(rig, 'mid').tile }
  rig.update(frame({ kind: 'droplet', objectTimeMs: 1000 }))
  assert.match(part(rig, 'mid').tile, /^blob:0\.4:/)
  assert.equal(part(rig, 'small').visible, false)
  rig.update(frame({ kind: 'fruit', objectTimeMs: 1000, accent: 0x00ff00 }))
  assert.equal(part(rig, 'large').tile, first.large)
  assert.equal(part(rig, 'mid').tile, first.mid)
  assert.equal(part(rig, 'large').tint, 0x00ff00)
  // 不同的物件时间 ⇒ 至少有一些形状不同（8 选 1，扫 40 个时间必然出现差异）
  const tiles = new Set<string>()
  for (let t = 0; t < 40; t++) {
    rig.update(frame({ objectTimeMs: 1000 + t * 37 }))
    tiles.add(part(rig, 'large').tile)
  }
  assert.ok(tiles.size > 1)
  rig.hide()
  assert.deepEqual(visibleIds(rig), [])
  assert.equal(rig.stabiliser.visible, false)
})
