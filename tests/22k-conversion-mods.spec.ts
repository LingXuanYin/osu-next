// 22k：taiko 与 mania 的专属 mod（SW / CS / HO / IN / NR）的端到端，从真实入口进：首页 → 选歌 → 面板点芯片 → 游玩。
//
// 契约（票面「验收条件」「裁定」；官方 `pinned-b11b274d`）：
//   - HO（`ManiaModHoldOff.cs:35-57`）：长条的头变成单点，对局里没有长条；单点在前、转出来的在后，按开始时刻稳定排序。
//   - IN（`ManiaModInvert.cs:35-76`）：只剩长条，每列最后一个落点被丢掉；时长 `max(间隔/2, 间隔 − 拍长/4)`；休息段清空。
//   - NR（`ManiaModNoRelease.cs:60-71`）：按住到尾的时刻，尾直接 Perfect，不需要松手。
//   - CS（`ManiaModConstantSpeed.cs:27-31`、`TaikoModConstantSpeed.cs`）：滚动速度恒定，绿线 SV 不参与。
//   - SW（`TaikoModSwap.cs:26-35`）：每个咚变咔、咔变咚，采样跟着改（`Hit.cs:36-47`）。
//   - 面板：NR / HO / IN 只在 mania 出现且两两互斥；SW 只在 taiko；CS 在 taiko 与 mania 各一个，osu! 没有。
//
// 读数全是真实状态：mania 渲染器的 `__owVisibility()`（Pixi 里真实的物件种类与画布 y）、`__owGameplayRuleset()`（物件表、判定结果）、
// `data-playing-state`；面板芯片的 `.active`。夹具与读数在 `tests/helpers/conversionMods22k.ts`，期望值全部照官方公式在用例里手算。
//
// 每条用例末尾的「拔线」注释写明去掉哪一处接线、哪条断言会红（按代码推出，没有另建变异副本；先红后绿由单测层承担）。

import { test, expect } from '@playwright/test'
import { HitResult } from '../src/scoring/hitResult.ts'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods } from './helpers/songSelect43d'
import { seekToTrackTime, waitForNextRenderFrame, waitUntilTrackTime } from './helpers/gameplayReady'
import { activeChips, beginPlay, clearAllChips, clickChip, findObject, importOnly, readAt } from './helpers/visibility22h4'
import { MANIA_KEY_CODES, pressKeyAt, readRuleset } from './helpers/failMods22e'
import {
  TAIKO_22K,
  keyDownAt,
  keyUp,
  maniaMap22k,
  playingState,
  readManiaMeta,
  readManiaObjects,
  readRenderedMania,
  readTaikoObjects,
  taikoMap22k,
} from './helpers/conversionMods22k'

const MANIA_KEYS = ['d', 'f', 'j', 'k'] as const
const maniaKey = (column: number) => ({ code: MANIA_KEY_CODES[column]!, key: MANIA_KEYS[column]! })

/** 落点偏差上限：mania PERFECT 窗 22.4 ms（OD 0），落点偏晚 10 ms，再留 12 ms 的派发误差。 */
const ON_TIME_MS = 12
const LATE_MS = 10

test.describe('22k taiko 与 mania 的专属 mod（端到端）', () => {
  test.setTimeout(120_000)

  test('M0 对照（无 mod）：夹具里有两条长条、一个休息段；SV × 2 区的单点滚得比 SV × 1 区远', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = maniaMap22k(-22701)
    await beginPlay(page, m.osz, m.name, [])

    const objects = await readManiaObjects(page)
    expect(objects.filter((o) => o.kind === 'hold')).toHaveLength(2)
    expect(objects.filter((o) => o.kind === 'tap')).toHaveLength(6)
    const meta = await readManiaMeta(page)
    expect(meta, '无 mod：休息段原样保留、CS 关').toEqual({ breakCount: 1, constantSpeed: false })

    // 渲染里真实的物件种类：3000 的头是长条，3500 是单点。
    const early = await readAt(page, 2900)
    expect(findObject(early, 'hold', 3000), '渲染里 3000 ms 的是长条').toBeDefined()
    expect(findObject(early, 'tap', 3500), '渲染里 3500 ms 的是单点').toBeDefined()
    // 同样离判定线 500 ms：SV × 1 区（T = 3000，物件 3500）与 SV × 2 区（T = 8500，物件 9000）。
    const yA = findObject(await readAt(page, 3000), 'tap', 3500)!.y
    const yB = findObject(await readAt(page, 8500), 'tap', 9000)!.y
    test.info().annotations.push({ type: '22k-m0-y', description: `SV×1 区 y=${yA}，SV×2 区 y=${yB}` })
    expect(yB, 'y 越小离判定线越远：SV × 2 区的物件应当滚得更远').toBeLessThan(yA - 10)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('M1 HO：对局里没有长条（渲染与物件表都是），原长条变成头部时刻的单点，逐个点按都判中（Perfect 或 Great）', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = maniaMap22k(-22702)
    await beginPlay(page, m.osz, m.name, ['ho'], false)

    const objects = await readManiaObjects(page)
    expect(objects.filter((o) => o.kind === 'hold'), '物件表里没有长条').toEqual([])
    // 官方 `ManiaModHoldOff.cs:35-57`：先是原有的单点，再是长条的头；按开始时刻排序。夹具里没有同时刻的物件，顺序就是时间序。
    expect(objects.map((o) => [o.kind, o.column, (o as { time: number }).time])).toEqual([
      ['tap', 0, 3000],
      ['tap', 1, 3500],
      ['tap', 0, 5000],
      ['tap', 1, 5500],
      ['tap', 1, 7500],
      ['tap', 2, 9000],
      ['tap', 3, 15000],
      ['tap', 3, 16000],
    ])
    // 渲染里也没有（先 seek 到第一个物件前 1000 ms：之后的真实播放不会越过第一个物件的判定窗）。
    await seekToTrackTime(page, 2000)
    await waitForNextRenderFrame(page)
    await waitForNextRenderFrame(page)
    const rendered = await readRenderedMania(page)
    expect(rendered.length, '渲染里读得到物件').toBeGreaterThan(0)
    expect(rendered.filter((o) => o.kind === 'hold'), '渲染里没有长条').toEqual([])
    expect(rendered.find((o) => o.time === 3000)?.kind, '原长条的头在渲染里是单点').toBe('tap')

    // 真的打一遍：前六个按头部时刻按一下并松开——有长条的话这样的「点按」会让长条中途松手，判定数与结果都对不上。后两个留着，局不结束。
    const played = objects.slice(0, 6) as { column: number; time: number }[]
    for (const o of played) await pressKeyAt(page, maniaKey(o.column), o.time + LATE_MS, ON_TIME_MS)
    const r = await readRuleset(page)
    expect(r.judgedCount, '六个单点各判一次').toBe(6)
    // 落点偏晚 10 ms 上下：Perfect 窗 22.4 ms，派发误差可能把个别一个推进 Great 窗，两档都算打中。
    for (const h of r.hits) expect([HitResult.Perfect, HitResult.Great], `判定 ${h.result}`).toContain(h.result)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`ManiaRuleset.loadBeatmap` 不调 `applyManiaConversionMods`（或 `applyHoldOff` 不把头转成单点）⇒ 物件表里有 2 条 `hold`，渲染里 3000 ms 的物件是 `hold`，这里红。
  })

  test('M2 IN：只剩长条、每列最后一个落点被丢掉、时长照官方公式、休息段被清空（Gameplay 的游玩状态也跟着）', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = maniaMap22k(-22703)
    await beginPlay(page, m.osz, m.name, ['in'], false)

    const objects = await readManiaObjects(page)
    expect(objects.filter((o) => o.kind === 'tap'), '没有单点').toEqual([])
    // 官方：0 列落点 [3000, 5000]（长条只取头）；1 列 [3500, 5500, 7500]；2 列只有一个（被丢掉）；3 列 [15000, 16000]。
    // 0、1 列的间隔 2000 ms，拍长 500：duration = max(2000 / 2, 2000 − 500 / 4) = 1875；3 列间隔 1000：max(500, 1000 − 125) = 875。
    const holds = (objects as { kind: 'hold'; column: number; headTime: number; tailTime: number }[]).map((o) => [o.column, o.headTime, o.tailTime]).sort((a, b) => a[1]! - b[1]!)
    expect(holds).toEqual([
      [0, 3000, 3000 + 1875],
      [1, 3500, 3500 + 1875],
      [1, 5500, 5500 + 1875],
      [3, 15000, 15000 + 875],
    ])
    expect((await readManiaMeta(page)).breakCount, 'ruleset 的谱面没有休息段').toBe(0)

    await seekToTrackTime(page, 2000)
    await waitForNextRenderFrame(page)
    await waitForNextRenderFrame(page)
    const rendered = await readRenderedMania(page)
    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered.every((o) => o.kind === 'hold'), `渲染里全是长条：${JSON.stringify(rendered)}`).toBe(true)

    // 夹具的休息段 [10000, 14000]：进去之后游玩状态应当仍是 playing（没有休息段）；不清空时是 break（`localPlayingState.ts`）。
    await seekToTrackTime(page, 11000)
    await waitForNextRenderFrame(page)
    await expect.poll(() => playingState(page), { timeout: 2000 }).toBe('playing')
    await waitForNextRenderFrame(page)
    expect(await playingState(page)).toBe('playing')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`applyManiaConversionMods` 不施加 IN ⇒ 物件表里有单点、没有 [0, 3000, 4875]，这里红；`applyModsToBeatmapForRuleset` 不清休息段 ⇒ `data-playing-state` 是 break，最后一组断言红。
  })

  test('M3 NR：按住到尾的时刻，尾直接 Perfect，不需要松手', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = maniaMap22k(-22704)
    await beginPlay(page, m.osz, m.name, ['nr'], false)

    const before = await readManiaObjects(page)
    expect(before.filter((o) => o.kind === 'hold'), 'NR 不改物件：两条长条都在').toHaveLength(2)
    // 在第一条长条（0 列，3000–4000）的头上按下，不松手，一直按到尾之后 100 ms。
    await keyDownAt(page, maniaKey(0), 3000 + LATE_MS, ON_TIME_MS)
    await waitUntilTrackTime(page, 4100)
    const hold = (await readManiaObjects(page)).find((o) => o.kind === 'hold' && o.headTime === 3000)
    await keyUp(page, maniaKey(0))
    test.info().annotations.push({ type: '22k-m3', description: JSON.stringify(hold) })
    expect(hold, '读得到第一条长条').toBeDefined()
    expect([HitResult.Perfect, HitResult.Great], '头按中了').toContain((hold as { headResult: number | null }).headResult)
    expect((hold as { tailResult: number | null }).tailResult, '没松手，尾到时就是 Perfect').toBe(HitResult.Perfect)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`ManiaRuleset.passivePass` 去掉 `noRelease` 分支 ⇒ 尾要等判定窗过去才判，4100 ms 时 `tailResult` 还是 null，这里红。
  })

  test('M4 CS（mania）：同样离判定线 500 ms 的物件，SV × 1 区与 SV × 2 区摆在同一个位置', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = maniaMap22k(-22705)
    await beginPlay(page, m.osz, m.name, ['cs'])

    expect((await readManiaMeta(page)).constantSpeed, 'ruleset 的 CS 开着').toBe(true)
    const yA = findObject(await readAt(page, 3000), 'tap', 3500)!.y
    const yB = findObject(await readAt(page, 8500), 'tap', 9000)!.y
    test.info().annotations.push({ type: '22k-m4-y', description: `SV×1 区 y=${yA}，SV×2 区 y=${yB}` })
    // 官方 `ConstantScrollAlgorithm`：(物件时刻 − 当前时刻) / timeRange，绿线不参与；M0 里同样的读法无 CS 时差出 10 px 以上。
    expect(Math.abs(yA - yB), `两处 y 应当相同（${yA} vs ${yB}）`).toBeLessThan(0.5)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`ManiaPlayfieldRenderer` 不把 `ruleset.constantSpeed` 传给 `createScrollPositioner`（或 `ManiaRuleset` 不置位）⇒ 与 M0 一样差出一倍的距离，这里红。
  })

  test('T1 SW（taiko）：咚咔互换（物件表、采样），按键也要换：原来的咚按咔键才是 Great', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = taikoMap22k(-22706)
    await beginPlay(page, m.osz, m.name, ['sw'], false)

    const objects = await readTaikoObjects(page)
    // 夹具：咚、咔、咚、咔、咚（hitSound 0 / 2）。SW 之后：咔、咚、咔、咚、咔。
    expect(objects.map((o) => o.hitType)).toEqual(['rim', 'centre', 'rim', 'centre', 'rim'])
    // 采样同步（`Hit.cs:36-47`）：咚→咔追加 hitclap；咔→咚去掉 hitwhistle 与 hitclap。
    expect(objects[0]!.sampleNames, '咚变咔：追加 hitclap').toContain('hitclap')
    expect(objects[1]!.sampleNames, '咔变咚：去掉 hitwhistle').not.toContain('hitwhistle')
    expect(objects[1]!.sampleNames).not.toContain('hitclap')
    // 对照：这一局没有 CS，绿线 SV × 2 之后的物件滚得是 SV × 1 的两倍（CS 用例用它做对照）。
    expect(objects[3]!.scrollPxPerMs / objects[0]!.scrollPxPerMs).toBeCloseTo(2, 9)

    // 真的按：第一个（原来的咚，现在是咔）按咔键 d，Great；第二个（原来的咔，现在是咚）按咚键 f，Great；第三个（现在是咔）按咚键 f，是错键，Miss。
    await pressKeyAt(page, { code: 'KeyD', key: 'd' }, TAIKO_22K.hits[0].timeMs + LATE_MS, ON_TIME_MS)
    await pressKeyAt(page, { code: 'KeyF', key: 'f' }, TAIKO_22K.hits[1].timeMs + LATE_MS, ON_TIME_MS)
    await pressKeyAt(page, { code: 'KeyF', key: 'f' }, TAIKO_22K.hits[2].timeMs + LATE_MS, ON_TIME_MS)
    const r = await readRuleset(page)
    expect(r.hits.map((h) => h.result)).toEqual([HitResult.Great, HitResult.Great, HitResult.Miss])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`TaikoRuleset.loadBeatmap` 不调 `applyTaikoSwap` ⇒ 物件表的 hitType 是 centre、rim、centre、rim、centre，这里红；按键那三条也全反。
  })

  test('T2 CS（taiko）：所有物件的滚动速度相同，绿线 SV × 2 不参与', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = taikoMap22k(-22707)
    await beginPlay(page, m.osz, m.name, ['cs'], false)

    const objects = await readTaikoObjects(page)
    const speeds = objects.map((o) => o.scrollPxPerMs)
    test.info().annotations.push({ type: '22k-t2-speeds', description: speeds.join(',') })
    // 官方 `TaikoModConstantSpeed`：统一滚速取全谱最常见拍长（500 ms）与 SliderMultiplier（1.4）：1.4 × 100 / 500 = 0.28 px/ms，也就是 T1 里 SV × 1 区的速度。
    for (const s of speeds) expect(s).toBeCloseTo(0.28, 9)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`convert.ts` 不走 `constantSpeed` 分支 ⇒ 9000 ms 的物件是 0.56（T1 的对照），这里红。
  })

  test('P1 面板（mania）：NR / HO / IN / CS 各一个芯片，没有 SW；HO / IN / NR 两两互斥，CS 与它们都不互斥', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = maniaMap22k(-22708)
    await gotoSongSelect(page)
    await importOnly(page, m.osz, m.name)
    await openSongSelectMods(page)
    for (const a of ['nr', 'ho', 'in', 'cs']) expect(await page.getByTestId(`mod-chip-${a}`).count(), `mania 面板里的 ${a}`).toBe(1)
    expect(await page.getByTestId('mod-chip-sw').count(), 'mania 面板里没有 SW').toBe(0)

    await clearAllChips(page)
    await clickChip(page, 'ho')
    expect(await activeChips(page)).toEqual(['HO'])
    await clickChip(page, 'in')
    expect(await activeChips(page), 'IN 顶掉 HO').toEqual(['IN'])
    await clickChip(page, 'nr')
    expect(await activeChips(page), 'NR 顶掉 IN').toEqual(['NR'])
    await clickChip(page, 'ho')
    expect(await activeChips(page), 'HO 顶掉 NR').toEqual(['HO'])
    await clickChip(page, 'cs')
    expect(await activeChips(page), 'CS 不与 HO 互斥').toEqual(['CS', 'HO'])
    await clickChip(page, 'nr')
    expect(await activeChips(page), 'NR 只顶掉 HO，CS 留着').toEqual(['CS', 'NR'])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('P2 面板（taiko）：SW 与 CS 各一个芯片，没有 NR / HO / IN；两个 CS 不串', async ({ page }) => {
    const errors = collectPageErrors(page)
    const m = taikoMap22k(-22709)
    await gotoSongSelect(page)
    await importOnly(page, m.osz, m.name)
    await openSongSelectMods(page)
    for (const a of ['sw', 'cs']) expect(await page.getByTestId(`mod-chip-${a}`).count(), `taiko 面板里的 ${a}`).toBe(1)
    for (const a of ['nr', 'ho', 'in']) expect(await page.getByTestId(`mod-chip-${a}`).count(), `taiko 面板里没有 ${a}`).toBe(0)

    await clearAllChips(page)
    await clickChip(page, 'cs')
    expect(await activeChips(page)).toEqual(['CS'])
    await clickChip(page, 'sw')
    expect(await activeChips(page), 'SW 与 CS 不互斥').toEqual(['CS', 'SW'])
    await clickChip(page, 'cs')
    expect(await activeChips(page), '再点一次 CS 取消，SW 留着').toEqual(['SW'])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
