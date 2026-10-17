// 19f-b（裁定 7）：按混合模式分层——每个物件容器里普通混合部件先画、加法部件后画；draw call 数与物件数无关。
//
// 两层证据：
//   1. 结构（钩子 `__owCatchObjects` 的部件快照 `sublayer` / `sublayerOrder`）：普通部件在 `catch-objects/normal`、
//      加法部件在 `catch-objects/add`，两者在父容器里的次序分别是 0 / 1；盘上、掉落两层同构；香蕉光晕组在加法层最后。
//   2. 实测（`drawElements` / `drawArrays` 调用次数）：同一段墙钟时间里，物件层只有 3 个物件的稀疏局与十来根香蕉同时在画的
//      转盘局，物件层的 draw call / 帧不随物件数增长（预登记：两者之差 ≤ 2、且稀疏局 ≤ 40 次/帧）。计数由**注入到页面里的
//      init script** 包住 WebGL 的两个绘制入口完成，与运行时钩子无关，基线（回落 Graphics，每个物件各自一份几何）同样能量。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { DRAWCALLS, buildFixtureCatch19fAllKindsOsz, buildFixtureCatch19fDrawCallsOsz } from './helpers/catch19f-fixtures'
import { importOszAndStart, pauseOnce, readObjects, saveJson, seekPaused, showOnlyLayers } from './helpers/catch19f-page'

test.use({ deviceScaleFactor: 1 })

/** 预登记阈值：物件层两个场景的 draw call / 帧之差上限，与稀疏局的上限。 */
const TOL = { deltaPerFrame: 2, maxPerFrame: 40, frames: 12, rainRatio: 3 } as const

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __owDrawCalls?: () => number; __owDrawCallsReset?: () => void }
    let count = 0
    let installed = false
    const install = (): void => {
      if (installed) return
      const proto = (window as unknown as { WebGL2RenderingContext?: { prototype: object }; WebGLRenderingContext?: { prototype: object } }).WebGL2RenderingContext?.prototype ?? (window as unknown as { WebGLRenderingContext?: { prototype: object } }).WebGLRenderingContext?.prototype
      if (!proto) return
      installed = true
      for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
        const orig = (proto as Record<string, unknown>)[name]
        if (typeof orig !== 'function') continue
        ;(proto as Record<string, unknown>)[name] = function (...args: unknown[]) {
          count++
          return (orig as (...a: unknown[]) => unknown).apply(this, args)
        }
      }
    }
    install()
    w.__owDrawCalls = () => count
    w.__owDrawCallsReset = () => {
      count = 0
    }
  })
})

async function drawCallsPerFrame(page: Parameters<typeof readObjects>[0]): Promise<{ perFrame: number; frames: number }> {
  return page.evaluate(
    (frames) =>
      new Promise<{ perFrame: number; frames: number }>((resolve) => {
        const w = window as unknown as { __owDrawCalls?: () => number; __owDrawCallsReset?: () => void }
        if (!w.__owDrawCalls || !w.__owDrawCallsReset) return resolve({ perFrame: Number.NaN, frames: 0 })
        let seen = 0
        const marks: number[] = []
        w.__owDrawCallsReset()
        const tick = (): void => {
          marks.push(w.__owDrawCalls!())
          seen++
          if (seen <= frames) requestAnimationFrame(tick)
          else {
            // 每帧的 draw call = 相邻两次 rAF 之间新增的计数（第一次 rAF 前的那一段丢弃）
            const per = marks.slice(1).map((v, i) => v - marks[i]!)
            const sorted = [...per].sort((a, b) => a - b)
            resolve({ perFrame: sorted[Math.floor(sorted.length / 2)] ?? Number.NaN, frames: per.length })
          }
        }
        requestAnimationFrame(tick)
      }),
    TOL.frames,
  )
}

async function objectsOnly(page: Parameters<typeof readObjects>[0]): Promise<number> {
  expect(await showOnlyLayers(page, ['catch-objects']), '钩子 __owCatchLayerVisible 应存在').toBe(true)
  await waitForNextRenderFrame(page)
  const snap = await readObjects(page)
  return snap?.falling.filter((f) => f.visible).length ?? -1
}

test('分层结构：普通混合部件在 */normal、加法部件在 */add，子层次序 0 / 1；盘上、掉落同构；香蕉光晕组在加法层最后', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureCatch19fAllKindsOsz(-19750), 'fixture-catch19f-allkinds')
  await pauseOnce(page)
  const bad: string[] = []
  const layersOf = async (t: number): Promise<string[][]> => {
    await seekPaused(page, t)
    const snap = (await readObjects(page))!
    const groups: { tag: string; layerPrefix: string; parts: { id: string; visible: boolean; blend: string; sublayer: string; sublayerOrder: number; stabilised: boolean }[] }[] = [
      ...snap.falling.map((f) => ({ tag: `${f.kind}@${f.timeMs}`, layerPrefix: 'catch-objects', parts: f.parts })),
      ...snap.plate.map((e) => ({ tag: `plate:${e.kind}@${e.timeMs}`, layerPrefix: 'catch-plateStack', parts: e.parts })),
      ...snap.dropped.map((e) => ({ tag: `dropped:${e.kind}@${e.timeMs}`, layerPrefix: 'catch-dropped', parts: e.parts })),
    ]
    const out: string[][] = []
    for (const g of groups) {
      const names: string[] = []
      for (const p of g.parts) {
        if (!p.visible) continue
        const wantSub = `${g.layerPrefix}/${p.blend}`
        const wantOrder = p.blend === 'normal' ? 0 : 1
        names.push(`${p.id}->${p.sublayer}`)
        if (p.sublayer !== wantSub) bad.push(`${g.tag}.${p.id}：应在 ${wantSub}，实际 ${p.sublayer}`)
        if (p.sublayerOrder !== wantOrder) bad.push(`${g.tag}.${p.id}：子层次序应为 ${wantOrder}，实际 ${p.sublayerOrder}`)
      }
      out.push(names)
    }
    return out
  }
  await layersOf(3000) // 水滴 + 果实
  await layersOf(6000) // 香蕉（光晕组）
  await layersOf(6700) // 盘上有香蕉
  await layersOf(6900) // 掉落层有香蕉
  // 光晕组的三件（椭圆、两条线）标记 stabilised；描边环与光晕不在组里
  {
    await seekPaused(page, 6000)
    const snap = (await readObjects(page))!
    const b = snap.falling.find((f) => f.kind === 'banana' && f.stabiliser)
    expect(b, '前提：t=6000 有带光晕的下落香蕉').toBeTruthy()
    for (const id of ['flare-ellipse', 'flare-line-left', 'flare-line-right']) {
      const p = b!.parts.find((q) => q.id === id)!
      if (!p.stabilised) bad.push(`香蕉光晕 ${id} 应标记为 stabilised（在光晕组里）`)
    }
    for (const id of ['halo-glow', 'halo-ring', 'large', 'centre']) {
      const p = b!.parts.find((q) => q.id === id)!
      if (p.stabilised) bad.push(`香蕉 ${id} 不应标记为 stabilised`)
    }
    const normal = b!.parts.filter((p) => p.visible && p.blend === 'normal').map((p) => p.id)
    const add = b!.parts.filter((p) => p.visible && p.blend === 'add').map((p) => p.id)
    expect.soft(normal, '香蕉的普通层应只有白点与描边环').toEqual(['centre', 'halo-ring'])
    expect.soft(add, '香蕉的加法层应是三层 blob + 光晕组三件（椭圆、左右渐变线）+ 光晕').toEqual(['large', 'mid', 'small', 'flare-ellipse', 'flare-line-left', 'flare-line-right', 'halo-glow'])
  }
  await saveJson(testInfo, 'layering-structure.json', { bad })
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join(' | ')}`).toEqual([])
})

test('draw call 数与物件数无关：稀疏局（3 个物件）与香蕉雨（十来根）的对象层 draw call / 帧之差 ≤ 2，且都不超过 40', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 同一局里先后测两个场景（两次导入会让 `.first()` 命中先导入的那一份，见 39c 的 clearLibrary 注释）：
  // 稀疏段（t=3800：三个果实都在下落、都未判定）与香蕉雨段（t=13250：转盘 10000–16500 的中段，香蕉最多）。
  await importOszAndStart(page, buildFixtureCatch19fDrawCallsOsz(-19751), 'fixture-catch19f-drawcalls')
  await pauseOnce(page)
  await seekPaused(page, DRAWCALLS.sparseMs)
  const sparseObjects = await objectsOnly(page)
  const sparse = await drawCallsPerFrame(page)
  await seekPaused(page, DRAWCALLS.rainMs)
  const rainObjects = await objectsOnly(page)
  const rain = await drawCallsPerFrame(page)

  await saveJson(testInfo, 'draw-calls.json', { tol: TOL, sparseObjects, sparse, rainObjects, rain })
  expect(sparseObjects, '稀疏局应有 3 个在下落').toBeGreaterThanOrEqual(3)
  expect(rainObjects, `香蕉雨应明显更多物件（稀疏 ${sparseObjects}，雨 ${rainObjects}）`).toBeGreaterThanOrEqual(sparseObjects * TOL.rainRatio)
  expect(sparse.frames, '稀疏局应采到足够多帧').toBeGreaterThanOrEqual(TOL.frames - 2)
  expect(rain.frames, '香蕉雨应采到足够多帧').toBeGreaterThanOrEqual(TOL.frames - 2)
  expect(sparse.perFrame, '稀疏局：物件层 draw call / 帧').toBeLessThanOrEqual(TOL.maxPerFrame)
  expect(rain.perFrame - sparse.perFrame, `物件数从 ${sparseObjects} 增到 ${rainObjects} 时，对象层 draw call / 帧（稀疏 ${sparse.perFrame}，雨 ${rain.perFrame}）不应增长`).toBeLessThanOrEqual(TOL.deltaPerFrame)
  expect(errors, `页面错误:\n${errors.join(' | ')}`).toEqual([])
})

