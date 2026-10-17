// 19f-a（裁定 6）：hyperdash 染色作用于整个接盘——盘上物件与打击爆炸都被染，掉落物件不被染；无皮肤与导入 `.osk` 两条路径。
//
// 官方 `Catcher.cs:333-336`：`runHyperDashStateTransition` 对**整个 `Catcher`** 做
// `FadeColour(hyperDashing ? hyperDashColour : Color4.White, 180 ms, Easing.OutQuint)`；`Catcher` 的子节点是
// `caughtObjectContainer`（盘上物件）、`body`、`hitExplosionContainer`（`Catcher.cs:147-165`）⇒ 它们的颜色都乘上接盘当前颜色
// （`Drawable.Colour` 沿祖先链逐通道相乘）。`DroppedObjectContainer` 不是 `Catcher` 的子节点（`CatchPlayfield.cs:59-73`）⇒ 不染。
//
// 测量（每一项都是「正期望」，期望值全部由本文件自己从谱面 / 皮肤配置与官方公式推出，不读产品的 tint 函数）：
//   * 接盘本体：只留接盘层，板条中心像素 = 白 × 接盘色（无皮肤：官方默认 hyperDash 纯红；`.osk`：`[CatchTheBeat] HyperDash`）。
//   * 盘上物件：只留盘上层，每个物件的圆盘中心像素 = 连击色 × 接盘色（连击色：无皮肤 = 默认表第 2 色，`.osk` = `Combo1`）。
//   * 打击爆炸：同刻「接盘层 + 爆炸层」减「只留接盘层」= 爆炸的加法贡献；在 faint 平台外圈三个探针上逐通道与自己的 Glow 模型
//     （`sh_Masking.h` 复刻，颜色 = 物件色向白插值 0.2 后 × 接盘色，强度 = 系数 × 包络 1 − t/400）比较。
//   * 掉落物件：只留掉落层减全隐藏的背景帧 ⇒ 圆盘色（除 α）与连击色逐通道比较，被染色会把通道压向 0。
// 19f-b 订正（原值 → 新值 + 理由，仅 no-skin 配置）：19f-a 的 Argon 果实是实心圆盘，「圆盘中心像素 = 连击色 × 接盘色」；19f-b 起它是
// 「中心白点（普通混合、不染 AccentColour）+ 三层加法 blob」。
//   盘上：原值 圆盘中心 = 物件色 × 接盘色 → 新值 ① 中心白点 = 白 × 接盘色（接盘色本身）；② blob 高原采样点逐点对独立模型
//         （Σ 层 α·(部件色 × 接盘色)·覆盖率，部件色 = 钩子里的 tint，物件色由 hitLighting 钩子独立给出并核对一致）。
//   掉落：原值 圆盘色（除 α）= 物件色 → 新值 blob 高原采样点 = Σ 层 α·部件色·覆盖率·α_掉落（未被接盘色染：G、B 通道非零）。
//   理由：中心像素现在是白点，不再携带物件色；物件色只在 blob 里，必须到 blob 高原上去量。.osk 配置不变。
// 物件色（AccentColour）取自钩子 `__owCatchPlate().hitLighting[].comboColourTint`（19e 先例：颜色从钩子推、不写死；本仓的 hsl→rgb 与皮肤连击色
// 经过 `ComposedSkin` 之后的字节值不是本文件能独立重算的），被测的是「物件色 × 接盘色」这一步乘法，不是连击色表。
// 采样时刻：F1 判定（S1）后 150 ms——接盘在 hyperdash 且渐变已走完 99.99%，F2（3280）还没判定把它重置。

import { test, expect, type TestInfo, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { blobLayersOf, pickPlateauSamples, rgb } from './helpers/catch19f-argon'
import { buildFixtureCatch19fHyperOsz, buildFixtureCatch19fHyperOsk, HYPER, HYPER_OSK } from './helpers/catch19f-fixtures'
import {
  clipAround,
  getStageBox,
  importOszAndStart,
  importSkinViaSettings,
  patchMean,
  pauseOnce,
  readJudged,
  readObjects,
  saveJson,
  seekPaused,
  shoot,
  showOnlyLayers,
  type CatchObjectsSnapshot,
  type Image,
  type StageBox,
} from './helpers/catch19f-page'

test.use({ deviceScaleFactor: 1 })
const DPR = 1

// ---------------------------------------------------------------------------
// 本文件自己的模型
// ---------------------------------------------------------------------------

type Rgb = [number, number, number]

/** `catcherScale(CS) = 1 − 0.7·(CS − 5)/5`；CS4 ⇒ 1.14。`S = csScaleNoFudge = catcherScale / 2`。 */
const catcherUnit = (cs: number): number => 1 - (0.7 * (cs - 5)) / 5

// 19h-b：垂直锚点 76.8 → 115.2（官方 `CatchPlayfieldAdjustmentContainer.cs:55`：`768·((1 − 0.8)/4·3)`；原值 76.8 是把 playfield 居中算出来的）。
function playfield(stage: StageBox): { scale: number; originX: number; originY: number } {
  const gameScale = Math.min(stage.width / 1024, stage.height / 768)
  return { scale: 1.6 * gameScale, originX: (stage.width - 1024 * gameScale) / 2 + 102.4 * gameScale, originY: (stage.height - 768 * gameScale) / 2 + 115.2 * gameScale }
}

/** 逐通道相乘（官方祖先 `Colour` 乘法，Pixi 容器 tint 同语义）。 */
const mul = (a: readonly number[], b: readonly number[]): Rgb => [0, 1, 2].map((c) => Math.round((a[c]! * b[c]!) / 255)) as Rgb
/** 向白插值 0.2：`Interpolation.ValueAt(0.2, accent, White)`（逐分量线性）。 */
const towardWhite = (a: readonly number[]): Rgb => a.map((v) => Math.round(v + (255 - v) * 0.2)) as Rgb

/** `sh_Masking.h` 的 EdgeEffect Glow 系数（`CompositeDrawable.DrawNode.cs:118-164`）：盒 W×H、容器圆角 0、Radius R、Roundness。 */
function glowFactor(x: number, y: number, W: number, H: number, R: number, roundness: number): number {
  const rc = R + roundness
  const dxs = Math.abs(x) + rc - (W / 2 + R)
  const dys = Math.abs(y) + rc - (H / 2 + R)
  const maxD = Math.max(dxs, dys)
  const dist = maxD <= 0 ? maxD : Math.hypot(Math.max(0, dxs), Math.max(0, dys))
  const correction = rc <= 0 ? R : Math.max(0, R - rc)
  const a = Math.min((rc + correction) / R - dist / R, 1)
  return a <= 0 ? 0 : a * a
}

interface Config {
  name: string
  osk: boolean
  /** 接盘 hyperdash 色（无皮肤 = 官方默认纯红；皮肤 = `[CatchTheBeat] HyperDash`）。 */
  hyper: Rgb
}

const CONFIGS: Config[] = [
  { name: 'no-skin', osk: false, hyper: [255, 0, 0] },
  { name: 'osk', osk: true, hyper: [...HYPER_OSK.hyperDash] as Rgb },
]

interface HitLightingEntry {
  startTimeMs: number
  comboColourTint: number
  localOffsetX: number
  comboAtJudgement: number
}

async function readHitLighting(page: Page): Promise<HitLightingEntry[]> {
  return page.evaluate(() => (window as unknown as { __owCatchPlate?: () => { hitLighting: HitLightingEntry[] } }).__owCatchPlate?.().hitLighting ?? [])
}

async function startHyper(page: Page, testInfo: TestInfo, cfg: Config, beatmapSetId: number): Promise<{ stage: StageBox; S1: number; snap: CatchObjectsSnapshot }> {
  if (cfg.osk) await importSkinViaSettings(page, buildFixtureCatch19fHyperOsk(), 'fixture-19f-hyper.osk')
  await importOszAndStart(page, buildFixtureCatch19fHyperOsz(beatmapSetId), 'fixture-catch19f-hyper')
  await pauseOnce(page)
  // 让 F1（3100）判定：暂停态 seek 按 1000/60 ms 分步推进，S1 是检测到它的那一步。
  await seekPaused(page, HYPER.f1Ms + 20)
  const judged = await readJudged(page)
  const f1 = judged?.find((o) => o.time === HYPER.f1Ms && o.x === 256)
  expect(f1?.judged, '前提：F1 已判定').toBe(true)
  expect(f1?.result === f1?.maxResult, '前提：F1 是命中（x=256）').toBe(true)
  const S1 = f1!.judgedAtMs!
  const stage = await getStageBox(page)
  await seekPaused(page, S1 + 150)
  const snap = await readObjects(page)
  expect(snap, '钩子 __owCatchObjects 应存在').not.toBeNull()
  expect(snap!.trackTimeMs, '本帧时间基准 = S1 + 150').toBeCloseTo(S1 + 150, 6)
  expect(S1 + 150, '采样点须早于 F2 的判定（否则 hyperdash 已被重置）').toBeLessThan(HYPER.f2Ms)
  const ruleset = await page.evaluate(() => {
    const r = (window as unknown as { __owGameplayRuleset?: () => { isHyperDashing: boolean; catcherX: number } | null }).__owGameplayRuleset?.()
    return r ? { isHyperDashing: r.isHyperDashing, catcherX: r.catcherX } : null
  })
  expect(ruleset?.isHyperDashing, '前提：采样时接盘在 hyperdash').toBe(true)
  expect(ruleset?.catcherX, '前提：接盘静止在 x=256').toBe(256)
  testInfo.annotations.push({ type: `hyper-${cfg.name}`, description: `S1=${S1} track=${snap!.trackTimeMs} tints=${JSON.stringify(snap!.tints)} plate=${JSON.stringify(snap!.plate)} dropped=${JSON.stringify(snap!.dropped)}` })
  return { stage, S1, snap: snap! }
}

/** 以背景帧为底的加权质心。 */
function centroid(img: Image, bg: Image, clip: { x: number; y: number }, xCss: number, yCss: number, halfCss: number): { x: number; y: number; mass: number } | null {
  let sx = 0
  let sy = 0
  let m = 0
  const i0 = Math.max(0, Math.floor((xCss - halfCss - clip.x) * DPR))
  const i1 = Math.min(img.width - 1, Math.ceil((xCss + halfCss - clip.x) * DPR))
  const j0 = Math.max(0, Math.floor((yCss - halfCss - clip.y) * DPR))
  const j1 = Math.min(img.height - 1, Math.ceil((yCss + halfCss - clip.y) * DPR))
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      let d = 0
      for (let c = 0; c < 3; c++) d += Math.abs(img.pixels[(j * img.width + i) * img.channels + c]! - bg.pixels[(j * bg.width + i) * bg.channels + c]!)
      const w = Math.max(0, d / 3 - 6)
      sx += w * (clip.x + (i + 0.5) / DPR)
      sy += w * (clip.y + (j + 0.5) / DPR)
      m += w
    }
  }
  return m > 0 ? { x: sx / m, y: sy / m, mass: m } : null
}

for (const cfg of CONFIGS) {
  test(`hyperdash 染色（${cfg.name}）：接盘 = 白 × 接盘色，盘上物件 = 连击色 × 接盘色，打击爆炸被染，掉落物件不被染`, async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    const { stage, S1, snap } = await startHyper(page, testInfo, cfg, cfg.osk ? -19732 : -19731)
    const pf = playfield(stage)
    const hyperPacked = (cfg.hyper[0] << 16) | (cfg.hyper[1] << 8) | cfg.hyper[2]
    const line = { x: stage.left + pf.originX + 256 * pf.scale, y: stage.top + pf.originY + 340 * pf.scale }
    const layersOk: boolean[] = []

    // 钩子：三个层的 tint。
    expect.soft(snap.tints.catcher, '接盘 tint').toBe(hyperPacked)
    expect.soft(snap.tints.plateStack, '盘上层 tint = 接盘色').toBe(hyperPacked)
    expect.soft(snap.tints.hitExplosion, '爆炸层 tint = 接盘色').toBe(hyperPacked)
    expect.soft(snap.tints.dropped, '掉落层 tint 恒白').toBe(0xffffff)

    // ── 1. 接盘本体：板条中心 = 白 × 接盘色 ──
    layersOk.push(await showOnlyLayers(page, ['catch-catcher']))
    await waitForNextRenderFrame(page)
    const pillClip = clipAround(line.x, line.y, 150, 30, stage)
    const pillShot = await shoot(page, testInfo, `hyper-${cfg.name}-catcher`, pillClip, DPR, [
      [line.x, line.y],
      [line.x + 60, line.y],
    ])
    expect.soft(pillShot.record.consistent, `接盘截图应与读回一致（重拍 ${pillShot.record.retries} 次）`).toBe(true)
    const pill = patchMean(pillShot.img, pillClip, DPR, line.x, line.y, 2)
    for (const c of [0, 1, 2]) expect.soft(Math.abs(pill[c]! - cfg.hyper[c]!), `接盘板条通道 ${c}：应为 白 × ${JSON.stringify(cfg.hyper)}，实测 ${JSON.stringify(pill.map(Math.round))}`).toBeLessThanOrEqual(2)

    // ── 2. 盘上物件：圆盘中心 = 连击色 × 接盘色 ──
    layersOk.push(await showOnlyLayers(page, ['catch-plateStack']))
    await waitForNextRenderFrame(page)
    const lights = await readHitLighting(page)
    const lightAt = (fromMs: number): HitLightingEntry | undefined => lights.find((l) => l.startTimeMs >= fromMs && l.startTimeMs <= fromMs + 17)
    const colourOf = (l: HitLightingEntry | undefined): Rgb => (l ? [(l.comboColourTint >> 16) & 255, (l.comboColourTint >> 8) & 255, l.comboColourTint & 255] : [-1000, -1000, -1000])
    const accentF1 = colourOf(lightAt(HYPER.f1Ms))
    const accentX = colourOf(lightAt(HYPER.xMs))
    expect.soft(lightAt(HYPER.xMs) && lightAt(HYPER.f1Ms), `X / F1 的打击爆炸都应在窗内，实际 ${JSON.stringify(lights)}`).toBeTruthy()
    const plateExpected = mul(accentF1, cfg.hyper)
    const plateRows = snap.plate.filter((e) => e.visible)
    expect.soft(plateRows.length, `盘上应恰好有 F1 一个物件，实际 ${JSON.stringify(snap.plate)}`).toBe(1)
    const plateMeasured: unknown[] = []
    for (const [n, e] of plateRows.entries()) {
      const x = stage.left + e.canvasX
      const y = stage.top + e.canvasY
      const clip = clipAround(x, y, 40, 40, stage)
      const shot = await shoot(page, testInfo, `hyper-${cfg.name}-plate-${n}`, clip, DPR, [[x, y]])
      const centre = patchMean(shot.img, clip, DPR, x, y, 2)
      plateMeasured.push({ n, kind: e.kind, x, y, centre, consistent: shot.record.consistent })
      expect.soft(shot.record.consistent, `盘上 #${n} 截图应与读回一致（重拍 ${shot.record.retries} 次）`).toBe(true)
      if (!cfg.osk) {
        // 19f-b：Argon 路径（见头注释订正）。① 中心白点 = 白 × 接盘色。
        for (const c of [0, 1, 2]) {
          expect.soft(Math.abs(centre[c]! - cfg.hyper[c]!), `盘上 #${n}(${e.kind}) 中心白点通道 ${c}：应为 白 × 接盘色 = ${JSON.stringify(cfg.hyper)}，实测 ${JSON.stringify(centre.map(Math.round))}`).toBeLessThanOrEqual(8)
        }
        // ② blob 高原：只留盘上层的帧减全隐藏的背景帧。
        layersOk.push(await showOnlyLayers(page, []))
        await waitForNextRenderFrame(page)
        const bgShot = await shoot(page, testInfo, `hyper-${cfg.name}-plate-${n}-bg`, clip, DPR, [[x, y]])
        layersOk.push(await showOnlyLayers(page, ['catch-plateStack']))
        await waitForNextRenderFrame(page)
        const partTints = e.parts.filter((p) => p.visible && p.id === 'large').map((p) => p.tint)
        const accentPacked = (accentF1[0] << 16) | (accentF1[1] << 8) | accentF1[2]
        expect.soft(partTints[0], '盘上果实大层 tint 应等于物件色（hitLighting 钩子独立给出）').toBe(accentPacked)
        const samples = pickPlateauSamples({
          layers: blobLayersOf(e.parts, hyperPacked),
          centreX: x,
          centreY: y,
          pageScale: e.scale * e.scalerScale,
          scalerRotationRad: e.scalerRotation,
          containerAlpha: e.alpha,
          clip,
          dpr: DPR,
          excludeRadiusPx: 8,
          minDelta: 10,
          max: 60,
        })
        let used = 0
        let gbChecked = 0
        const worst = { err: 0, at: '' }
        for (const smp of samples) {
          const bgPx = [0, 1, 2].map((c) => bgShot.img.pixels[(smp.j * bgShot.img.width + smp.i) * bgShot.img.channels + c]!)
          const shotPx = [0, 1, 2].map((c) => shot.img.pixels[(smp.j * shot.img.width + smp.i) * shot.img.channels + c]!)
          for (const c of [0, 1, 2]) {
            if (bgPx[c]! + smp.delta[c]! > 245) continue // 饱和守卫
            const err = Math.abs(shotPx[c]! - bgPx[c]! - smp.delta[c]!)
            used++
            if (c > 0) gbChecked++
            if (err > worst.err) worst.err = err
            expect.soft(err, `盘上 #${n} blob 采样 (${smp.i},${smp.j}) 通道 ${c}：预测增量 ${smp.delta[c]!.toFixed(1)}（部件色 × 接盘色 ${JSON.stringify(cfg.hyper)}），实测 ${(shotPx[c]! - bgPx[c]!).toFixed(1)}`).toBeLessThanOrEqual(5)
          }
        }
        expect.soft(samples.length, `盘上 #${n}：应取到 blob 高原采样点`).toBeGreaterThanOrEqual(12)
        expect.soft(gbChecked, `盘上 #${n}：G / B 通道（接盘色把它们压到 0）应被校验到`).toBeGreaterThanOrEqual(12)
        plateMeasured.push({ n, blobSamples: samples.length, used, gbChecked, worstErr: worst.err, accent: rgb(accentPacked) })
      } else if (e.isHyperDashFruit && cfg.osk) {
        // .osk 路径里 hyper 果实带一层加法光晕 sprite（官方 `LegacyCatchHitObjectPiece` 的 hyperSprite：HyperDashFruit ?? HyperDash，α 0.7，1.2 倍），
        // 它同样是接盘的后代、同样被乘接盘色：总和 = 底色 + 0.7 × (光晕色 × 接盘色)。未染色时 G 会被加到饱和（255），染色后 ≈ 173。
        const glow = mul(cfg.hyper, cfg.hyper).map((v) => 0.7 * v)
        for (const c of [0, 1, 2]) {
          const exp = Math.min(255, plateExpected[c]! + glow[c]!)
          expect.soft(Math.abs(centre[c]! - exp), `盘上 #${n}(hyper 果实，含光晕) 通道 ${c}：应为 底色×接盘色 + 0.7·(光晕色×接盘色) = ${exp.toFixed(1)}，实测 ${centre[c]!.toFixed(1)}`).toBeLessThanOrEqual(12)
        }
      } else {
        for (const c of [0, 1, 2]) {
          expect.soft(Math.abs(centre[c]! - plateExpected[c]!), `盘上 #${n}(${e.kind}) 通道 ${c}：应为 物件色 ${JSON.stringify(accentF1)} × 接盘色 ${JSON.stringify(cfg.hyper)} = ${JSON.stringify(plateExpected)}，实测 ${JSON.stringify(centre.map(Math.round))}`).toBeLessThanOrEqual(8)
        }
      }
    }

    // ── 3. 打击爆炸：同刻含 / 不含爆炸层的差分 = 加法贡献 ──
    // 窗内同时有 X、F1 两条打击爆炸（各自的判定时刻、物件色、堆叠偏移、连击数），模型对它们求和。
    const s = catcherUnit(4) / 2
    const k = s * (2 * s) * pf.scale // 爆炸本地单位 → 页面 px
    const modelEntries = lights.map((l) => {
      const t = snap.trackTimeMs - l.startTimeMs
      const peak = 20 * Math.min(1.125, Math.max(0.35, l.comboAtJudgement / 200))
      const q = 1 - (1 - Math.min(1, t / 200)) ** 5 // OutQuint（t ≤ 200 时；之后 sy 另走 In 曲线，本采样点 t > 200 的条目见下）
      let sy: number
      if (t <= 200) sy = 1 + (peak - 1) * q
      else sy = peak + (1 - peak) * Math.min(1, (t - 200) / 600) ** 2 // Easing.In（二次），600 ms
      const sx = t <= 200 ? 1 + 0.1 * q : 1.1
      return { accent: colourOf(l), localOffsetX: l.localOffsetX, envelope: Math.max(0, 1 - t / 400), sx, sy, t }
    })
    const boxCentreY = line.y - 10 * s * (2 * s) * pf.scale
    const boxCentre = { x: line.x, y: boxCentreY }
    const envelope = modelEntries.find((m) => Math.abs(m.t - 150) < 1)?.envelope ?? 0
    const sx = 1
    const sy = 1
    layersOk.push(await showOnlyLayers(page, ['catch-catcher', 'catch-hitExplosion']))
    await waitForNextRenderFrame(page)
    const probesLocal: [number, number][] = [
      [25, -20],
      [-25, -20],
      [35, -25],
    ]
    const probes = probesLocal.map(([u, v]) => [boxCentre.x + u * k, boxCentre.y + v * k] as [number, number])
    const glowClip = clipAround(boxCentre.x, boxCentre.y - 20 * k, 60 * k, 45 * k, stage)
    const withGlow = await shoot(page, testInfo, `hyper-${cfg.name}-explosion`, glowClip, DPR, [...probes, [line.x, line.y]])
    layersOk.push(await showOnlyLayers(page, ['catch-catcher']))
    await waitForNextRenderFrame(page)
    const noGlow = await shoot(page, testInfo, `hyper-${cfg.name}-explosion-off`, glowClip, DPR, [...probes, [line.x, line.y]])
    expect.soft(withGlow.record.consistent && noGlow.record.consistent, `爆炸两张图应通过读回一致性（重拍 ${withGlow.record.retries}+${noGlow.record.retries} 次）`).toBe(true)
    const glowRows: unknown[] = []
    probesLocal.forEach(([u, v], n) => {
      const [x, y] = probes[n]!
      const a = patchMean(withGlow.img, glowClip, DPR, x, y, 0)
      const b = patchMean(noGlow.img, glowClip, DPR, x, y, 0)
      const diff = a.map((val, c) => Math.min(255, val) - b[c]!)
      const predicted = [0, 0, 0]
      const parts: unknown[] = []
      for (const m of modelEntries) {
        // 该条爆炸的盒心在 x = line.x + localOffsetX·2S·scale；探针的本地坐标相对它求。
        const cx = line.x + m.localOffsetX * 2 * s * pf.scale
        const uu = (x - cx) / k
        const fFaint = glowFactor(uu, v, 20, 20, 50, 0)
        const fTall = glowFactor(uu / m.sx, v / m.sy, 2, 20, 15, 15)
        const tallColour = mul(m.accent, cfg.hyper)
        const faintColour = mul(towardWhite(m.accent), cfg.hyper)
        for (const c of [0, 1, 2]) predicted[c]! += m.envelope * (tallColour[c]! * fTall + faintColour[c]! * fFaint)
        parts.push({ t: m.t, localOffsetX: m.localOffsetX, fFaint, fTall, envelope: m.envelope })
      }
      const clipped = predicted.map((val, c) => Math.min(255 - b[c]!, val))
      glowRows.push({ n, u, v, diff: diff.map(Math.round), predicted: clipped.map(Math.round), parts })
      expect.soft(Math.max(...clipped), `爆炸探针 ${n}：模型预测应有可见贡献（> 10）`).toBeGreaterThan(10)
      for (const c of [0, 1, 2]) {
        expect.soft(Math.abs(diff[c]! - clipped[c]!), `爆炸探针 ${n} 通道 ${c}：应为 模型 ${clipped[c]!.toFixed(1)}（两条爆炸求和，接盘色 ${JSON.stringify(cfg.hyper)}），实测 ${diff[c]!.toFixed(1)}；分项 ${JSON.stringify(parts)}`).toBeLessThanOrEqual(6)
      }
    })

    // ── 4. 掉落物件：不被染 ──
    const droppedRows = snap.dropped.filter((e) => e.visible && e.alpha > 0.4)
    expect.soft(droppedRows.length, `应恰有一个可见的掉落物件 X，实际 ${JSON.stringify(snap.dropped)}`).toBeGreaterThanOrEqual(1)
    const droppedMeasured: unknown[] = []
    for (const [n, e] of droppedRows.entries()) {
      const x = stage.left + e.canvasX
      const y = stage.top + e.canvasY
      const clip = clipAround(x, y, 45, 45, stage)
      layersOk.push(await showOnlyLayers(page, []))
      await waitForNextRenderFrame(page)
      const bgShot = await shoot(page, testInfo, `hyper-${cfg.name}-dropped-${n}-bg`, clip, DPR, [[x, y - 30]])
      layersOk.push(await showOnlyLayers(page, ['catch-dropped']))
      await waitForNextRenderFrame(page)
      const shot = await shoot(page, testInfo, `hyper-${cfg.name}-dropped-${n}`, clip, DPR, [[x, y]])
      expect.soft(shot.record.consistent && bgShot.record.consistent, `掉落 #${n} 截图应与读回一致`).toBe(true)
      if (!cfg.osk) {
        // 19f-b：Argon 路径——blob 高原采样点逐点对独立模型（掉落层不被接盘色染：部件色 = 物件色本身，G / B 非零）。
        const samples = pickPlateauSamples({
          layers: blobLayersOf(e.parts),
          centreX: x,
          centreY: y,
          pageScale: e.scale * e.scalerScale,
          scalerRotationRad: e.scalerRotation,
          containerAlpha: e.alpha,
          clip,
          dpr: DPR,
          excludeRadiusPx: 8,
          minDelta: 10,
          max: 60,
        })
        let used = 0
        let gbChecked = 0
        let worstErr = 0
        for (const smp of samples) {
          const bgPx = [0, 1, 2].map((c) => bgShot.img.pixels[(smp.j * bgShot.img.width + smp.i) * bgShot.img.channels + c]!)
          const shotPx = [0, 1, 2].map((c) => shot.img.pixels[(smp.j * shot.img.width + smp.i) * shot.img.channels + c]!)
          for (const c of [0, 1, 2]) {
            if (bgPx[c]! + smp.delta[c]! > 245) continue
            const err = Math.abs(shotPx[c]! - bgPx[c]! - smp.delta[c]!)
            used++
            if (c > 0) gbChecked++
            worstErr = Math.max(worstErr, err)
            expect.soft(err, `掉落 #${n} blob 采样 (${smp.i},${smp.j}) 通道 ${c}：预测增量 ${smp.delta[c]!.toFixed(1)}（部件色 = 物件色 ${JSON.stringify(accentX)}，未被接盘色 ${JSON.stringify(cfg.hyper)} 染），实测 ${(shotPx[c]! - bgPx[c]!).toFixed(1)}`).toBeLessThanOrEqual(5)
          }
        }
        expect.soft(samples.length, `掉落 #${n}：应取到 blob 高原采样点`).toBeGreaterThanOrEqual(12)
        expect.soft(gbChecked, `掉落 #${n}：G / B 通道应被校验到（被接盘色染了会被压成 0）`).toBeGreaterThanOrEqual(12)
        droppedMeasured.push({ n, hook: { alpha: e.alpha, scale: e.scale }, blobSamples: samples.length, used, gbChecked, worstErr })
        continue
      }
      const cen = centroid(shot.img, bgShot.img, clip, x, y, 40)
      expect.soft(cen, `掉落 #${n} 应在背景差分里可见`).not.toBeNull()
      if (!cen) continue
      const measured = patchMean(shot.img, clip, DPR, cen.x, cen.y, 1)
      const bgPixel = patchMean(bgShot.img, clip, DPR, cen.x, cen.y, 1)
      // 合成：measured = (1 − α)·bg + α·C ⇒ C = (measured − (1 − α)·bg) / α
      const colour = measured.map((val, c) => (val - (1 - e.alpha) * bgPixel[c]!) / e.alpha)
      droppedMeasured.push({ n, hook: e, centroid: cen, measured, bgPixel, colour })
      for (const c of [0, 1, 2]) {
        expect.soft(Math.abs(colour[c]! - accentX[c]!), `掉落 #${n} 通道 ${c}：圆盘色应为未染色的物件色 ${JSON.stringify(accentX)}（被接盘色 ${JSON.stringify(cfg.hyper)} 染了会变成 ${JSON.stringify(mul(accentX, cfg.hyper))}），实测 ${JSON.stringify(colour.map(Math.round))}`).toBeLessThanOrEqual(12)
      }
    }
    expect.soft(layersOk.every(Boolean), '钩子 __owCatchLayerVisible 应存在（缺失时各层未被隔离）').toBe(true)
    await saveJson(testInfo, `hyper-${cfg.name}-measurements.json`, { stage, S1, tints: snap.tints, pill, accentX, accentF1, plateExpected, plateMeasured, boxCentre, modelEntries, envelope, sx, sy, glowRows, droppedMeasured, layersOk })
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
