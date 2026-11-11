// 18h（D258）：taiko 屏上滚速照官方 `Multiplier / timeRange`（绝对标度）——端到端。
//
// 票面第 1 条（先复现）与第 4 条（端到端）：
//   (a) 两张只差 BPM 的谱（120 与 240）：同一时刻屏上速度之比 = 2；
//   (b) 同一张谱，开 HR 与不开：屏上速度之比 = 1.4 × 4/3；
//   (c) 1280×720 下首物件的屏上速度 = Multiplier × 1040 / 4952（绝对值，拔线必须红）。
//
// 读数：`window.__owVisibility()` 里物件的屏上 x（`snap.objects[].x`，真实 Pixi 容器位置）。读数时刻与 x 在同一个钩子回调里取，
// 同一次 `seekPaused` 之后的一帧——两个物件（或同一物件两次）的 x 来自同一帧，不是两次独立 seek 的拼接。
//
// 容差（第二阶段校准，2026-10-27，第一阶段审查裁定 3）：
//   1. 仪器基线（修复前副本）：`18h-m0` 把 `TaikoPlayfieldRenderer.ts`、`convert.ts`、`taikoPreempt.ts`、`visibility.ts` 换回 `bbc7e0b`（18h 之前）。
//      旧式下首物件的屏上速度在解析上就是 1040 / 4952.38 = 0.21 px/ms，与 Multiplier 无关；(c) 读到 0.2099999964，残差 3.6e-9；
//      (a) 比值 1，(b) 比值 1，三条都红。证据 `.tmp/18h/evidence/seg2/m0-baseline-v2.json`。
//   2. 重复测量（修复后，工作树 `--repeat-each 3`，共 9 次全绿，逐次读 annotations）：(c) 两个 Δt 的残差 ≤ 4.4e-16 px/ms；
//      (a) 比值 2.0000，残差 0；(b) 比值 1.8666666666666656，残差 ≤ 8.9e-16。证据 `.tmp/18h/evidence/seg2/work-repeat3-v2.json`。
//   3. 取值：`SPEED_TOL_PX_PER_MS` = 1e-6 px/ms，比值相对容差 1e-6。它盖住两处实测残差（最大 3.6e-9，约为 1e-6 的 1/280），
//      且远小于新旧两式之差的一半：(c) 为 0.189 px/ms；(a) 为相对 25%；(b) 为相对 23%。
//   4. Δt 取的是两帧钩子回报的 `trackTimeMs` 之差，seek 落点已经在它里面，所以不另加 seek 项（早先的公式里 seek 项是重复计入，已去掉）。
//   5. 选歌（修复）：导入不切换选中。修复前 (a) 的第二局实测开的是 BPM 120 那张（`.tmp/18h/evidence/seg2/diag-a-import.json`），
//      (b) 的 HR 局同一机制下也开的是第一张（未单独测）。现在每张谱按标题选中（`selectSetByTitle`），并断言详情面板的标题对得上。
//
// 拔线（端到端）：在 `18h-m0` 的副本里把 `TaikoPlayfieldRenderer.ts` 与 `taikoPreempt.ts` 换回 `git show HEAD:<path>`，
// 本 spec 的 (a)(b)(c) 必须全红——票面要求「修复前的副本上两个比值都是 1」。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { disableBreakLighten, importOszAndStart, pauseOnce, saveJson, seekPaused } from './helpers/catch19f-page'
import { buildOsz, readVisibility, SEEK_TOL_MS, type TaikoVisibilitySnapshot } from './helpers/visibility22h'
import { activeChips } from './helpers/visibility22h4'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

/** 官方 `Multiplier = SM × SV × 1000 / 拍长`（`MultiplierControlPoint.cs:24`，BaseBeatLength = 1000）。 */
const officialMultiplier = (sliderMultiplier: number, sv: number, beatLength: number): number => (sliderMultiplier * sv * 1000) / beatLength

/**
 * 官方 HR 对 taiko 的屏上速度之比：`TaikoModHardRock` 把 `SliderMultiplier` 乘 `slider_multiplier = 1.4 * 4 / 3`
 * （`TaikoModHardRock.cs:20`，声明在 `:27`）。屏上速度正比于 Multiplier，所以开 HR 后的比值就是这个乘数（`Multiplier` 与 `SM` 成正比）。
 */
const officialHrRatio = (): number => (1.4 * 4) / 3

/** 1280×720 下官方 timeRange（`TaikoPlayfieldAdjustmentContainer.cs:62-90`，手写）与轨道宽（判定线 256 单位，`TaikoPlayfield.cs:32,95,57-58,138`）。 */
const W = 1280
const H = 720
const OFFICIAL_TIME_RANGE_MS = ((((Math.min(16 / 9, Math.max(5 / 4, W / H))) * 480 - 160) / 100) * 1000) / Math.fround(1.4)
const OFFICIAL_HIT_TARGET_X = ((H * (200 / 768)) * 256) / 200 // barHeight × 256/200（barHeight = H × 200/768，= 240 @ 720）
const OFFICIAL_TRACK_WIDTH = W - OFFICIAL_HIT_TARGET_X

/**
 * 自造谱面（纯 ASCII）：一张谱一个物件，`beatLength` 与 `sliderMultiplier` 决定官方 Multiplier，读数时刻 `t*` 之前的一段由同一个物件承载。
 * 三个谱面共用这一套：只差 BPM（a）、只差 HR（b，未完成，见下）、以及绝对值（c）。
 */
function buildSpeedFixture(beatmapSetId: number, options: { beatLength: number; sliderMultiplier: number; title?: string }): Buffer {
  const hit = (t: number): string => `256,192,${t},1,0,0:0:0:0:`
  // 标题各不相同：选歌页按标题点名选中（见 `selectSetByTitle`），两张谱不能靠同一个标题混在一起。
  const title = options.title ?? '18h Speed'
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 1

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:18h
ArtistUnicode:18h
Creator:18h
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:${options.sliderMultiplier}
SliderTickRate:1

[TimingPoints]
0,${options.beatLength},4,1,0,100,1,0

[HitObjects]
${[hit(9000), hit(9100), hit(9200), hit(16000)].join('\n')}
`
  return buildOsz(`fixture-18h-${beatmapSetId}`, text, 17000)
}

/**
 * 导入谱面并在选歌页选中 mod 芯片，**读出选中集合后**关面板，但不开局——好让调用方在开局前断言它。
 * 读的时机必须在面板打开时：`SongSelect.svelte` 里 `{#if footerPanel === 'mods'}` 挂载面板，关上之后芯片不在 DOM 里，`activeChips` 读到的是空。
 * 与 `tests/helpers/visibility22h4.ts` 的 `startWithMods` 同一手法（导入 → 开面板点芯片 → 关面板），只把「读选中」和「开局」拆开。
 * 面板选择走真实 testid：`mod-chip-<acronym>`（`SongSelect.svelte:3314`），`.active` 表示选中。
 */
async function importAndSelectChips(page: Page, osz: Buffer, fixtureName: string, chips: readonly string[], title: string): Promise<string[]> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await disableBreakLighten(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fixtureName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await selectSetByTitle(page, title)
  for (const chip of chips) {
    await openSongSelectMods(page)
    const el = page.getByTestId(`mod-chip-${chip}`)
    await el.click()
    await expect(el).toHaveClass(/active/)
  }
  // 面板此刻是打开的：在它关上之前读选中集合（`openSongSelectMods` 对已打开的面板是空操作，可以安全地再调一次）。
  await openSongSelectMods(page)
  const selected = await activeChips(page)
  await closeSongSelectMods(page)
  return selected
}

/**
 * 选中标题为 `title` 的集合（导入之后、开局之前）。导入不切换选中：选歌页上第二次导入的谱，`start-difficulty` 仍属于先前选中的集合。
 * 诊断（`.tmp/18h/evidence/seg2/diag-a-import.json`）：导入 BPM 240 之后详情面板仍是 BPM 120，`start-difficulty.first()` 开的是 BPM 120。
 * 所以每张谱都按标题点名选中，再断言详情面板的标题对得上，不然开局开的是别的谱。
 */
async function selectSetByTitle(page: Page, title: string): Promise<void> {
  const current = await page.getByTestId('selected-title').textContent({ timeout: 5000 }).catch(() => null)
  if (current?.trim() !== title) {
    await page.getByTestId('beatmap-set').filter({ hasText: title }).first().click()
  }
  await expect(page.getByTestId('selected-title')).toHaveText(title)
}

/** 开局（选中的芯片已在 `importAndSelectChips` 里确认）。与 `importOszAndStart` 的末段相同。 */
async function startSelected(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await waitForGameplayPlaying(page)
}

/**
 * 同一时刻读屏上 x：一次 `seekPaused`（落点在 ±SEEK_TOL_MS 内才算数），钩子读数与 x 在同一个回调里取——两个物件的 x 来自同一帧。
 * 返回 `{ trackTimeMs, hitTargetX, x: Map<time, x> }`。
 */
async function readXsAt(page: Page, tMs: number, times: readonly number[]): Promise<{ trackTimeMs: number; hitTargetX: number; xs: Map<number, number> }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await seekPaused(page, tMs)
    const snap = await readVisibility<TaikoVisibilitySnapshot>(page)
    expect(snap, '钩子 __owVisibility 应存在').not.toBeNull()
    if (Math.abs(snap!.trackTimeMs - tMs) > SEEK_TOL_MS) continue
    const xs = new Map<number, number>()
    for (const t of times) {
      const o = snap!.objects.find((e) => e.time === t)
      if (o) xs.set(t, o.x)
    }
    return { trackTimeMs: snap!.trackTimeMs, hitTargetX: snap!.hitTargetX, xs }
  }
  throw new Error(`seek 到 ${tMs} ms 三次都没有落到渲染里（钩子回报的 trackTimeMs 一直不在 ±${SEEK_TOL_MS} ms 内）`)
}

/**
 * 屏上速度（px/ms）：同一物件在 `t1` 与 `t2` 两帧的 x 之差 / Δt。两帧各自是一次 seek + 一次钩子读数。
 */
async function measuredSpeed(page: Page, objectTimeMs: number, t1: number, t2: number): Promise<{ speed: number; dx: number; dt: number }> {
  const a = await readXsAt(page, t1, [objectTimeMs])
  const b = await readXsAt(page, t2, [objectTimeMs])
  const xa = a.xs.get(objectTimeMs)
  const xb = b.xs.get(objectTimeMs)
  expect(xa, `t=${t1} 时物件 ${objectTimeMs} 应在场`).toBeDefined()
  expect(xb, `t=${t2} 时物件 ${objectTimeMs} 应在场`).toBeDefined()
  const dt = b.trackTimeMs - a.trackTimeMs
  const dx = xa! - xb!
  return { speed: dx / dt, dx, dt }
}

/** 速度容差（px/ms）与比值的相对容差：取值与依据见文件头「容差」第 3 点。 */
const SPEED_TOL_PX_PER_MS = 1e-6
const RATIO_REL_TOL = 1e-6

test('18h 端到端 (c)：1280×720 下 SM 1.4、拍长 500、SV 1 的首物件屏上速度 = 官方 Multiplier × 1040 / timeRange（绝对值，不是 0.21 px/ms）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildSpeedFixture(-18810, { beatLength: 500, sliderMultiplier: 1.4 }), 'fixture-18h-c')
  await pauseOnce(page)

  const multiplier = officialMultiplier(1.4, 1, 500) // = 2.8
  const officialSpeed = (multiplier * OFFICIAL_TRACK_WIDTH) / OFFICIAL_TIME_RANGE_MS
  // 首物件的读数在出现窗口内：物件时刻 9000，测量 t1 = 8100、t2 = 8300 / 8500（都在它滚进来之后，见 `measuredSpeed` 的调用处）。
  const s200 = await measuredSpeed(page, 9000, 8100, 8300)
  const s400 = await measuredSpeed(page, 9000, 8100, 8500)
  await saveJson(testInfo, '18h-c-speed.json', { officialSpeed, s200, s400, tol: SPEED_TOL_PX_PER_MS })
  // 读数进 JSON reporter 的 annotations（`--repeat-each` 每次一条，不依赖输出目录名）。
  testInfo.annotations.push({ type: 'reading', description: JSON.stringify({ officialSpeed, s200: s200.speed, s400: s400.speed, dt200: s200.dt, dt400: s400.dt, tol: SPEED_TOL_PX_PER_MS }) })
  expect(Math.abs(s200.speed - officialSpeed), `Δt=200 的屏上速度 ${s200.speed} 应等于官方 ${officialSpeed}（容差 ${SPEED_TOL_PX_PER_MS}）`).toBeLessThanOrEqual(SPEED_TOL_PX_PER_MS)
  expect(Math.abs(s400.speed - officialSpeed), `Δt=400 的屏上速度 ${s400.speed} 应等于官方 ${officialSpeed}（容差 ${SPEED_TOL_PX_PER_MS}）`).toBeLessThanOrEqual(SPEED_TOL_PX_PER_MS)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('18h 端到端 (a)：两张只差 BPM 的谱（120 与 240），同一时刻屏上速度之比 = 2', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 两张谱各自导入、按标题选中、开局（`importAndSelectChips` 在开局前选中刚导入的那一张）。
  const sel120 = await importAndSelectChips(page, buildSpeedFixture(-18811, { beatLength: 500, sliderMultiplier: 1.4, title: '18h Speed BPM120' }), 'fixture-18h-a120', [], '18h Speed BPM120')
  expect(sel120, '(a) BPM 120 的一局：开局前选中的芯片应为空').toEqual([])
  await startSelected(page)
  await pauseOnce(page)
  const v120 = await measuredSpeed(page, 9000, 8100, 8500)

  // 第一局是暂停态（`pauseOnce` 把 pause-menu 藏了），不能用 Escape 退回选歌页；用 `gotoSongSelect` 重新进入选歌页（同一条入口，每个用例都用它）。
  await gotoSongSelect(page)
  const sel240 = await importAndSelectChips(page, buildSpeedFixture(-18812, { beatLength: 250, sliderMultiplier: 1.4, title: '18h Speed BPM240' }), 'fixture-18h-a240', [], '18h Speed BPM240')
  expect(sel240, '(a) BPM 240 的一局：开局前选中的芯片应为空').toEqual([])
  await startSelected(page)
  await pauseOnce(page)
  const v240 = await measuredSpeed(page, 9000, 8100, 8500)

  const ratio = v240.speed / v120.speed
  // 比值的相对容差（取值见文件头「容差」第 3 点）。
  const relTol = RATIO_REL_TOL
  await saveJson(testInfo, '18h-a-ratio.json', { v120, v240, ratio })
  testInfo.annotations.push({ type: 'reading', description: JSON.stringify({ v120: v120.speed, v240: v240.speed, ratio, want: 2 }) })
  expect(Math.abs(ratio - 2) / 2, `屏上速度之比 ${ratio}，官方应为 2（相对容差 ${relTol}）；旧式（按第一个物件归一化）恒为 1`).toBeLessThanOrEqual(relTol)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('18h 端到端 (b)：同一张谱，开 HR 与不开，屏上速度之比 = 1.4 × 4/3（官方 TaikoModHardRock，TaikoModHardRock.cs:20,27）', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)

  // 不开 mod 的一局：开局前断言选中集合为空。22m 并入后选中的 mod 会跨局保留，所以这里不假定初始为空，而是读出来断言。
  const selectedNoHr = await importAndSelectChips(page, buildSpeedFixture(-18813, { beatLength: 500, sliderMultiplier: 1.4, title: '18h Speed nomod' }), 'fixture-18h-b-nomod', [], '18h Speed nomod')
  expect(selectedNoHr, '不开 mod 的一局：开局前选中的芯片应为空').toEqual([])
  await startSelected(page)
  await pauseOnce(page)
  const vNoHr = await measuredSpeed(page, 9000, 8100, 8500)

  // 第一局是暂停态，不能用 Escape 退回（见 (a)）；用 `gotoSongSelect` 重新进入选歌页，mod 选中集合由下面的 `importAndSelectChips` 从这一刻起读。
  await gotoSongSelect(page)

  // 开 HR 的一局：内容与上一张相同、BeatmapSetID 与标题不同，按标题选中它自己（不是上一张）。开局前断言选中集合恰为 ['HR']。
  const selectedHr = await importAndSelectChips(page, buildSpeedFixture(-18814, { beatLength: 500, sliderMultiplier: 1.4, title: '18h Speed HR' }), 'fixture-18h-b-hr', ['hr'], '18h Speed HR')
  expect(selectedHr, '开 HR 的一局：开局前选中的芯片应恰为 HR').toEqual(['HR'])
  await startSelected(page)
  await pauseOnce(page)
  const vHr = await measuredSpeed(page, 9000, 8100, 8500)

  const ratio = vHr.speed / vNoHr.speed
  const want = officialHrRatio()
  const relTol = RATIO_REL_TOL
  await saveJson(testInfo, '18h-b-ratio.json', { vNoHr, vHr, ratio, want })
  testInfo.annotations.push({ type: 'reading', description: JSON.stringify({ vNoHr: vNoHr.speed, vHr: vHr.speed, ratio, want }) })
  expect(Math.abs(ratio - want) / want, `HR 屏上速度之比 ${ratio}，官方应为 ${want}（相对容差 ${relTol}）`).toBeLessThanOrEqual(relTol)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
