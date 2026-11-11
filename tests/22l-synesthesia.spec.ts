// 22l：Synesthesia（SY）的端到端——真实入口：首页 → 选歌页导入合成 .osz → Mods 浮层点 SY 芯片 → 开始 → 游玩。
//
// 契约（票面 `.scratch/rebuild/issues/22l-synesthesia.md`「验收条件」3）：开 SY 打一局 osu!，游玩中不同时值物件的实际填色不同；
//   官方 `OsuModSynesthesia.cs:41-53`：每个物件按自己开始时刻的节拍分数取色（滑条尾取结束时刻），覆盖组合色；色板与 mania 的时值染色是同一份（`BindableBeatDivisor.GetColourFor`）。
// 读数：钩子 `window.__owOsuFeedback()`（渲染器这一帧真正写进 Pixi 节点的值：圆的 `accentTint`、滑条的 `bodyTint`、折返箭头的 `iconTint`）。
// 期望值是 `helpers/synesthesia22l.ts` 里的字面量（1 白、2 红、3 紫、4 蓝），不 import 产品里的色板函数。
//
// 拔线（按代码推出；先红后绿由单测层承担：`OsuRuleset.synesthesia.test.mts`、`OsuPlayfieldRenderer.synesthesia.test.mts`；这条端到端未另起拔线的浏览器运行）：
//   · `OsuRuleset.loadBeatmap` 里 `accentAt` 恒返回 null（或 `closestBeatDivisor` 恒返回 1）⇒ 五个圆都不再是各自的时值色，E1 红；
//   · `OsuPlayfieldRenderer` 里圆的取色不读 `c.accent`（回到 `currentSkin.getComboColour`）⇒ 圆读到的是连击色，E1 红；
//   · `synesthesiaRgbAt` 的计时点换成 `TIMING_DEFAULT`：夹具拍长 1000 ms，与默认相同，**这条拔线本夹具抓不到**（单测里用 600 / 500 ms 拍长的夹具抓它）。

import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { seekPaused } from './helpers/catch19f-page'
import { gotoSongSelect } from './helpers/navigation'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { readFeedback, type OsuFeedbackSnapshot } from './helpers/osu17b-fixtures'
import { OSU_CIRCLES, OSU_SEE_ALL_MS, OSU_SLIDER_A, OSU_SLIDER_B, OSU_SLIDER_C, SY_TINT, catchSynesthesiaOsz, legacySkinOsk22l, osuSynesthesiaOsz, pauseAndClearCursor, startPlayWithChips } from './helpers/synesthesia22l'

/** 圆（含滑条头）按谱面里的开始时刻给出读数：钩子里的下标是 `OsuRuleset.circleStates` 的下标，时刻要问 ruleset。 */
async function readCirclesByTime(page: Page, snap: OsuFeedbackSnapshot): Promise<Map<number, number>> {
  const times = await page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { circleStates: readonly { time: number }[] } | null }).__owGameplayRuleset?.()
    if (!rs) throw new Error('没有 __owGameplayRuleset 钩子')
    return rs.circleStates.map((c) => c.time)
  })
  const out = new Map<number, number>()
  for (const c of snap.circles) if (!c.sliderHead) out.set(times[c.index]!, c.accentTint)
  return out
}

/** 滑条读数按头的开始时刻取：钩子里的 `index` 是 ruleset 里按时间排好的下标，不是谱面文件里的先后。 */
async function readSlidersByStart(page: Page, snap: OsuFeedbackSnapshot): Promise<Map<number, OsuFeedbackSnapshot['sliders'][number]>> {
  const starts = await page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { sliderStates: readonly { startTime: number }[] } | null }).__owGameplayRuleset?.()
    if (!rs) throw new Error('没有 __owGameplayRuleset 钩子')
    return rs.sliderStates.map((s) => s.startTime)
  })
  return new Map(snap.sliders.map((s) => [starts[s.index]!, s]))
}

/** `Darken(4)`：每个分量除以 5 取整（`ArgonReverseArrow.cs:77`）。 */
const darken4 = (tint: number): number => (Math.round(((tint >> 16) & 255) / 5) << 16) | (Math.round(((tint >> 8) & 255) / 5) << 8) | Math.round((tint & 255) / 5)

test.describe('22l Synesthesia', () => {
  test('E1 osu!：开 SY，一屏里五个圆按各自时值取色（白 / 蓝 / 红 / 紫 / 白），滑条身取头的色，折返箭头取折返自己的色', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startPlayWithChips(page, osuSynesthesiaOsz(), '22l-osu', ['sy'])
    await pauseAndClearCursor(page)
    await seekPaused(page, OSU_SEE_ALL_MS)
    const snap = await readFeedback(page)
    expect(Math.abs(snap.trackTimeMs - OSU_SEE_ALL_MS)).toBeLessThanOrEqual(2)

    const byTime = await readCirclesByTime(page, snap)
    for (const c of OSU_CIRCLES) expect(byTime.get(c.timeMs), `时刻 ${c.timeMs} 的圆`).toBe(c.tint)
    expect(new Set([...byTime.values()]).size, '一屏里至少四种不同的填色').toBe(4)

    // 滑条 A：头 4250 蓝；滑条 B：头 4000 白、折返 4500 红。滑条身取头的色，折返箭头图标取折返自己的色的 Darken(4)。
    const sliders = await readSlidersByStart(page, snap)
    const sliderA = sliders.get(OSU_SLIDER_A.headMs)!
    const sliderB = sliders.get(OSU_SLIDER_B.headMs)!
    expect(sliderA, '滑条 A 在场').toBeDefined()
    expect(sliderB, '滑条 B 在场').toBeDefined()
    expect(sliderA.bodyTint, '滑条 A 的身体').toBe(OSU_SLIDER_A.headTint)
    expect(sliderB.bodyTint, '滑条 B 的身体').toBe(OSU_SLIDER_B.headTint)
    expect(sliderB.arrows.map((a) => a.iconTint), '滑条 B 的折返箭头').toEqual([darken4(OSU_SLIDER_B.repeatTint)])
    expect(sliders.get(OSU_SLIDER_C.headMs)!.bodyTint, '滑条 C 的身体（头 1 / 8，黄）').toBe(OSU_SLIDER_C.headTint)
    expect(errors).toEqual([])
  })

  test('E4 osu! 导入旧版皮肤：开 SY，滑条尾的贴图取结束时刻的色（头黄、尾红），圆仍取各自的时值色', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startPlayWithChips(page, osuSynesthesiaOsz(), '22l-osu-legacy', ['sy'], legacySkinOsk22l())
    await pauseAndClearCursor(page)
    await seekPaused(page, OSU_SEE_ALL_MS)
    const snap = await readFeedback(page)
    const byTime = await readCirclesByTime(page, snap)
    for (const c of OSU_CIRCLES) expect(byTime.get(c.timeMs), `时刻 ${c.timeMs} 的圆`).toBe(c.tint)
    const sliderC = (await readSlidersByStart(page, snap)).get(OSU_SLIDER_C.headMs)!
    expect(sliderC, '滑条 C 在场').toBeDefined()
    expect(sliderC.bodyTint, '滑条 C 的身体取头的色').toBe(OSU_SLIDER_C.headTint)
    expect(sliderC.tailTint, '滑条 C 的尾贴图取结束时刻（4500，红）的色，不取头的黄').toBe(OSU_SLIDER_C.tailTint)
    expect(errors).toEqual([])
  })

  test('E2 osu!：不开 SY，同一连击里的五个圆是同一个连击色（对照 E1 的四种）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startPlayWithChips(page, osuSynesthesiaOsz(), '22l-osu-off', [])
    await pauseAndClearCursor(page)
    await seekPaused(page, OSU_SEE_ALL_MS)
    const byTime = await readCirclesByTime(page, await readFeedback(page))
    expect(byTime.size).toBe(5)
    expect(new Set([...byTime.values()]).size, '不开 SY：同一连击，同一个颜色').toBe(1)
    const allSy: number[] = Object.values(SY_TINT)
    expect(allSy.includes([...byTime.values()][0]!), '连击色不是时值色板里的任何一格，E1 的四种颜色不是巧合').toBe(false)
    expect(errors).toEqual([])
  })

  test('E3 catch：Mods 浮层里有 SY 芯片、能点亮，开着它能起局', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startPlayWithChips(page, catchSynesthesiaOsz(), '22l-catch', ['sy'])
    await expect(page.getByTestId('playfield-stage')).toBeVisible()
    expect(errors).toEqual([])
  })

  // 视觉取证（视觉循环；只在 OW_22L_SHOTS 设了时跑）：一屏里同时有 1/1 与 1/2 物件，开 SY 与不开 SY 各一张，catch 一张。截图写进 OW_SHOT_DIR（缺省 .tmp/22l-shots）。
  const shotDir = process.env.OW_SHOT_DIR ?? '.tmp/22l-shots'
  const shotTest = (name: string, body: (page: Page) => Promise<void>): void => {
    test(name, async ({ page }) => {
      test.skip(!process.env.OW_22L_SHOTS, '视觉取证只在 OW_22L_SHOTS 设了时跑')
      test.setTimeout(240_000)
      mkdirSync(shotDir, { recursive: true })
      await page.setViewportSize({ width: 1280, height: 720 })
      await body(page)
    })
  }
  const snapshotTo = async (page: Page, name: string): Promise<void> => {
    await page.waitForTimeout(600)
    await page.screenshot({ path: join(shotDir, `${name}.png`), animations: 'disabled' })
  }

  shotTest('V1 osu! 开 SY（一屏五个圆、两条滑条）', async (page) => {
    await startPlayWithChips(page, osuSynesthesiaOsz(), '22l-v1', ['sy'])
    await pauseAndClearCursor(page)
    await seekPaused(page, OSU_SEE_ALL_MS)
    await snapshotTo(page, 'v1-osu-sy-on')
  })

  shotTest('V2 osu! 不开 SY（对照）', async (page) => {
    await startPlayWithChips(page, osuSynesthesiaOsz(), '22l-v2', [])
    await pauseAndClearCursor(page)
    await seekPaused(page, OSU_SEE_ALL_MS)
    await snapshotTo(page, 'v2-osu-sy-off')
  })

  shotTest('V4 osu! 导入旧版皮肤 + 开 SY（圆、滑条身、球、尾贴图）', async (page) => {
    await startPlayWithChips(page, osuSynesthesiaOsz(), '22l-v4', ['sy'], legacySkinOsk22l())
    await pauseAndClearCursor(page)
    await seekPaused(page, OSU_SEE_ALL_MS)
    await snapshotTo(page, 'v4-osu-legacy-sy-on')
  })

  shotTest('V5 osu! 开 SY，过了 4500 ms（折返之后、圆 4500 / 4667 临近）', async (page) => {
    await startPlayWithChips(page, osuSynesthesiaOsz(), '22l-v5', ['sy'])
    await pauseAndClearCursor(page)
    await seekPaused(page, 4400)
    await snapshotTo(page, 'v5-osu-sy-on-4400')
  })

  shotTest('V6 osu! 导入旧版皮肤 + 开 SY，4400 ms', async (page) => {
    await startPlayWithChips(page, osuSynesthesiaOsz(), '22l-v6', ['sy'], legacySkinOsk22l())
    await pauseAndClearCursor(page)
    await seekPaused(page, 4400)
    await snapshotTo(page, 'v6-osu-legacy-sy-on-4400')
  })

  shotTest('V7 选歌页 Mods 浮层：SY 芯片点亮（osu! 与 catch 各一张）', async (page) => {
    await gotoSongSelect(page)
    for (const [mode, osz] of [['osu', osuSynesthesiaOsz()], ['catch', catchSynesthesiaOsz()]] as const) {
      await page.getByTestId('osz-file-input').setInputFiles({ name: `22l-v7-${mode}.osz`, mimeType: 'application/octet-stream', buffer: osz })
      await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
      await openSongSelectMods(page)
      const chip = page.getByTestId('mod-chip-sy')
      await chip.scrollIntoViewIfNeeded()
      await chip.click()
      await expect(chip).toHaveClass(/active/)
      await snapshotTo(page, `v7-mods-panel-${mode}`)
      await chip.click()
      await closeSongSelectMods(page)
    }
  })

  shotTest('V3 catch 开 SY（四个果实；果汁流的水滴）', async (page) => {
    await startPlayWithChips(page, catchSynesthesiaOsz(), '22l-v3', ['sy'])
    await pauseAndClearCursor(page)
    await seekPaused(page, 3750)
    await snapshotTo(page, 'v3-catch-sy-fruits')
    await writeFile(join(shotDir, 'v3-catch-fruits.json'), JSON.stringify(await page.evaluate(() => (window as unknown as { __owCatchObjects?: () => { falling: unknown[] } }).__owCatchObjects?.().falling ?? null), null, 1))
    await seekPaused(page, 5900)
    await snapshotTo(page, 'v3-catch-sy-stream')
    await writeFile(join(shotDir, 'v3-catch-stream.json'), JSON.stringify(await page.evaluate(() => (window as unknown as { __owCatchObjects?: () => { falling: unknown[] } }).__owCatchObjects?.().falling ?? null), null, 1))
  })
})
