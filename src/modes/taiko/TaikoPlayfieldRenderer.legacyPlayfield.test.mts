// 39j：导入皮肤的旧版 taiko 组件接进渲染器——判定圈、鼓面、轨道条、鼓卷 tick。Node 里跑真实的渲染器（桩见 `taikoRendererTestKit.mts`），读 Pixi 场景图的真实状态（精灵的显示尺寸与位置、alpha、可见性），不读像素；
// 像素由 `tests/39j-taiko-legacy-playfield.spec.ts` 覆盖。
//
// 官方（`osu.Game.Rulesets.Taiko/Skinning/Legacy/`，`pinned-b11b274d`）：
//   - 门（`TaikoLegacySkinTransformer.cs`）：鼓面 `taiko-bar-left`（:121-123）、判定圈 `taikobigcircle`（:146-148）、右条 `taiko-bar-right`（:152-156），左条的门也是 `taiko-bar-right`（:158-163，满足时换成空）；
//   - 判定圈（`TaikoLegacyHitTarget.cs:28-43`）：`approachcircle` 缩放 0.83 透明度 0.47、`taikobigcircle` 缩放 0.8 透明度 0.22，都以中心为锚，不设尺寸 ⇒ 显示尺寸 = 贴图显示尺寸 × 缩放；中心在判定线上（`TaikoPlayfield.cs:98-119`）；
//   - 右条（`TaikoLegacyPlayfieldBackgroundRight.cs:29-34`）：`RelativeSizeAxes = Both`、`Size = One`，铺满整个播放场（`TaikoPlayfield.cs:70`），贴图只决定图案；
//   - 鼓面（`LegacyInputDrum.cs`）：`taiko-bar-left` 不设尺寸、放在 (0,0)；左右半鼓各 `Masking`，右半 `Origin = TopRight`、`Scale = (-1, 1)`；Rim 的 `Scale = (-1, 1)`；位置表按 `Version >= 2.1` 分两支（:69-82）；
//   - 鼓卷 tick（`TaikoLegacySkinTransformer.cs:137-138`）：`GetAnimation("sliderscorepoint", false, false)`，无门；精灵不设尺寸，居中，显示 = 贴图显示尺寸（`SkinnableDrawable` 的 `NoScaling`，`SkinnableDrawable.cs:44`）。
// 回落（票面 Agent Brief 的已知偏离）：门不满足 ⇒ 整个组件画内置外观；门满足而内部缺图 ⇒ 那一张用内置外观里对应的那一张，内置里没有对应零件的不画。
//
// **预期值纪律**：下面的比例、位置与尺寸全是官方源码字面值手写，不 import 渲染器里的常量；单位 u = barHeight / 200（`officialBarHeight`）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite } from 'pixi.js'
import { drumRollState, installBrowserStubs, officialBarHeight, officialBarTop, officialHitTargetX, officialLaneCentreY, pngOfSize, rulesetOf, withImportedSkin, type TaikoHook } from './taikoRendererTestKit.mts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { TaikoDrumRollTickState } from './TaikoRuleset.ts'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import type { TaikoAction } from './TaikoRuleset.ts'
import type { TaikoDrumReading } from '../shared/visibilityHook.ts'

const W = 1280
const H = 720
const U = officialBarHeight(W, H) / 200

function near(actual: number, want: number, tol = 1e-6): boolean {
  return Math.abs(actual - want) <= tol
}

interface Setup {
  readonly renderer: TaikoPlayfieldRenderer
  readonly stage: Container
  readonly readHook: () => TaikoHook
}

/** `files` 为空对象 = 不导入皮肤（内置外观）。`iniText` 给出时按它解析 `skin.ini`（决定 `Version`）；不给时层里没有 ini，`Version` 不答。 */
async function setup(t: TestContext, files: Record<string, Uint8Array>, iniText?: string): Promise<Setup> {
  const { onCleanup, readHook } = installBrowserStubs(t)
  if (iniText !== undefined) {
    const layer = new LegacySkinLayer({ files: new Map(Object.entries(files)), ini: parseSkinIni(iniText, { onWarning: () => {} }), comboColours: null })
    await applyImportedSkin(layer, '39j-fixture-ini')
    onCleanup(() => clearImportedSkin())
  } else if (Object.keys(files).length > 0) await withImportedSkin(onCleanup, files, '39j-fixture')
  const stage = new Container()
  const renderer = await TaikoPlayfieldRenderer.create(stage, W, H)
  t.after(() => renderer.dispose())
  renderer.render(rulesetOf([]), 0)
  return { renderer, stage, readHook }
}

function layerOf(stage: Container, label: string): Container | null {
  return (stage.children.find((c) => c.label === label) as Container | undefined) ?? null
}

/** 渲染器的私有字段（只读）。 */
function priv<T>(renderer: object, name: string): T {
  return (renderer as unknown as Record<string, T>)[name]!
}

function spritesOf(layer: Container): Sprite[] {
  return layer.children.filter((c): c is Sprite => c instanceof Sprite)
}

// ── 判定圈 ───────────────────────────────────────────────────────────────────────────────────────

test('39j 判定圈：有 taikobigcircle 与 approachcircle ⇒ 两张贴图按自身尺寸 × 0.83 / 0.8、透明度 0.47 / 0.22、中心在判定线；内置的圈与短条都不画', async (t) => {
  const { stage, renderer } = await setup(t, { 'taikobigcircle.png': pngOfSize(200, 200), 'approachcircle.png': pngOfSize(100, 120) })
  const layer = layerOf(stage, 'taiko-legacy-hit-target')
  assert.ok(layer, '门满足：旧版判定圈层在 stage 里')
  const [approach, target] = spritesOf(layer)
  assert.ok(approach && target)
  const wantCentre = { x: officialHitTargetX(W, H), y: officialLaneCentreY(W, H) }
  // 局部包围盒 × 世界缩放：层的世界变换里只有 `unit` 缩放与平移，读 getBounds 即屏幕像素。
  const a = approach.getBounds()
  const b = target.getBounds()
  assert.ok(near(a.maxX - a.minX, 100 * 0.83 * U, 1e-3), `approachcircle 宽 ${a.maxX - a.minX}，应为 100 × 0.83 × u = ${100 * 0.83 * U}`)
  assert.ok(near(a.maxY - a.minY, 120 * 0.83 * U, 1e-3), 'approachcircle 高')
  assert.ok(near(b.maxX - b.minX, 200 * 0.8 * U, 1e-3), `taikobigcircle 宽 ${b.maxX - b.minX}，应为 200 × 0.8 × u`)
  assert.ok(near(b.maxY - b.minY, 200 * 0.8 * U, 1e-3), 'taikobigcircle 高')
  assert.ok(near((a.minX + a.maxX) / 2, wantCentre.x, 1e-3) && near((a.minY + a.maxY) / 2, wantCentre.y, 1e-3), 'approachcircle 中心在判定线 × 轨道中线')
  assert.ok(near((b.minX + b.maxX) / 2, wantCentre.x, 1e-3) && near((b.minY + b.maxY) / 2, wantCentre.y, 1e-3), 'taikobigcircle 中心在判定线 × 轨道中线')
  assert.ok(near(approach.alpha, 0.47) && near(target.alpha, 0.22), `透明度 ${approach.alpha} / ${target.alpha}`)
  // 先画 approachcircle，再画 taikobigcircle（`TaikoLegacyHitTarget.cs:28-43` 的顺序）。
  assert.ok(layer.children.indexOf(approach) < layer.children.indexOf(target))
  const builtin = layerOf(stage, 'taiko-hit-target')!
  assert.equal(builtin.children.length, 4, '内置判定圈仍是四件（外圈、内圈、上下短条），只是不显示')
  for (const part of ['hitTargetOuter', 'hitTargetInner', 'hitTargetUpper', 'hitTargetLower']) assert.equal(priv<{ visible: boolean }>(renderer, part).visible, false, `内置判定圈的 ${part} 不画（门满足、两张旧版图都在）`)
  assert.equal(stage.children.indexOf(layer), stage.children.indexOf(builtin) + 1, '旧版层紧跟内置层之后（同一个层序位置）')
})

test('39j 判定圈：@2x 贴图的显示尺寸 = 原生 / 2（ScaleAdjust）', async (t) => {
  const { stage } = await setup(t, { 'taikobigcircle@2x.png': pngOfSize(300, 300) })
  const layer = layerOf(stage, 'taiko-legacy-hit-target')!
  const target = spritesOf(layer).find((s) => s.alpha < 0.3)!
  const b = target.getBounds()
  assert.ok(near(b.maxX - b.minX, (300 / 2) * 0.8 * U, 1e-3), `宽 ${b.maxX - b.minX}`)
})

test('39j 判定圈：有 taikobigcircle 而缺 approachcircle ⇒ approach 那一张回落内置外圈，内置内圈与短条没有对应零件、不画', async (t) => {
  const { stage, renderer } = await setup(t, { 'taikobigcircle.png': pngOfSize(200, 200) })
  const layer = layerOf(stage, 'taiko-legacy-hit-target')!
  assert.equal(spritesOf(layer).filter((s) => s.visible).length, 1, '只有 taikobigcircle 一张旧版精灵')
  assert.equal(priv<Container>(renderer, 'hitTarget').visible, true, '内置判定圈层还在')
  assert.equal(priv<{ visible: boolean }>(renderer, 'hitTargetOuter').visible, true, '内置外圈 = approachcircle 的替身，画')
  assert.equal(priv<{ visible: boolean }>(renderer, 'hitTargetInner').visible, false, '内置内圈 = taikobigcircle 的替身，旧版那张在，不画')
  assert.equal(priv<{ visible: boolean }>(renderer, 'hitTargetUpper').visible, false, '上短条没有旧版对应零件，不画')
  assert.equal(priv<{ visible: boolean }>(renderer, 'hitTargetLower').visible, false, '下短条没有旧版对应零件，不画')
})

test('39j 判定圈：没有 taikobigcircle（只有 approachcircle）⇒ 门不满足，整个画内置，没有旧版层', async (t) => {
  const { stage, renderer } = await setup(t, { 'approachcircle.png': pngOfSize(100, 100) })
  assert.equal(layerOf(stage, 'taiko-legacy-hit-target'), null)
  for (const part of ['hitTargetOuter', 'hitTargetInner', 'hitTargetUpper', 'hitTargetLower']) assert.equal(priv<{ visible: boolean }>(renderer, part).visible, true, part)
  assert.equal(priv<Container>(renderer, 'hitTarget').visible, true)
})

// ── 轨道条 ───────────────────────────────────────────────────────────────────────────────────────

test('39j 轨道条：有 taiko-bar-right ⇒ 铺满整个播放场（宽 = 画布宽、高 = 播放场高），与贴图自身尺寸无关；内置条（右条与左侧）不画', async (t) => {
  const { stage, renderer } = await setup(t, { 'taiko-bar-right.png': pngOfSize(37, 11) })
  const layer = layerOf(stage, 'taiko-legacy-bar')
  assert.ok(layer, '门满足：旧版右条层在 stage 里')
  const sprite = spritesOf(layer)[0]!
  const b = sprite.getBounds()
  assert.ok(near(b.minX, 0, 1e-3) && near(b.maxX, W, 1e-3), `右条横向 ${b.minX}…${b.maxX}，应铺满 0…${W}（不是贴图的 37 单位宽）`)
  assert.ok(near(b.minY, officialBarTop(H), 1e-3) && near(b.maxY, officialBarTop(H) + officialBarHeight(W, H), 1e-3), `右条纵向 ${b.minY}…${b.maxY}，应为播放场的 ${officialBarTop(H)}…${officialBarTop(H) + officialBarHeight(W, H)}`)
  assert.equal(priv<{ visible: boolean }>(renderer, 'bar').visible, false, '内置条（同时是右条与左侧背景）不画：有右条时左侧换成空（TaikoLegacySkinTransformer.cs:158-163）')
  assert.equal(stage.children.indexOf(layer), 1, '旧版右条紧跟内置条之后，在爆炸层与判定圈之下')
})

test('39j 轨道条：缩放画布后右条跟着铺满', async (t) => {
  const { stage, renderer } = await setup(t, { 'taiko-bar-right.png': pngOfSize(37, 11) })
  renderer.resize(1920, 1080)
  const b = spritesOf(layerOf(stage, 'taiko-legacy-bar')!)[0]!.getBounds()
  assert.ok(near(b.maxX, 1920, 1e-3) && near(b.maxY - b.minY, officialBarHeight(1920, 1080), 1e-3), `${b.minX}…${b.maxX} × ${b.minY}…${b.maxY}`)
})

test('39j 轨道条：没有 taiko-bar-right（只有 taiko-bar-left）⇒ 门不满足，画内置条，没有旧版右条层', async (t) => {
  const { stage, renderer } = await setup(t, { 'taiko-bar-left.png': pngOfSize(64, 64) })
  assert.equal(layerOf(stage, 'taiko-legacy-bar'), null)
  assert.equal(priv<{ visible: boolean }>(renderer, 'bar').visible, true)
})

// ── 鼓面 ─────────────────────────────────────────────────────────────────────────────────────────

/** 鼓面区域的单位坐标 → 画布像素：容器在 (0, barTop)，1 单位 = u 像素（官方 InputDrum 左上角 = 播放场左上角，`TaikoPlayfield.cs:60-66`）。 */
const drumPx = (xUnits: number, yUnits: number): { x: number; y: number } => ({ x: xUnits * U, y: officialBarTop(H) + yUnits * U })

const DRUM_FILES = {
  'taiko-bar-left.png': pngOfSize(360, 200),
  'taiko-drum-outer.png': pngOfSize(60, 50),
  'taiko-drum-inner.png': pngOfSize(40, 30),
}

type Bounds = { minX: number; maxX: number; minY: number; maxY: number }
const boundsOf = (s: Sprite): Bounds => s.getBounds()

/** 鼓面的五张精灵：底图与四个动作各一张（外圈 60×50、内盘 40×30）。读位置之前要让它们可见（静止时 Alpha 0、不可见，`getBounds` 为空），所以这里先把四只键都按下、渲染到 80 ms（淡入刚好满），之后再让它们回到静止。 */
function drumSprites(stage: Container, renderer: TaikoPlayfieldRenderer): { base: Sprite; leftRim: Sprite; leftCentre: Sprite; rightRim: Sprite; rightCentre: Sprite } {
  const layer = layerOf(stage, 'taiko-legacy-drum')
  assert.ok(layer, '门满足：旧版鼓面层在 stage 里')
  const drum = priv<{ sprites: Record<TaikoAction, Sprite> }>(renderer, 'legacyDrum')
  return { base: layer.children[0] as Sprite, leftRim: drum.sprites.rimLeft, leftCentre: drum.sprites.centreLeft, rightRim: drum.sprites.rimRight, rightCentre: drum.sprites.centreRight }
}

/** 四只键都按下并渲染到淡入刚好满的那一帧（4 个精灵都可见、alpha 1），好读它们的几何。 */
function lightAll(renderer: TaikoPlayfieldRenderer): void {
  for (const action of ['rimLeft', 'centreLeft', 'centreRight', 'rimRight'] as const) renderer.flashDrum(action, 1000)
  renderer.render(rulesetOf([]), 1080)
}

test('39j 鼓面：Version ≥ 2.1 ⇒ 底图在 (0,0)、按自身尺寸；左半 Rim 与 Centre 在 (0,0)，右半在 (112.5−56)·1.6 = 90.4 处镜像（右半的 Rim 锚 TopLeft、Centre 锚 TopRight，整体翻转）', async (t) => {
  const { stage, renderer } = await setup(t, DRUM_FILES, '[General]\nVersion: 2.7\n')
  lightAll(renderer)
  const s = drumSprites(stage, renderer)
  const base = boundsOf(s.base)
  assert.ok(near(base.minX, 0, 1e-3) && near(base.minY, officialBarTop(H), 1e-3), `底图左上角 (${base.minX}, ${base.minY})`)
  assert.ok(near(base.maxX - base.minX, 360 * U, 1e-3) && near(base.maxY - base.minY, 200 * U, 1e-3), '底图尺寸 = 贴图显示尺寸 × u（不设 Size）')
  // 左半：Centre 锚 TopLeft 在 (0,0) → x∈[0,40]；Rim 锚 TopRight 在 (0,0)、Scale(-1,1) → 翻到 x∈[0,60]
  const lc = boundsOf(s.leftCentre)
  assert.ok(near(lc.minX, 0, 1e-3) && near(lc.maxX, 40 * U, 1e-3) && near(lc.minY, drumPx(0, 0).y, 1e-3), `左 Centre ${lc.minX}…${lc.maxX}`)
  const lr = boundsOf(s.leftRim)
  assert.ok(near(lr.minX, 0, 1e-3) && near(lr.maxX, 60 * U, 1e-3) && near(lr.minY, drumPx(0, 0).y, 1e-3), `左 Rim ${lr.minX}…${lr.maxX}`)
  // 右半：半鼓内位置 x = 90.4；Centre 锚 TopRight → [90.4−40, 90.4]；整体翻转 x ↦ 180 − x → [89.6, 129.6]
  const rc = boundsOf(s.rightCentre)
  assert.ok(near(rc.minX, 89.6 * U, 1e-3) && near(rc.maxX, (89.6 + 40) * U, 1e-3), `右 Centre ${rc.minX / U}…${rc.maxX / U}（单位）应为 89.6…129.6`)
  const rr = boundsOf(s.rightRim)
  assert.ok(near(rr.minX, 89.6 * U, 1e-3) && near(rr.maxX, (89.6 + 60) * U, 1e-3), `右 Rim ${rr.minX / U}…${rr.maxX / U}（单位）应为 89.6…149.6`)
})

test('39j 鼓面：Version < 2.1 ⇒ 左 Centre (18,31)·1.6、左 Rim (8,23)·1.6、右 Centre (112.5−54, 31)·1.6、右 Rim (112.5−53, 23)·1.6', async (t) => {
  const { stage, renderer } = await setup(t, DRUM_FILES, '[General]\nVersion: 2.0\n')
  lightAll(renderer)
  const s = drumSprites(stage, renderer)
  const lc = boundsOf(s.leftCentre)
  assert.ok(near(lc.minX, 18 * 1.6 * U, 1e-3) && near(lc.minY, drumPx(0, 31 * 1.6).y, 1e-3), `左 Centre (${lc.minX / U}, ${(lc.minY - officialBarTop(H)) / U})，应为 (28.8, 49.6)`)
  const lr = boundsOf(s.leftRim)
  // Rim 锚 TopRight 在 (12.8, 36.8)、翻转 ⇒ 占 [12.8, 12.8 + 60]
  assert.ok(near(lr.minX, 8 * 1.6 * U, 1e-3) && near(lr.maxX, (8 * 1.6 + 60) * U, 1e-3) && near(lr.minY, drumPx(0, 23 * 1.6).y, 1e-3), `左 Rim ${lr.minX / U}…${lr.maxX / U}`)
  // 右 Centre 半鼓内位置 x = (112.5 − 54)·1.6 = 93.6，锚 TopRight → [93.6 − 40, 93.6]，翻转 x ↦ 180 − x → [86.4, 126.4]
  const rc = boundsOf(s.rightCentre)
  assert.ok(near(rc.minX, 86.4 * U, 1e-3) && near(rc.maxX, 126.4 * U, 1e-3) && near(rc.minY, drumPx(0, 31 * 1.6).y, 1e-3), `右 Centre ${rc.minX / U}…${rc.maxX / U}，应为 86.4…126.4`)
  // 右 Rim 半鼓内位置 x = (112.5 − 53)·1.6 = 95.2，锚 TopLeft + Scale(-1,1) → [95.2 − 60, 95.2]，翻转 → [84.8, 144.8]
  const rr = boundsOf(s.rightRim)
  assert.ok(near(rr.minX, 84.8 * U, 1e-3) && near(rr.maxX, 144.8 * U, 1e-3) && near(rr.minY, drumPx(0, 23 * 1.6).y, 1e-3), `右 Rim ${rr.minX / U}…${rr.maxX / U}，应为 84.8…144.8`)
})

test('39j 鼓面：skin.ini 写 Version: latest（没有 skin.ini 的 .osk 取的就是这个解析，`loadOsk.ts`）⇒ 走 ≥ 2.1 那一支', async (t) => {
  const { stage, renderer } = await setup(t, DRUM_FILES, '[General]\nVersion: latest\n')
  lightAll(renderer)
  assert.ok(near(boundsOf(drumSprites(stage, renderer).leftCentre).minY, drumPx(0, 0).y, 1e-3), 'latest ⇒ ≥ 2.1：左 Centre 在 y = 0')
})

test('39j 鼓面：层里没有 ini（Version 不答）⇒ 官方 `null >= 2.1` 为假，走旧的一支', async (t) => {
  const { stage, renderer } = await setup(t, DRUM_FILES)
  lightAll(renderer)
  assert.ok(near(boundsOf(drumSprites(stage, renderer).leftCentre).minY, drumPx(0, 31 * 1.6).y, 1e-3), '旧的一支：左 Centre 在 y = 49.6')
})

const pressAndRender = (renderer: TaikoPlayfieldRenderer, action: TaikoAction, pressMs: number, renderMs: number): void => {
  renderer.flashDrum(action, pressMs)
  renderer.render(rulesetOf([]), renderMs)
}

test('39j 鼓面：按下只亮那一张精灵，透明度从按下起 80 ms Out 淡入、按下后 100 ms 起 50 ms 线性淡出（Out(0.5)=0.75；80–100 ms 保持 1；125 ms=0.5；150 ms=0）', async (t) => {
  const { stage, renderer } = await setup(t, DRUM_FILES, '[General]\nVersion: 2.7\n')
  const s = drumSprites(stage, renderer)
  const all = { rimLeft: s.leftRim, centreLeft: s.leftCentre, centreRight: s.rightCentre, rimRight: s.rightRim } as const
  for (const sprite of Object.values(all)) assert.equal(sprite.visible && sprite.alpha > 0, false, '静止时每张都是 Alpha 0')
  renderer.flashDrum('rimLeft', 1000)
  const at = (ms: number): number => {
    renderer.render(rulesetOf([]), ms)
    return all.rimLeft.visible ? all.rimLeft.alpha : 0
  }
  assert.ok(near(at(1040), 0.75, 1e-9), `α(40) = ${at(1040)}`)
  assert.ok(near(at(1080), 1, 1e-9))
  assert.ok(near(at(1099), 1, 1e-9), '淡入 80 ms 结束后保持 1 直到按下后 100 ms')
  assert.ok(near(at(1125), 0.5, 1e-9), `α(125) = ${at(1125)}`)
  assert.ok(near(at(1150), 0, 1e-9))
  assert.ok(near(at(1500), 0, 1e-9))
  for (const [action, sprite] of Object.entries(all)) {
    if (action === 'rimLeft') continue
    assert.equal(sprite.visible && sprite.alpha > 0, false, `${action} 没按，不亮`)
  }
})

test('39j 鼓面：四个动作各自驱动自己的那张精灵', async (t) => {
  const { stage, renderer } = await setup(t, DRUM_FILES, '[General]\nVersion: 2.7\n')
  const s = drumSprites(stage, renderer)
  const all = { rimLeft: s.leftRim, centreLeft: s.leftCentre, centreRight: s.rightCentre, rimRight: s.rightRim } as const
  let now = 1000
  for (const [action, sprite] of Object.entries(all) as [TaikoAction, Sprite][]) {
    pressAndRender(renderer, action, now, now + 80)
    for (const [other, o] of Object.entries(all)) assert.equal(o.visible && o.alpha === 1, other === action, `${action} 按下后，${other} ${other === action ? '应' : '不应'}亮到 1`)
    assert.equal(sprite.alpha, 1)
    renderer.render(rulesetOf([]), now + 500)
    now += 1000
  }
})

test('39j 鼓面：连按——第一次 0 ms、第二次 50 ms：50 ms 处 α = Out(0.625) = 0.859375，第二次淡入 11.25 ms，α(175 ms) = 0.5', async (t) => {
  const { stage, renderer } = await setup(t, DRUM_FILES, '[General]\nVersion: 2.7\n')
  const sprite = drumSprites(stage, renderer).leftRim
  renderer.flashDrum('rimLeft', 1000)
  renderer.render(rulesetOf([]), 1050)
  const alphaAt = (ms: number): number => {
    renderer.render(rulesetOf([]), ms)
    return sprite.visible ? sprite.alpha : 0
  }
  assert.ok(near(alphaAt(1050), 0.859375, 1e-9), `α(50) = ${alphaAt(1050)}`)
  renderer.flashDrum('rimLeft', 1050)
  assert.ok(near(alphaAt(1050), 0.859375, 1e-9), '第二次按下那一刻 α 不变（淡入起点）')
  assert.ok(near(alphaAt(1061.25), 1, 1e-9), '第二次淡入 80 × (1 − 0.859375) = 11.25 ms')
  assert.ok(near(alphaAt(1175), 0.5, 1e-9), `α(175) = ${alphaAt(1175)}：第二串的淡出从 1050 + 100 = 1150 起，25 ms 走完一半`)
})

test('39j 鼓面：回放 / 自动游玩的按下走同一个入口 flashDrum——旧版鼓面与内置鼓面同样被它点亮（内置那一路不变）', async (t) => {
  const builtin = await setup(t, {})
  builtin.renderer.flashDrum('centreLeft', 1000)
  builtin.renderer.render(rulesetOf([]), 1020)
  assert.equal(priv<Record<string, { flash: Container }>>(builtin.renderer, 'drumQuadrants').centreLeft!.flash.visible, true)
})

test('39j 鼓面：有 taiko-bar-left 与 drum-outer / drum-inner ⇒ 内置鼓面整个不画', async (t) => {
  const { renderer } = await setup(t, DRUM_FILES, '[General]\nVersion: 2.7\n')
  assert.equal(priv<Container>(renderer, 'drumBody').visible, false)
})

test('39j 鼓面：有 taiko-bar-left 而缺 drum-outer ⇒ 外圈回落内置的咔（底色与按下闪光），内盘仍是旧版贴图，中缝没有对应零件、不画', async (t) => {
  const { stage, renderer } = await setup(t, { 'taiko-bar-left.png': pngOfSize(360, 200), 'taiko-drum-inner.png': pngOfSize(40, 30) }, '[General]\nVersion: 2.7\n')
  const layer = layerOf(stage, 'taiko-legacy-drum')
  assert.ok(layer, '门满足')
  const left = priv<{ rimBase: { visible: boolean }; centreBase: { visible: boolean } }>(renderer, 'drumLeft')
  const right = priv<{ rimBase: { visible: boolean }; centreBase: { visible: boolean } }>(renderer, 'drumRight')
  assert.equal(priv<Container>(renderer, 'drumBody').visible, true)
  assert.equal(left.rimBase.visible && right.rimBase.visible, true, '内置咔的底色画')
  assert.equal(left.centreBase.visible || right.centreBase.visible, false, '内置咚的底色不画（旧版内盘在）')
  assert.equal(priv<{ visible: boolean }>(renderer, 'drumSplitOuter').visible || priv<{ visible: boolean }>(renderer, 'drumSplitInner').visible, false, '中缝不画')
  const quadrants = priv<Record<string, { flash: Container }>>(renderer, 'drumQuadrants')
  renderer.flashDrum('rimLeft', 1000)
  renderer.flashDrum('centreLeft', 1000)
  renderer.render(rulesetOf([]), 1020)
  assert.equal(quadrants.rimLeft!.flash.visible, true, '内置咔的闪光替旧版外圈亮')
  assert.equal(quadrants.centreLeft!.flash.visible, false, '内盘是旧版贴图，内置咚的闪光不亮')
  const centres = spritesOfDeep(layer).filter((s) => s.texture.width === 40)
  assert.ok(centres.some((s) => s.visible && s.alpha > 0), '旧版内盘在亮')
})

test('39j 鼓面：没有 taiko-bar-left（只有 outer / inner）⇒ 门不满足，整个画内置，没有旧版层', async (t) => {
  const { stage, renderer } = await setup(t, { 'taiko-drum-outer.png': pngOfSize(60, 50), 'taiko-drum-inner.png': pngOfSize(40, 30) }, '[General]\nVersion: 2.7\n')
  assert.equal(layerOf(stage, 'taiko-legacy-drum'), null)
  assert.equal(priv<Container>(renderer, 'drumBody').visible, true)
  const quadrants = priv<Record<string, { flash: Container }>>(renderer, 'drumQuadrants')
  renderer.flashDrum('rimLeft', 1000)
  renderer.render(rulesetOf([]), 1020)
  assert.equal(quadrants.rimLeft!.flash.visible, true)
})

// ── 鼓卷 tick（D333）────────────────────────────────────────────────────────────────────────────

const TICK_S = 20_000
const tickAt = (time: number, judged = false, result: HitResult | null = null): TaikoDrumRollTickState => ({ time, hitWindowMs: 50, judged, result, judgedAtMs: judged ? time : null })

test('39j 鼓卷 tick：导入皮肤带 sliderscorepoint ⇒ 每个 tick 画这张贴图（居中、不设尺寸，显示 = 贴图显示尺寸 × u），不画 Argon 的圆与 V 形；命中后的 1.4 倍放大与淡出照旧', async (t) => {
  const { renderer } = await setup(t, { 'sliderscorepoint.png': pngOfSize(30, 20) })
  const ticks = [tickAt(TICK_S + 100), tickAt(TICK_S + 200)]
  renderer.render(rulesetOf([drumRollState(TICK_S, TICK_S + 300, 0, 0.1, { ticks })]), TICK_S)
  const roll = priv<Map<number, { ticks: { graphics: Container; glyph: Container; dot: Container; legacy: Sprite | null }[] }>>(renderer, 'drumRollAssigned').get(0)!
  assert.equal(roll.ticks.length, 2)
  for (const tv of roll.ticks) {
    assert.ok(tv.legacy, '每个 tick 有旧版精灵')
    assert.equal(tv.legacy.visible, true)
    assert.equal(tv.glyph.visible, false, 'Argon V 形不画')
    assert.equal(tv.dot.visible, false, 'Argon 首 tick 圆不画')
    const b = tv.legacy.getBounds()
    assert.ok(near(b.maxX - b.minX, 30 * U, 1e-3) && near(b.maxY - b.minY, 20 * U, 1e-3), `显示 ${b.maxX - b.minX} × ${b.maxY - b.minY}，应为 30 × 20 单位 = ${30 * U} × ${20 * U}`)
    assert.ok(near((b.minX + b.maxX) / 2, tv.graphics.getGlobalPosition().x, 1e-3) && near((b.minY + b.maxY) / 2, officialLaneCentreY(W, H), 1e-3), '居中在 tick 的位置')
  }
  // 命中后：判定时刻起 200 ms 内放大到 1.4、淡出（DrawableDrumRollTick.cs:81-83）——挂在外层容器上，与内置 tick 同一套
  const hit = [tickAt(TICK_S + 100, true, HitResult.SmallBonus)]
  renderer.render(rulesetOf([drumRollState(TICK_S, TICK_S + 300, 0, 0.1, { ticks: hit })]), TICK_S + 200)
  const tv = roll.ticks[0]!
  assert.ok(tv.graphics.scale.x > 1 && tv.graphics.alpha < 1, `命中 100 ms 后：缩放 ${tv.graphics.scale.x}、alpha ${tv.graphics.alpha}`)
})

test('39j 鼓卷 tick：@2x 的 sliderscorepoint 显示尺寸 = 原生 / 2', async (t) => {
  const { renderer } = await setup(t, { 'sliderscorepoint@2x.png': pngOfSize(60, 40) })
  renderer.render(rulesetOf([drumRollState(TICK_S, TICK_S + 300, 0, 0.1, { ticks: [tickAt(TICK_S + 100)] })]), TICK_S)
  const roll = priv<Map<number, { ticks: { legacy: Sprite | null }[] }>>(renderer, 'drumRollAssigned').get(0)!
  const b = roll.ticks[0]!.legacy!.getBounds()
  assert.ok(near(b.maxX - b.minX, 30 * U, 1e-3) && near(b.maxY - b.minY, 20 * U, 1e-3))
})

test('39j 鼓卷 tick：没有 sliderscorepoint ⇒ 画内置 Argon tick，不建旧版精灵', async (t) => {
  const { renderer } = await setup(t, { 'taiko-bar-left.png': pngOfSize(64, 64) })
  renderer.render(rulesetOf([drumRollState(TICK_S, TICK_S + 300, 0, 0.1, { ticks: [tickAt(TICK_S + 100)] })]), TICK_S)
  const roll = priv<Map<number, { ticks: { glyph: Container; dot: Container; legacy: Sprite | null }[] }>>(renderer, 'drumRollAssigned').get(0)!
  assert.equal(roll.ticks[0]!.legacy, null)
  assert.equal(roll.ticks[0]!.dot.visible, true, '首个 tick 画 Argon 的实心圆')
  assert.equal(roll.ticks[0]!.glyph.visible, false, '首个 tick 不画 V 形')
})

function spritesOfDeep(layer: Container): Sprite[] {
  const out: Sprite[] = []
  const walk = (c: Container): void => {
    for (const child of c.children) {
      if (child instanceof Sprite) out.push(child)
      else walk(child as Container)
    }
  }
  walk(layer)
  return out
}

test('39j 判定圈：内置皮肤 ⇒ 没有任何旧版层，stage 层序与改动前一致', async (t) => {
  const { stage } = await setup(t, {})
  assert.deepEqual(
    stage.children.map((c) => c.label),
    ['Graphics', 'taiko-explosions', 'taiko-hit-target', 'taiko-drum', 'taiko-bar-lines', 'taiko-objects', 'taiko-judgement', 'taiko-judgement-rings', 'taiko-proxy', 'taiko-flying'],
  )
  void officialBarTop
})

test('39j 鼓面钩子：drum.legacy.keys 给出每张按键精灵的透明度与锚点（画布坐标），按下后透明度跟着走', async (t) => {
  const { renderer, readHook } = await setup(t, DRUM_FILES, '[General]\nVersion: 2.7\n')
  const legacy = (): NonNullable<TaikoDrumReading['legacy']> => (readHook() as unknown as { drum: TaikoDrumReading }).drum.legacy!
  const rest = legacy().keys
  // Version 2.7：左半 Centre / Rim 锚在 (0,0)，右半在半鼓内 90.4 处、整体翻转 ⇒ 画布 x = (180 − 90.4)·u = 89.6·u；y = 播放场顶边。
  for (const [action, x] of [['rimLeft', 0], ['centreLeft', 0], ['centreRight', 89.6 * U], ['rimRight', 89.6 * U]] as const) {
    const key = rest[action]
    assert.ok(key, `${action} 有读数`)
    assert.ok(near(key.x, x, 1e-3) && near(key.y, officialBarTop(H), 1e-3), `${action} 锚点 (${key.x}, ${key.y})`)
    assert.equal(key.alpha, 0, `${action} 静止时 Alpha 0`)
  }
  renderer.flashDrum('centreLeft', 1000)
  renderer.render(rulesetOf([]), 1080)
  assert.equal(legacy().keys.centreLeft!.alpha, 1)
  assert.equal(legacy().keys.rimLeft!.alpha, 0)
})

test('39j 鼓面钩子：没有旧版鼓面（内置皮肤）⇒ drum.legacy 为 null', async (t) => {
  const { readHook } = await setup(t, {})
  assert.equal((readHook() as unknown as { drum: TaikoDrumReading }).drum.legacy, null)
})
