// 330：osu 转盘的层序照官方（转盘在跟随点层之下，也在判定下层与物件层之下）；转盘的失败淡出照旧跟着物件层走。
//
// 真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset`，在 Node 里渲染，断言 Pixi 场景图、可见性与 alpha（不读像素）。
// 像素层的叠放在 `tests/330-osu-spinner-layering.spec.ts`。
// 出处（`pinned-b11b274d`，只读）：`osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:60-74`（子节点顺序：`borderContainer`、`Smoke`、`spinnerProxies`、`FollowPoints`、
//   `judgementLayer`、`HitObjectContainer`、`judgementAboveHitObjectLayer`、`approachCircles`）；`:119-120`（`DrawableSpinner` 加入时 `spinnerProxies.Add(drawable.CreateProxy())`，无条件）；
//   `:220-223`（`ProxyContainer` 只按加入顺序排，没有比较器）。
// 期望值是手算的字面数，式子写在注释里。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'

const WIDTH = 1280
const HEIGHT = 720

/** AR 5：preempt 1200 ms。 */
const MAP_HEAD = `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
`

/** 转盘 1000–4000（圆心 256,192；type 12）。同一连击的圆 A（2000，在 200,170）与圆 B（2400，在 330,230，不开新连击）：A → B 有跟随线，线段穿过盘面。
 *  转盘两端都不连线（`followPointLinkSkipped`），所以跟随线只有 A → B 这一条。 */
const MAP_SPINNER_FOLLOW = `${MAP_HEAD}256,192,1000,12,0,4000,0:0:0:0:\n200,170,2000,1,0,0:0:0:0:\n330,230,2400,1,0,0:0:0:0:\n`
/** 两个转盘，圆心都在 256,192：第一个 1000–2000（容器在 2320 之后回池：结束 + 320 ms 的结束动画），第二个 5000–6000（3800 进场，取用第一个回池的容器）。 */
const MAP_TWO_SPINNERS = `${MAP_HEAD}256,192,1000,12,0,2000,0:0:0:0:\n256,192,5000,12,0,6000,0:0:0:0:\n`

const JUDGE_COLOURS = { great: 0x112233, ok: 0x445566, meh: 0x778899, miss: 0xaabbcc, ignoreMiss: 0xddeeff }

type FeedbackOptions = Parameters<typeof OsuPlayfieldRenderer.create>[4]

interface SetupResult {
  readonly stage: Container
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
}

async function setup(t: TestContext, map: string, feedback?: FeedbackOptions): Promise<SetupResult> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT, undefined, feedback)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(map, { onWarning: () => {} }))
  return { stage, renderer, ruleset }
}

function layerNamed(stage: Container, label: string): Container {
  const found = stage.children.find((c) => c.label === label)
  assert.ok(found, `舞台上应有 ${label}`)
  return found as Container
}

/** 挂着 `label` 的所有节点（深度优先，包括回池后隐藏的）。 */
function nodesLabelled(node: Container, label: string, out: Container[] = []): Container[] {
  for (const c of node.children as Container[]) {
    if (c.label === label) out.push(c)
    nodesLabelled(c, label, out)
  }
  return out
}

/** 转盘容器在场：它的某个子节点可见（回池时子节点全部隐藏）。 */
function inUse(container: Container): boolean {
  return (container.children as Container[]).some((c) => c.visible)
}

/** 节点在舞台上的顶层祖先，即舞台的直接子节点。 */
function topLevelOf(stage: Container, node: Container): Container {
  let k = node
  while (k.parent !== stage) {
    assert.ok(k.parent, `${node.label} 应挂在舞台之下`)
    k = k.parent as Container
  }
  return k
}

function isShown(node: Container): boolean {
  for (let k: Container | null = node; k; k = k.parent as Container | null) if (!k.visible) return false
  return true
}

/** 节点的世界 alpha：沿场景图父链连乘（含自己）。 */
function worldAlpha(node: Container): number {
  let a = 1
  for (let k: Container | null = node; k; k = k.parent as Container | null) a *= k.alpha
  return a
}

function onlySpinner(stage: Container): Container {
  const found = nodesLabelled(stage, 'osu-spinner')
  assert.equal(found.length, 1, `舞台上应恰有一个转盘容器（实际 ${found.length}）`)
  return found[0]!
}

test('转盘在跟随点层之下：转盘容器的舞台顶层祖先排在 osu-follow-points 与 osu-judgement-below 之前（官方 spinnerProxies 在 FollowPoints 之下）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SPINNER_FOLLOW)
  renderer.render(ruleset, 2300)
  const spinner = onlySpinner(stage)
  const top = topLevelOf(stage, spinner)
  const at = (c: Container): number => stage.children.indexOf(c)
  assert.ok(at(top) < at(layerNamed(stage, 'osu-follow-points')), `转盘的顶层祖先（${top.label || '无 label'}，下标 ${at(top)}）应在跟随点层之下`)
  assert.ok(at(top) < at(layerNamed(stage, 'osu-judgement-below')), `转盘的顶层祖先（${top.label || '无 label'}，下标 ${at(top)}）应在判定下层之下`)
})

test('同屏：转盘、可见的跟随线、判定下层的可见环爆在同一帧在场时，跟随线与环爆画在转盘之上', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SPINNER_FOLLOW, { judgement: { readJudgementColours: () => JUDGE_COLOURS, random: () => 0.5 } })
  // 不经输入：直接写 ruleset 的判定状态（渲染器只读它们，与 feedback 单测同款写法）。圆 A 在 2000 判为 GREAT（出 8 个环爆），环爆从 2000 起。
  const a = ruleset.circleStates.find((c) => c.time === 2000)!
  a.judged = true
  a.result = HitResult.Great
  a.judgedAtMs = 2000
  // 逐帧走过去（同 feedback 单测的 `makeFrameAt`）：判定层在每一帧里看见判定的出生。
  for (let f = 1900; f <= 2100; f += 20) renderer.render(ruleset, f)
  const spinner = onlySpinner(stage)
  const follow = layerNamed(stage, 'osu-follow-points')
  const below = layerNamed(stage, 'osu-judgement-below')
  assert.ok(isShown(spinner) && inUse(spinner), '前置：转盘在场且可见')
  assert.ok(follow.children.some((c) => c.visible), '前置：跟随线有可见的')
  assert.ok(below.children.some((c) => c.visible), '前置：判定下层有可见的环爆')
  const at = (c: Container): number => stage.children.indexOf(c)
  const top = topLevelOf(stage, spinner)
  assert.ok(
    at(top) < at(follow) && at(top) < at(below),
    `同屏时转盘应在跟随线与环爆之下（转盘顶层下标 ${at(top)}，跟随点层 ${at(follow)}，判定下层 ${at(below)}）`,
  )
})

test('池化与往回 seek：第二个转盘取到第一个转盘回池的容器；之后往回 render，同一时刻至多一个转盘在场，且它始终在跟随点层之下', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_TWO_SPINNERS)
  renderer.render(ruleset, 1500)
  const first = onlySpinner(stage)
  // 2400 这一帧里第一个转盘已过结束动画（2320）、回池；第二个转盘在 3800 才进场，所以不会和它同一帧取用。
  renderer.render(ruleset, 2400)
  renderer.render(ruleset, 5000)
  assert.equal(onlySpinner(stage), first, '第二个转盘应取到第一个转盘回池的容器（同一个 Pixi 容器）')
  const at = (c: Container): number => stage.children.indexOf(c)
  const follow = layerNamed(stage, 'osu-follow-points')
  let framesWithSpinner = 0
  for (let tMs = 5000; tMs >= 1500; tMs -= 250) {
    renderer.render(ruleset, tMs)
    const shown = nodesLabelled(stage, 'osu-spinner').filter(inUse)
    if (shown.length === 0) continue
    framesWithSpinner++
    assert.equal(shown.length, 1, `t=${tMs}：同一时刻至多一个转盘在场（实际 ${shown.length}）`)
    const top = topLevelOf(stage, shown[0]!)
    assert.ok(at(top) < at(follow), `t=${tMs}：转盘的顶层祖先（下标 ${at(top)}）应在跟随点层（下标 ${at(follow)}）之下`)
  }
  assert.ok(framesWithSpinner > 0, '应有转盘在场的帧')
})

test('失败淡出：转盘跟着物件层一起淡出（转盘的场景图父链 alpha 连乘 = 物件层 alpha），setFailDrop(null) 之后当场复原为 1', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SPINNER_FOLLOW)
  ;(renderer as unknown as { failBook: { random: () => number } }).failBook.random = () => 0.5
  renderer.render(ruleset, 2300)
  const spinner = onlySpinner(stage)
  const objects = layerNamed(stage, 'osu-objects')
  assert.equal(worldAlpha(spinner), 1, '前置：失败之前转盘是 1')
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 3000)
  assert.ok(objects.alpha < 1, `前置：物件层已在淡出（实际 ${objects.alpha}）`)
  assert.ok(Math.abs(worldAlpha(spinner) - objects.alpha) <= 1e-9, `转盘的世界 alpha ${worldAlpha(spinner)} 应等于物件层的 ${objects.alpha}`)
  renderer.setFailDrop(null)
  assert.equal(worldAlpha(spinner), 1, '复原（setFailDrop(null)）后转盘当场回到 1，不等下一次 render')
})
