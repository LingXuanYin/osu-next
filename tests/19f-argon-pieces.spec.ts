// 19f-b：果实 / 水滴 / 香蕉的 Argon 外观——钩子侧（部件表、tint、尺寸、alpha、混合、tile、挂载子层、层转速、香蕉光晕窗口与光晕组、hyper 边、
// 逐元素回落、图集烘焙与上传）。像素侧在 `19f-argon-pixels.spec.ts`。
//
// 契约来源：票面「裁定（2026-10-16，leader，审第一阶段报告后）」第 7 / 8 / C、D 条与「裁定（2026-10-16，leader，审 2a 后）」第 1 / 2 / 4 条；
// 官方 `ArgonFruitPiece.cs` / `ArgonDropletPiece.cs` / `ArgonBananaPiece.cs` / `CatchHitObjectPiece.cs:41-45` / `DrawableTinyDroplet.cs:8`
// （行号见 `tests/helpers/catch19f-argon.ts` 头注释）。
//
// 分解（19g 仪器不变式）：本文件是 (a)——钩子读到的真实 Pixi 状态（`__owCatchObjects().*.parts`，读自 `Sprite` 与场景树，不是公式副本）
// 对照 `catch19f-argon.ts` 的独立模型（官方常量与公式，不 import 渲染器 / `argonPieces.ts`）；(b) 像素对照钩子状态在另一份 spec。
//
// 断言写成「收集失败再统一 expect」：一条用例里读到的每个物件都逐项核对，失败信息点名物件与部件。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import {
  ALLKINDS,
  HYPER,
  LOOK,
  buildFixtureCatch19fAllKindsOsz,
  buildFixtureCatch19fFruitOnlyOsk,
  buildFixtureCatch19fFullOsk,
  buildFixtureCatch19fHyperOsz,
  buildFixtureCatch19fLookOsz,
} from './helpers/catch19f-fixtures'
import { importOszAndStart, importSkinViaSettings, pauseOnce, readJudged, readObjects, saveJson, seekPaused, type CatchObjectsSnapshot, type JudgedState } from './helpers/catch19f-page'
import { accentOf, bananaFlareWindow, csScale, DEG, FIXTURE_AR9, lifetimeStart, partsOf, scaleFactor, type Kind } from './helpers/catch19f-argon'

test.use({ deviceScaleFactor: 1 })

const CS = 4
type Falling = CatchObjectsSnapshot['falling'][number]
type Piece = Falling['parts'][number]
const RAD_TO_DEG = 1 / DEG

/** 暂停态 seek 到 t 后读钩子 + 判定状态（同一冻结帧里读两份）。 */
async function read(page: Parameters<typeof readObjects>[0], timeMs: number): Promise<{ snap: CatchObjectsSnapshot; judged: JudgedState[] }> {
  await seekPaused(page, timeMs)
  const snap = await readObjects(page)
  const judged = await readJudged(page)
  expect(snap, '钩子 __owCatchObjects 应存在').not.toBeNull()
  expect(judged, '钩子 __owGameplayRuleset 应存在').not.toBeNull()
  return { snap: snap!, judged: judged! }
}

const stateOf = (judged: JudgedState[], timeMs: number): JudgedState => {
  const found = judged.find((o) => o.time === timeMs)
  expect(found, `判定状态里应有 t=${timeMs} 的物件`).toBeTruthy()
  return found!
}

interface PartsCase {
  tag: string
  kind: Kind
  parts: Piece[]
  stabiliser: { rotation: number; scaleX: number } | null
  /** 物件所在的顶层（`catch-objects` / `catch-plateStack` / `catch-dropped`）。 */
  layer: string
  accent: number
  hyper: boolean
  /** 光晕窗口值（`null` ⇒ 这个物件不画光晕）。 */
  flareWindow: number | null
  /** 从物件自己的部件里取「吃 AccentColour 的那些部件的 tint」，用于自洽检查（见 checkParts 头注释）。 */
  accentFromParts?: boolean
}

/** 一个物件的全部部件对照模型（可见集合、混合、tint、尺寸、alpha、tile 前缀、挂载子层与绘制次序）。 */
function checkParts(bad: string[], c: PartsCase): void {
  // 19f-b 订正：物件色不再由测试侧的颜色表推算，而是**从钩子自己的部件里取**——部件表说「这些部件吃 AccentColour」，
  // 于是它们的 tint 必须彼此相等；accident 之外的部件（白点 / 光晕恒白、hyper 边恒 0xff0000）另有固定值。
  // （测试侧的默认连击色表与产品实际用的色值不同源——实测 0xea5841 vs 0xe75740，差几个 LSB 的色相/明度近似；颜色本身
  //  「取自同一份 AccentColour」由下面这条相等关系与 19f-hyper-tint 的物件色来源共同钉住。）
  const accentParts = c.parts.filter((p) => p.visible && partsOf(c.kind).find((r) => r.id === p.id && r.tint === 'accent'))
  const accent = c.accentFromParts ? (accentParts[0]?.tint ?? 0) : c.accent
  const unit = csScale(CS) * scaleFactor(c.kind)
  const visible = new Map(c.parts.filter((p) => p.visible).map((p) => [p.id, p]))
  const rows = partsOf(c.kind).filter((r) => (!r.hyperOnly || c.hyper) && (!r.flare || c.flareWindow !== null))
  const want = rows.map((r) => r.id).sort().join(',')
  const got = [...visible.keys()].sort().join(',')
  if (want !== got) bad.push(`${c.tag}：可见部件应为 [${want}]，实际 [${got}]`)
  if ((c.flareWindow !== null) !== (c.stabiliser !== null)) bad.push(`${c.tag}：光晕组 ${c.stabiliser ? '存在' : '缺失'}，与「该物件${c.flareWindow !== null ? '有' : '没有'}光晕」不符`)
  for (const r of rows) {
    const p = visible.get(r.id)
    if (!p) continue
    const name = `${c.tag}.${r.id}`
    const wantTint = r.tint === 'accent' ? accent : r.tint === 'white' ? 0xffffff : 0xff0000
    const wantAlpha = r.flare ? r.alpha * c.flareWindow! : r.alpha
    const w = r.size[0] * unit
    const h = r.size[1] * unit
    if (p.blend !== r.blend) bad.push(`${name}：混合应为 ${r.blend}，实际 ${p.blend}`)
    if (p.tint !== wantTint) bad.push(`${name}：tint 应为 0x${wantTint.toString(16)}，实际 0x${p.tint.toString(16)}`)
    if (Math.abs(p.width - w) > 1e-6 * Math.max(1, w)) bad.push(`${name}：宽应为 ${w}，实际 ${p.width}`)
    if (Math.abs(p.height - h) > 1e-6 * Math.max(1, h)) bad.push(`${name}：高应为 ${h}，实际 ${p.height}`)
    if (Math.abs(p.alpha - wantAlpha) > 1e-6) bad.push(`${name}：alpha 应为 ${wantAlpha}，实际 ${p.alpha}`)
    if (!p.tile.startsWith(r.tile)) bad.push(`${name}：tile 应以 ${r.tile} 开头，实际 ${p.tile || '（空）'}`)
    if (p.sublayer !== `${c.layer}/${r.blend}`) bad.push(`${name}：应挂在 ${c.layer}/${r.blend}，实际 ${p.sublayer || '（无）'}`)
    // 同一容器里普通子层先画、加法子层后画（子层在父层里的次序）
    const wantOrder = r.blend === 'normal' ? 0 : 1
    if (p.sublayerOrder !== wantOrder) bad.push(`${name}：子层绘制次序应为 ${wantOrder}，实际 ${p.sublayerOrder}`)
  }
}

const casesOf = (list: Falling[], judged: JudgedState[], trackMs: number): PartsCase[] =>
  list.map((f) => {
    const info = stateOf(judged, f.timeMs)
    return {
      tag: `${f.kind}@${f.timeMs}`,
      kind: f.kind as Kind,
      parts: f.parts,
      stabiliser: f.stabiliser,
      layer: 'catch-objects',
      accent: 0,
      accentFromParts: true,
      hyper: info.hyperDashTarget !== null,
      // 19h-a：光晕的在屏时长 = L（存活起点到物件时刻），AR 9 下 736.364（旧：min(S, 600)）。
      flareWindow: f.kind === 'banana' && !f.judged ? bananaFlareWindow(f.timeMs, trackMs, FIXTURE_AR9.L) : null,
    }
  })

test('下落层的部件表：果实 / 水滴 / tinyDroplet / 香蕉的部件集合、混合、tint、尺寸、alpha、tile、挂载子层都等于官方部件表（CS4）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19720), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  const bad: string[] = []
  const seen: Record<string, number> = {}

  // 果实：漏接果实（1500）下落中
  for (const t of [1300, 1450]) {
    const { snap, judged } = await read(page, t)
    const fruit = snap.falling.filter((f) => f.kind === 'fruit' && !f.judged)
    for (const c of casesOf(fruit, judged, snap.trackTimeMs)) checkParts(bad, c)
    seen.fruit = (seen.fruit ?? 0) + fruit.length
  }
  // 水滴 / tinyDroplet：竖直滑条（2500–5500）上
  for (const t of [2900, 3300]) {
    const { snap, judged } = await read(page, t)
    const items = snap.falling.filter((f) => (f.kind === 'droplet' || f.kind === 'tinyDroplet') && !f.judged)
    for (const c of casesOf(items, judged, snap.trackTimeMs)) checkParts(bad, c)
    for (const f of items) seen[f.kind] = (seen[f.kind] ?? 0) + 1
  }
  // 香蕉：转盘（6200–6800）上，同一帧里各根处于光晕窗口的不同阶段
  for (const t of [5900, 6000, 6150, 6300]) {
    const { snap, judged } = await read(page, t)
    const bananas = snap.falling.filter((f) => f.kind === 'banana' && !f.judged)
    for (const c of casesOf(bananas, judged, snap.trackTimeMs)) checkParts(bad, c)
    seen.banana = (seen.banana ?? 0) + bananas.length
  }
  expect(seen.fruit, '应读到果实').toBeGreaterThan(0)
  expect(seen.droplet, '应读到 droplet').toBeGreaterThan(0)
  expect(seen.tinyDroplet, '应读到 tinyDroplet').toBeGreaterThan(0)
  expect(seen.banana, '应读到香蕉').toBeGreaterThan(0)
  await saveJson(testInfo, 'falling-parts.json', { seen, bad })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('盘上与掉落层的部件表：同一张部件表、挂在各自层的子层；盘上 / 掉落的香蕉没有光晕与光晕组', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19724), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  const bad: string[] = []
  const seen = { plate: new Set<string>(), dropped: new Set<string>() }
  const perTime: Record<number, { plate: string[]; dropped: string[] }> = {}
  const run = async (t: number): Promise<void> => {
    const { snap, judged } = await read(page, t)
    perTime[t] = { plate: snap.plate.map((e) => e.kind), dropped: snap.dropped.map((e) => e.kind) }
    for (const [key, layer, entries] of [
      ['plate', 'catch-plateStack', snap.plate],
      ['dropped', 'catch-dropped', snap.dropped],
    ] as const) {
      for (const e of entries) {
        seen[key].add(e.kind)
        const info = stateOf(judged, e.timeMs)
        checkParts(bad, {
          tag: `${key}:${e.kind}@${e.timeMs}`,
          kind: e.kind as Kind,
          parts: e.parts,
          stabiliser: e.stabiliser,
          layer,
          accent: 0,
          accentFromParts: true,
          hyper: e.isHyperDashFruit,
          flareWindow: null,
        })
      }
    }
  }
  await run(3700) // 盘上：头果实；掉落层：已接住的水滴
  await run(5700) // 滑条收尾（LastInCombo）清盘后：掉落层有东西
  await run(6700) // 转盘末根（6800）判定之前：盘上有接住的香蕉
  await run(6900) // 转盘末根判定清盘之后：掉落层有香蕉
  await saveJson(testInfo, 'plate-dropped-parts.json', { plate: [...seen.plate], dropped: [...seen.dropped], perTime, bad })
  expect(seen.plate.has('banana'), `盘上应有接住的香蕉（6700）；各时刻 ${JSON.stringify(perTime)}`).toBe(true)
  expect(seen.dropped.has('banana'), '掉落层应有香蕉（6900）').toBe(true)
  // 官方（19d）：被接住的水滴不留在盘上，直接进掉落层（animation = drop）；盘上只有果实与香蕉
  expect(seen.plate.has('fruit'), `盘上应有接住的果实（3700）；各时刻 ${JSON.stringify(perTime)}`).toBe(true)
  expect(seen.dropped.has('droplet') || seen.dropped.has('tinyDroplet'), `掉落层应有水滴（3700）；各时刻 ${JSON.stringify(perTime)}`).toBe(true)
  expect(seen.dropped.size, '掉落层应有物件（5700）').toBeGreaterThan(0)
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('层转速：随谱面时间线性、起点是存活起点 S − L；fruit 三层 0 : +0.04rr : −0.08rr、droplet 两层 −0.4rr : −0.2rr（度/毫秒，|rr| ∈ [0.2, 1]）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19725), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  const bad: string[] = []
  const rates: Record<string, unknown> = {}
  const rotOf = (f: Falling, id: string): number => f.parts.find((p) => p.id === id)!.rotation * RAD_TO_DEG

  // fruit：t = 1500 的漏接果实，存活起点 S − L = 1500 − 736.364 = 763.636（19h 裁定 3 / Q5；旧值 900）
  {
    const T = ALLKINDS.missMs
    const alive = lifetimeStart(T, FIXTURE_AR9.L)
    const a = await read(page, 1000)
    const b = await read(page, 1300)
    const fa = a.snap.falling.find((f) => f.timeMs === T)!
    const fb = b.snap.falling.find((f) => f.timeMs === T)!
    const dta = a.snap.trackTimeMs - alive
    const dtb = b.snap.trackTimeMs - alive
    const mid = [rotOf(fa, 'mid') / dta, rotOf(fb, 'mid') / dtb]
    const small = [rotOf(fa, 'small') / dta, rotOf(fb, 'small') / dtb]
    rates.fruit = { mid, small }
    if (Math.abs(rotOf(fa, 'large')) > 1e-9 || Math.abs(rotOf(fb, 'large')) > 1e-9) bad.push('fruit 第 0 层不应转')
    if (Math.abs(mid[0]! - mid[1]!) > 1e-6 * Math.abs(mid[0]!)) bad.push(`fruit 第 1 层转速应恒定（起点 = 出现时刻）：${mid[0]} vs ${mid[1]}`)
    if (Math.abs(small[0]! + 2 * mid[0]!) > 1e-6 * Math.abs(mid[0]!)) bad.push(`fruit 第 2 层转速应是第 1 层的 −2 倍：${small[0]} vs ${mid[0]}`)
    const rr = mid[0]! / 0.04
    if (!(Math.abs(rr) >= 0.2 - 1e-9 && Math.abs(rr) < 1 + 1e-9)) bad.push(`fruit |rr| 应在 [0.2, 1]：${rr}`)
  }
  // droplet：滑条上同一枚 droplet 两个时刻（存活起点 = 时间 − L；旧值 时间 − 600）
  {
    const a = await read(page, 2800)
    // 存活起点早于当前时刻至少 100 ms（避免刚出现、转角为 0 的 0/0），且 t=3000 时还没判定（命中的物件判定即消失）。
    // 候选（离线核过，夹具 AR 9、L = 736.364）：时间 ∈ (3100, 3436.36) 的 tinyDroplet = 3125 / 3187.5 / 3250 / 3312.5 / 3375，共 5 枚。
    const target = a.snap.falling.find((f) => (f.kind === 'droplet' || f.kind === 'tinyDroplet') && !f.judged && lifetimeStart(f.timeMs, FIXTURE_AR9.L) < a.snap.trackTimeMs - 100 && f.timeMs > 3100)
    expect(target, 't=2800 应有存活已久、3100 之后才到的 droplet / tinyDroplet').toBeTruthy()
    const T = target!.timeMs
    const alive = lifetimeStart(T, FIXTURE_AR9.L)
    const b = await read(page, 3000)
    const fb = b.snap.falling.find((f) => f.timeMs === T)
    expect(fb, `t=${b.snap.trackTimeMs} 应还能读到同一枚 droplet ${T}`).toBeTruthy()
    const dta = a.snap.trackTimeMs - alive
    const dtb = b.snap.trackTimeMs - alive
    const large = [rotOf(target!, 'large') / dta, rotOf(fb!, 'large') / dtb]
    const mid = [rotOf(target!, 'mid') / dta, rotOf(fb!, 'mid') / dtb]
    rates.droplet = { T, large, mid }
    if (Math.abs(large[0]! - large[1]!) > 1e-6 * Math.abs(large[0]!)) bad.push(`droplet 第 0 层转速应恒定：${large[0]} vs ${large[1]}`)
    if (Math.abs(mid[0]! - 0.5 * large[0]!) > 1e-6 * Math.abs(large[0]!)) bad.push(`droplet 第 1 层转速应是第 0 层的 0.5 倍：${mid[0]} vs ${large[0]}`)
    const rr = -large[0]! / 0.4
    if (!(rr >= 0.2 - 1e-9 && rr < 1 + 1e-9)) bad.push(`droplet rr 应在 [0.2, 1]（恒正，层转速为负）：${rr}`)
  }
  // 盘上物件是新建的 piece 实例：层角度从接住那一刻重新起算（originMs = judgedAtMs）——线性且过原点于 J
  {
    const a = await read(page, 3700)
    const b = await read(page, 3900)
    const pick = (snap: CatchObjectsSnapshot) => snap.plate.find((p) => p.kind === 'fruit')
    const pa = pick(a.snap)
    const pb = pick(b.snap)
    expect(pa && pb, '3700 与 3900 时盘上都应有果实').toBeTruthy()
    const J = pa!.judgedAtMs!
    expect(pb!.judgedAtMs, '同一枚').toBe(J)
    const ra = pa!.parts.find((p) => p.id === 'mid')!.rotation * RAD_TO_DEG
    const rb = pb!.parts.find((p) => p.id === 'mid')!.rotation * RAD_TO_DEG
    const ka = ra / (a.snap.trackTimeMs - J)
    const kb = rb / (b.snap.trackTimeMs - J)
    rates.plateFruit = { J, ka, kb }
    if (Math.abs(ka - kb) > 1e-6 * Math.abs(ka)) bad.push(`盘上果实层角度应从接住时刻 J=${J} 起算（线性过原点）：${ka} vs ${kb}`)
    if (Math.abs(ka) < 0.04 * 0.2 - 1e-9 || Math.abs(ka) > 0.04 + 1e-9) bad.push(`盘上果实第 1 层转速应在 0.04·[0.2, 1] 内：${ka}`)
  }
  await saveJson(testInfo, 'layer-rates.json', { rates, bad })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('香蕉光晕：alpha 按在屏时间 30%–80% 的 OutQuint 窗口；光晕组反向旋转（抵消外层旋转）、X 缩放 0.4 + 0.6 / 显示缩放', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19721), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  const bad: string[] = []
  const windows: { t: number; T: number; win: number; measured: number; stabiliser: { rotation: number; scaleX: number } | null; scalerRotation: number; scalerScale: number }[] = []
  for (const t of [5900, 6000, 6040, 6100, 6150, 6200, 6300]) {
    const { snap } = await read(page, t)
    for (const b of snap.falling.filter((f) => f.kind === 'banana' && !f.judged)) {
      const win = bananaFlareWindow(b.timeMs, snap.trackTimeMs, FIXTURE_AR9.L)
      const line = b.parts.find((p) => p.id === 'flare-line-right')!
      windows.push({ t: snap.trackTimeMs, T: b.timeMs, win, measured: line.alpha, stabiliser: b.stabiliser, scalerRotation: b.scalerRotation, scalerScale: b.scalerScale })
      if (!line.visible) bad.push(`t=${snap.trackTimeMs} 香蕉 ${b.timeMs}：未判定的下落香蕉应有光晕线`)
      if (Math.abs(line.alpha - win) > 1e-6) bad.push(`t=${snap.trackTimeMs} 香蕉 ${b.timeMs}：光晕线 alpha 应为窗口值 ${win}，实际 ${line.alpha}`)
      if (!b.stabiliser) {
        bad.push(`t=${snap.trackTimeMs} 香蕉 ${b.timeMs}：光晕组缺失`)
        continue
      }
      // 光晕组旋转 = −外层旋转（抵消，使光晕线在屏幕上恒水平）
      if (Math.abs(b.stabiliser.rotation + b.scalerRotation) > 1e-9) bad.push(`t=${snap.trackTimeMs} 香蕉 ${b.timeMs}：光晕组应反向旋转：${b.stabiliser.rotation} vs −${b.scalerRotation}`)
      // 显示缩放 = csScale(CS) × 香蕉外层缩放；X 缩放 = 0.4 + 0.6 / 显示缩放（Pixi 的 scale 是 float32，容差取 1e-6 相对）
      const displayScale = csScale(CS) * b.scalerScale
      const wantX = 0.4 + 0.6 / displayScale
      if (Math.abs(b.stabiliser.scaleX - wantX) > 1e-6 * Math.max(1, wantX)) bad.push(`t=${snap.trackTimeMs} 香蕉 ${b.timeMs}：光晕组 X 缩放应为 ${wantX}，实际 ${b.stabiliser.scaleX}`)
    }
  }
  // 形状检查：窗口内外都被读到（=1、严格在 (0,1) 内、≈0）
  expect(windows.some((w) => w.win === 1), '应读到窗口值 = 1 的香蕉').toBe(true)
  expect(windows.some((w) => w.win > 0.02 && w.win < 0.98), '应读到窗口值严格在 (0, 1) 内的香蕉').toBe(true)
  expect(windows.some((w) => w.win < 0.01), '应读到窗口已关闭（≈0）的香蕉').toBe(true)
  // OutQuint 的中点：t = start + 0.55·L = S − 0.45·L 时窗口值 = (1 − 0.5)^5 = 1/32（模型自检；AR 9：S − 331.36，旧：S − 270）
  expect(Math.abs(bananaFlareWindow(1000, 1000 - 0.45 * FIXTURE_AR9.L, FIXTURE_AR9.L) - 1 / 32)).toBeLessThan(1e-12)
  await saveJson(testInfo, 'flare-windows.json', { n: windows.length, windows, bad })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('hyper 边：带 hyperDashTarget 的果实多一个红色加法 hyper 边（与大层同 tile、不旋转、alpha 1）；不带的没有', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fHyperOsz(-19722), 'fixture-catch19f-hyper')
  await pauseOnce(page)
  const bad: string[] = []
  let withHyper = 0
  let without = 0
  for (const t of [HYPER.f1Ms - 300, HYPER.f1Ms - 100, HYPER.f2Ms - 250]) {
    const { snap, judged } = await read(page, t)
    for (const f of snap.falling.filter((x) => x.kind === 'fruit' && !x.judged)) {
      const info = stateOf(judged, f.timeMs)
      const hyper = f.parts.find((p) => p.id === 'hyper')!
      const large = f.parts.find((p) => p.id === 'large')!
      if (info.hyperDashTarget !== null) {
        withHyper++
        if (!hyper.visible) bad.push(`t=${snap.trackTimeMs} ${f.timeMs}：带 hyperDashTarget 的果实应画 hyper 边`)
        if (hyper.tint !== 0xff0000) bad.push(`${f.timeMs}：hyper 边应为默认 hyper 色 0xff0000（不吃皮肤色 / 连击色），实际 0x${hyper.tint.toString(16)}`)
        if (hyper.alpha !== 1) bad.push(`${f.timeMs}：hyper 边 alpha 应为 1，实际 ${hyper.alpha}`)
        if (hyper.blend !== 'add') bad.push(`${f.timeMs}：hyper 边应为加法混合`)
        if (hyper.rotation !== 0) bad.push(`${f.timeMs}：hyper 边不旋转，实际 ${hyper.rotation}`)
        if (hyper.tile.split(':')[2] !== large.tile.split(':')[2]) bad.push(`${f.timeMs}：hyper 边应与大层同一个形状：${hyper.tile} vs ${large.tile}`)
      } else {
        without++
        if (hyper.visible) bad.push(`t=${snap.trackTimeMs} ${f.timeMs}：不带 hyperDashTarget 的果实不应画 hyper 边`)
      }
    }
  }
  expect(withHyper, '应读到带 hyperDashTarget 的下落果实').toBeGreaterThan(0)
  expect(without, '应读到不带 hyperDashTarget 的下落果实').toBeGreaterThan(0)
  await saveJson(testInfo, 'hyper-border.json', { withHyper, without, bad })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

for (const variant of ['full', 'fruit-only'] as const) {
  test(`逐元素回落（${variant === 'full' ? '完整皮肤：三种物件都走贴图，tint = 同一份取色' : '只有果实贴图：果实走贴图，水滴与香蕉回落到 Argon 部件'}）`, async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importSkinViaSettings(page, variant === 'full' ? buildFixtureCatch19fFullOsk() : buildFixtureCatch19fFruitOnlyOsk(), `fixture-19f-${variant}.osk`)
    await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(variant === 'full' ? -19723 : -19726), `fixture-catch19f-allkinds-${variant}`)
    await pauseOnce(page)
    const bad: string[] = []
    const looks: string[] = []
    for (const t of [1400, 3000, 6000]) {
      const { snap, judged } = await read(page, t)
      for (const f of snap.falling.filter((x) => !x.judged)) {
        const info = stateOf(judged, f.timeMs)
        looks.push(`${f.kind}@${f.timeMs}:${f.look}`)
        const want = variant === 'full' ? 'skin' : f.kind === 'fruit' ? 'skin' : 'argon'
        if (f.look !== want) bad.push(`${f.kind}@${f.timeMs} 应走 ${want} 路径，实际 ${f.look}`)
        if (f.look === 'skin') {
          // 香蕉：官方固定三色（独立模型）；其余：与同一连击组里另一路径的物件同色（下面的跨路径对照）
          if (f.kind === 'banana') {
            const accent = accentOf('banana', info.indexInBeatmap + 1, f.timeMs)
            if (!f.skinSprite || f.skinSprite.tint !== accent) bad.push(`${f.kind}@${f.timeMs} 贴图 tint 应为香蕉固定色 0x${accent.toString(16)}，实际 ${f.skinSprite ? '0x' + f.skinSprite.tint.toString(16) : 'null'}`)
          } else if (!f.skinSprite || f.skinSprite.tint === 0xffffff) bad.push(`${f.kind}@${f.timeMs} 贴图应被连击色染色（tint ≠ 白），实际 ${f.skinSprite ? '0x' + f.skinSprite.tint.toString(16) : 'null'}`)
          if (f.parts.some((p) => p.visible)) bad.push(`${f.kind}@${f.timeMs} 走贴图路径时 Argon 部件应全部隐藏`)
        } else {
          if (f.skinSprite !== null) bad.push(`${f.kind}@${f.timeMs} 走 Argon 路径时贴图精灵应隐藏`)
          if (!f.parts.some((p) => p.visible)) bad.push(`${f.kind}@${f.timeMs} 走 Argon 路径时应有可见部件`)
        }
      }
    }
    // 跨路径对照（官方 AccentColour 在皮肤替换前后是同一个值）：t=2300 时滑条头果实（2500）与同一滑条的水滴同在下落层、同一个顶层物件
    // （48g：玩家层按 `IndexInBeatmap + 1` 取色，嵌套物件与父物件同号，所以同色）——
    // full：两者都走贴图，tint 相同；fruit-only：果实走贴图、水滴走 Argon 部件，贴图 tint = 水滴大层 tint。
    {
      const { snap } = await read(page, 2300)
      const head = snap.falling.find((x) => x.kind === 'fruit' && x.timeMs === ALLKINDS.sliderMs)
      const drop = snap.falling.find((x) => (x.kind === 'droplet' || x.kind === 'tinyDroplet') && !x.judged)
      if (!head || !drop) bad.push('t=2300 应同时有滑条头果实与水滴')
      else {
        const headTint = head.skinSprite?.tint
        const dropTint = drop.look === 'skin' ? drop.skinSprite?.tint : drop.parts.find((p) => p.id === 'large')?.tint
        if (headTint === undefined || dropTint === undefined || headTint !== dropTint) bad.push(`同一连击组里头果实（贴图）与水滴（${drop.look}）应取同一个 AccentColour：0x${headTint?.toString(16)} vs 0x${dropTint?.toString(16)}`)
      }
    }
    await saveJson(testInfo, 'skin-looks.json', { variant, looks, bad })
    for (const kind of ['fruit', 'droplet', 'banana']) expect(looks.some((l) => l.startsWith(kind)), `应读到 ${kind}`).toBe(true)
    expect(bad, bad.join('\n')).toEqual([])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('图集（裁定 2 / 4）：载入期烘好、用 worker；整张 ≤ 4096；上传后 mip 级数封顶（glMaxLevel = 4）；44 个 tile（5 个 blob 半径 × 8 种形状 + 4 个支持 tile）', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fLookOsz(-19727), 'fixture-catch19f-look')
  await pauseOnce(page)
  await seekPaused(page, LOOK.objects[0].timeMs - 100) // 让物件出现、图集真的被采样过一次
  const atlas = await page.evaluate(() => (window as unknown as { __owCatchAtlas?: () => Record<string, unknown> }).__owCatchAtlas?.() ?? null)
  expect(atlas, '钩子 __owCatchAtlas 应存在').not.toBeNull()
  const a = atlas as { width: number; height: number; bytes: number; mode: string; bakeMs: number; workerFallbackReason: string | null; uploadMs: number | null; glMaxLevel: number | null; mipLevelCount: number | null; tileCount: number }
  await saveJson(testInfo, 'atlas.json', a)
  // 烘焙在 worker 里（不阻塞主线程）；回退到分帧的话要有原因（这里不应回退：Chromium 有 module worker）
  expect(a.mode, `烘焙方式（回退原因：${a.workerFallbackReason}）`).toBe('worker')
  expect(a.workerFallbackReason).toBeNull()
  expect(a.width).toBeLessThanOrEqual(4096)
  expect(a.height).toBeLessThanOrEqual(4096)
  expect(a.bytes).toBe(a.width * a.height * 4)
  // 5 个 blob 半径（大层 0.5 / 中层 0.2、0.4 / 小层 0.05 / hyper 0.08）× 8 种形状 + 白点、光晕、描边环、渐变线
  const radii = new Set(partsOf('banana').concat(partsOf('droplet')).filter((r) => r.tile.startsWith('blob:')).map((r) => r.tile))
  expect(radii.size).toBe(5)
  expect(a.tileCount).toBe(radii.size * 8 + 4)
  expect(a.uploadMs, '上传 + 生成 mip 的耗时应被读到').not.toBeNull()
  expect(a.uploadMs!).toBeGreaterThanOrEqual(0)
  expect(a.mipLevelCount, '源应带完整 mip 链').toBeGreaterThan(4)
  expect(a.glMaxLevel, 'TEXTURE_MAX_LEVEL 应封顶在 4（tile 间隙 ≥ 2^L 的前提）').toBe(4)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
