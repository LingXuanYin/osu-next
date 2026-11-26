// 202：外壳的合成器 WAAPI 轨（工具栏收起、按钮悬停层、点击闪光、点唱机浮层）与 199 的工具栏出现一样，要在调度之后的下一帧起步，不是三帧之后。
//
// 官方的变换一律在调度那次 `Update` 里从 0 起步（`Transformable` 按帧时钟；`Toolbar.cs:287-298` 的 `PopIn` / `PopOut`、`ToolbarButton.cs:73-115` 的悬停层与 `:176` 闪光、`Toolbar` 的点唱机浮层 `PopIn`）。
// 量法同 131 的 199 用例：页内包 `Element.prototype.animate`，记每条动画创建时的 `document.timeline.currentTime`（帧内共用）与目标元素、属性；
// 此后每个 rAF 记每条动画的 `currentTime` 与 `pending`。从创建那一帧往后数：WAAPI 在主线程上最好是第 2 帧 `currentTime > 0`（第 1 帧定起点），
// 所以判据是 `currentTime > 0 且不 pending` 最晚出现在创建之后的第 2 帧。
// 暖档：每组动作先做一遍预热（着色器编译、首次合成层），清掉记录再做一遍，断言第二遍；冷档不记。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, gotoSongSelect } from './helpers/navigation'
import { mapOsz17c, startPlay17c } from './helpers/osu17c-fixtures'
import { buildOsz17b } from './helpers/osu17b-fixtures'
import { installFocusStub } from './helpers/loader16b'
import { buildOsz, playSliderRound } from './helpers/results46'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { evenTimes, openWatch, pressFrames } from './helpers/watch27'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { frameStats, saveReading } from './helpers/motion118'
import { clearRecorder, framesToStart, installRecorder, offCurveFrames, readRecorder, resetRecorder, type AnimationRec } from './helpers/animationStart'

test.setTimeout(120_000)
test.use({ viewport: { width: 1280, height: 720 } })

test('202：工具栏收起、悬停层、点击闪光、点唱机浮层的合成器轨，暖档创建后 2 帧内 currentTime > 0', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await page.waitForTimeout(1500)
  await installRecorder(page)

  const settings = page.getByTestId('toolbar-settings')
  const notifications = page.getByTestId('toolbar-notifications')
  const jukebox = page.getByTestId('toolbar-jukebox-toggle')

  async function actions(): Promise<void> {
    await resetRecorder(page, 'hover')
    await settings.hover()
    await page.waitForTimeout(700)
    await page.mouse.move(640, 400)
    await page.waitForTimeout(700)
    await resetRecorder(page, 'flash')
    await notifications.click()
    await page.waitForTimeout(1200)
    await notifications.click()
    await page.mouse.move(640, 400)
    await page.waitForTimeout(700)
    await resetRecorder(page, 'jukebox')
    await jukebox.click()
    await expect(page.getByTestId('jukebox-popover')).toBeVisible()
    await page.waitForTimeout(900)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
    await page.mouse.move(640, 400)
    await page.waitForTimeout(700)
    await resetRecorder(page, 'collapse')
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'false')
    await page.waitForTimeout(900)
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    await page.waitForTimeout(900)
  }

  await actions() // 预热
  await clearRecorder(page)
  await actions()
  const { recs, all } = await readRecorder(page)

  const rows = recs.map((r) => ({ step: r.step, target: r.target, prop: r.prop, framesToStart: framesToStart(r) }))
  await saveReading(testInfo, '202-compositor-tracks-start', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '202-rows', description: JSON.stringify(rows) })

  // 没等到起步的（null：这一条在起步前就被同一属性上的新轨打断，如点击闪光时说明淡出替掉悬停淡入）不算；其余每一条都要在 2 帧内。
  const pick = (step: string | null, target: string, prop: string): number[] =>
    rows.filter((r) => (step === null || r.step === step) && r.target === target && r.prop === prop && r.framesToStart !== null).map((r) => r.framesToStart as number)
  const groups: Array<[string, number[]]> = [
    ['工具栏收起：translate', pick('collapse', 'toolbar', 'translate').slice(0, 1)],
    ['工具栏收起：opacity', pick('collapse', 'toolbar', 'opacity').slice(0, 1)],
    ['按钮悬停层：opacity', pick('hover', '.layer-hover', 'opacity')],
    ['按钮说明：opacity', pick('hover', 'toolbar-tooltip-settings', 'opacity')],
    ['工具栏下方渐变：opacity', pick('hover', '.toolbar-gradient', 'opacity')],
    ['点击闪光：opacity', pick('flash', '.layer-flash', 'opacity')],
    ['通知托盘：opacity', pick('flash', 'notification-tray', 'opacity')],
    ['通知托盘：translate', pick('flash', 'notification-tray', 'translate')],
    ['点唱机浮层：opacity', pick('jukebox', 'jukebox-popover', 'opacity')],
    ['点唱机浮层：scale', pick('jukebox', 'jukebox-drag', 'scale')],
    ['时钟指针：rotate', pick(null, '.hand', 'rotate')],
    ['压暗层 screen-dim：opacity', pick('jukebox', 'screen-dim', 'opacity')],
  ]
  for (const [name, list] of groups) {
    expect.soft(list.length, `${name}：有创建`).toBeGreaterThan(0)
    for (const n of list) expect.soft(n, `${name}：创建后第 ${n} 帧 currentTime 才 > 0，应 ≤ 2`).toBeLessThanOrEqual(2)
  }
  for (const r of recs) expect.soft(offCurveFrames(r), `${r.step} ${r.target} ${r.prop}：头几帧的取值偏离曲线`).toEqual([])
  expect(errors).toEqual([])
})

// ---- 208：不经 `animateProp`、直接 `element.animate` 的轨与压暗层 ---------------------------------------------------------------------------------------------
// 官方同样在调度那次 `Update` 起步。判据同上。每组至少要有一条创建（没创建说明动作没触发到，不能当通过）；
// 创建后在起步前就被同一属性上的新轨打断的（`currentTime` 回到 null，如悬停淡入被离开的淡出顶掉）不算。

type Row = { step: string; target: string; prop: string; framesToStart: number; interrupted: boolean; compared: number; offCurve: ReturnType<typeof offCurveFrames> }

function toRows(recs: readonly AnimationRec[]): Row[] {
  return recs.map((r) => ({
    step: r.step,
    target: r.target,
    prop: r.prop,
    framesToStart: framesToStart(r),
    interrupted: r.frames.some((f) => f.ct === null),
    compared: r.frames.filter((f) => f.expected !== undefined).length,
    offCurve: offCurveFrames(r),
  }))
}

/**
 * 每组：名称 + 选取条件。断言：至少一条创建；没被打断的每条第 ≤ 2 帧起步。
 * 216：每条另要头几帧的取值在曲线上（`offCurveFrames`：创建那一帧起就是第一个关键帧的值或已沿曲线前进的值）；`compared` 为真时还要求组里至少有一条真的读到了对照值，
 * 免得整组被「后来的轨替掉 / 元素已卸载」跳过而空过。
 */
function checkGroups(rows: readonly Row[], groups: ReadonlyArray<readonly [string, (r: Row) => boolean]>, compared = false): void {
  for (const [name, match] of groups) {
    const picked = rows.filter(match)
    expect.soft(picked.length, `${name}：有创建`).toBeGreaterThan(0)
    if (compared) expect.soft(picked.filter((r) => r.compared > 0).length, `${name}：至少一条读到了取值对照`).toBeGreaterThan(0)
    for (const r of picked) {
      expect.soft(r.offCurve, `${name}（${r.step} ${r.target} ${r.prop}）：头几帧的取值偏离曲线`).toEqual([])
      if (r.interrupted && r.framesToStart === Infinity) continue
      expect.soft(r.framesToStart, `${name}：创建后第 ${r.framesToStart} 帧 currentTime 才 > 0，应 ≤ 2`).toBeLessThanOrEqual(2)
    }
  }
}

const is = (step: string, target: string, prop: string) => (r: Row) => r.step === step && r.target === target && r.prop === prop

test('208：选歌页的面板层、页脚闪光、选项按钮高光、设置抽屉，暖档创建后 2 帧内 currentTime > 0', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osu = (n: number, version: string) => buildMenuTestOsu({ setId: 208100 + n, version, title: `208 fixture ${n}`, previewTimeMs: 0, lastObjectTimeMs: 1500 })
  await page.getByTestId('osz-file-input').setInputFiles(
    [1, 2, 3].map((n) => ({ name: `208-${n}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'a.osu': osu(n, `208-${n}-A`), 'b.osu': osu(n, `208-${n}-B`) }, toneWav(2)) })),
  )
  await page.getByTestId('search-input').fill('208 fixture 3')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1, { timeout: 60_000 })
  await page.getByTestId('search-input').fill('')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 20_000 })
  await page.mouse.move(640, 400)
  await page.waitForTimeout(1500)
  await installRecorder(page)

  async function actions(): Promise<void> {
    await resetRecorder(page, 'keyboard')
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(500)
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(500)
    await page.keyboard.press('ArrowUp')
    await page.waitForTimeout(900)
    await resetRecorder(page, 'activate')
    await page.getByTestId('beatmap-set').nth(1).click()
    await page.waitForTimeout(900)
    await resetRecorder(page, 'footer')
    await page.getByTestId('footer-options').click()
    await expect(page.getByTestId('options-panel')).toBeVisible()
    await page.waitForTimeout(900)
    await resetRecorder(page, 'options-hover')
    await page.getByTestId('footer-import').hover()
    await page.waitForTimeout(500)
    await page.getByTestId('footer-import-directory').hover()
    await page.waitForTimeout(500)
    await page.mouse.move(640, 300)
    await page.waitForTimeout(900)
    await page.getByTestId('footer-options-close').click()
    await expect(page.getByTestId('options-panel')).toHaveCount(0)
    await page.mouse.move(640, 400)
    await page.waitForTimeout(700)
    await resetRecorder(page, 'drawer')
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.waitForTimeout(900)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(900)
  }

  await actions() // 预热
  await clearRecorder(page)
  await actions()
  const { recs, all } = await readRecorder(page)
  const rows = toRows(recs)
  await saveReading(testInfo, '208-song-select', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '208-rows', description: JSON.stringify(rows) })

  checkGroups(rows, [
    ['键盘选中层 ::after：opacity', (r) => r.step === 'keyboard' && r.target.endsWith('::after') && r.prop === 'opacity'],
    ['激活闪光：opacity', is('activate', 'panel-activation-flash', 'opacity')],
    ['页脚按钮闪光：opacity', is('footer', 'footer-flash', 'opacity')],
    ['选项按钮悬停高光 ::before：opacity', (r) => r.step === 'options-hover' && r.target.endsWith('::before') && r.prop === 'opacity'],
    ['设置抽屉：transform', is('drawer', '.settings-overlay', 'transform')],
    ['设置抽屉：opacity', is('drawer', '.settings-overlay', 'opacity')],
    ['压暗层 screen-dim：opacity', is('drawer', 'screen-dim', 'opacity')],
  ])
  expect(errors).toEqual([])
})

test('208：主菜单按钮点击闪光 + 设置抽屉与压暗层，暖档创建后 2 帧内 currentTime > 0', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.waitForTimeout(1500)
  await installRecorder(page)

  async function actions(): Promise<void> {
    await resetRecorder(page, 'menu-button')
    await page.getByTestId('menu-button-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.waitForTimeout(900)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.waitForTimeout(900)
  }

  await actions() // 预热
  await clearRecorder(page)
  await actions()
  const { recs, all } = await readRecorder(page)
  const rows = toRows(recs)
  await saveReading(testInfo, '208-main-menu', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '208-rows', description: JSON.stringify(rows) })

  checkGroups(rows, [
    ['主菜单按钮点击闪光 ::after：opacity', (r) => r.step === 'menu-button' && r.target.endsWith('::after') && r.prop === 'opacity'],
    ['压暗层 screen-dim：opacity', is('menu-button', 'screen-dim', 'opacity')],
    ['设置抽屉：transform', is('menu-button', '.settings-overlay', 'transform')],
  ])
  expect(errors).toEqual([])
})

test('208：恢复门的光标缩放（出现 4→1、放行 →2），创建后 2 帧内 currentTime > 0', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  const play = await startPlay17c(page, mapOsz17c(5, 208001, '208'), 'c208')
  const at = play.toClient(200, 140)
  await page.mouse.move(at.x - 3, at.y - 3)
  await page.mouse.move(at.x, at.y)
  await page.waitForTimeout(600)
  await installRecorder(page)
  await resetRecorder(page, 'gate')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  const resumeBtn = (await page.getByTestId('pause-resume').boundingBox())!
  await page.mouse.move(resumeBtn.x + resumeBtn.width / 2 - 5, resumeBtn.y + resumeBtn.height / 2 - 5)
  await page.mouse.move(resumeBtn.x + resumeBtn.width / 2, resumeBtn.y + resumeBtn.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  await page.waitForTimeout(1500)
  await resetRecorder(page, 'confirm')
  await page.getByTestId('resume-cursor').click()
  await expect(page.getByTestId('resume-gate')).toHaveCount(0, { timeout: 3000 })
  const { recs, all } = await readRecorder(page)
  const rows = toRows(recs)
  await saveReading(testInfo, '208-resume-gate', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '208-rows', description: JSON.stringify(rows) })

  checkGroups(rows, [
    ['门里光标出现：transform', (r) => r.step === 'gate' && r.prop === 'transform'],
    ['放行光标放大：transform', (r) => r.step === 'confirm' && r.prop === 'transform'],
  ])
  expect(errors).toEqual([])
})

test('208：结算页底栏按钮点击反馈（白层 backgroundColor / opacity），创建后 2 帧内 currentTime > 0', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '208-results.osz', mimeType: 'application/octet-stream', buffer: buildOsz(208200) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await playSliderRound(page, 'tickMiss')
  await expect(page.getByTestId('results-back')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(2500)
  await installRecorder(page)
  await resetRecorder(page, 'results')
  // 键盘激活：不是鼠标悬停着点的，两条轨（0.3→0.1 的背景色、1→0 的淡出）都会创建。
  await page.getByTestId('results-back').focus()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(600)
  const { recs, all } = await readRecorder(page)
  const rows = toRows(recs)
  await saveReading(testInfo, '208-results', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '208-rows', description: JSON.stringify(rows) })

  checkGroups(rows, [
    ['结算页按钮白层：backgroundColor', is('results', '.bb-hover', 'backgroundColor')],
    ['结算页按钮白层淡出：opacity', is('results', '.bb-hover', 'opacity')],
  ])
  expect(errors).toEqual([])
})

test('208：回放控制条图标按钮的点击闪光（backgroundColor），创建后 2 帧内 currentTime > 0', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  const times = evenTimes(1000, 200, 60)
  await openWatch(page, { mode: 'osu', setId: 208300, label: '208watch', objectTimes: times, audioMs: 16000 }, pressFrames('osu', times))
  await page.waitForTimeout(1500)
  await installRecorder(page)
  await resetRecorder(page, 'watch')
  await page.getByTestId('watch-cog').click()
  await page.waitForTimeout(600)
  await page.getByTestId('watch-cog').click()
  await page.waitForTimeout(600)
  const { recs, all } = await readRecorder(page)
  const rows = toRows(recs)
  await saveReading(testInfo, '208-watch', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '208-rows', description: JSON.stringify(rows) })

  checkGroups(rows, [['回放图标按钮闪光：backgroundColor', (r) => r.step === 'watch' && r.prop === 'backgroundColor']])
  expect(errors).toEqual([])
})

// ---- 216：另三处直接 `element.animate`（主菜单提示卡、HUD 连击数、设置的恢复默认钮） -----------------------------------------------------------------------------
// 判据同 208，外加头几帧的取值对照（`offCurveFrames`）：创建那一帧起元素上看到的就是第一个关键帧的值，或已沿曲线前进的值，不得先露出基础样式。

test('216：主菜单提示卡的进出场包络（opacity / scale），创建后 2 帧内起步、头几帧取值在曲线上', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('menu-tip')).toBeVisible()
  await page.waitForTimeout(1500)
  await installRecorder(page)
  await resetRecorder(page, 'tip')
  // 官方换条只发生在挂载与开关由关变开时（`MenuTipDisplay.cs:79`）：关掉再打开，卡片重新挂载、重放一遍包络。
  // 随机可能抽到同一条，所以不看文字变没变，只看新卡片出现。
  await page.evaluate(() => (window as unknown as { __owSetMenuTips: (v: boolean) => void }).__owSetMenuTips(false))
  await expect(page.getByTestId('menu-tip')).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { __owSetMenuTips: (v: boolean) => void }).__owSetMenuTips(true))
  await expect(page.getByTestId('menu-tip')).toBeVisible()
  await page.waitForTimeout(500)
  const { recs, all } = await readRecorder(page)
  const rows = toRows(recs)
  await saveReading(testInfo, '216-menu-tip', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '216-rows', description: JSON.stringify(rows) })

  checkGroups(
    rows,
    [
      ['提示卡包络：opacity', is('tip', 'menu-tip', 'opacity')],
      ['提示卡包络：transform', is('tip', 'menu-tip', 'transform')],
    ],
    true,
  )
  expect(errors).toEqual([])
})

test('216：HUD 连击数的弹跳与失误闪红（transform / color），创建后 2 帧内起步、头几帧取值在曲线上', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  const circles = [1500, 3500, 5500, 7500].map((timeMs, i) => `${100 + i * 60},${150 + (i % 2) * 80},${timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:216 combo
TitleUnicode:216 combo
Artist:216
ArtistUnicode:216
Creator:216
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:216001

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${circles}
`
  const play = await startPlay17c(page, buildOsz17b(text, '216.osu', 30000), 'c216')
  await page.waitForTimeout(600)
  await installRecorder(page)
  await resetRecorder(page, 'combo')
  // 命中：跳到圆圈时刻，同一段同步代码里派发点击（07b 的做法）。前三次连击加一（弹大），第四个圆不管，等它 miss（combo 3 → 0，弹小并闪红）。
  for (const [i, timeMs] of [1500, 3500, 5500].entries()) {
    const at = play.toClient(100 + i * 60, 150 + (i % 2) * 80)
    await page.evaluate(
      ({ timeMs, x, y }) => {
        ;(window as unknown as { __owRequestSeek: (t: number) => void }).__owRequestSeek(timeMs)
        const stage = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        const init = { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }
        stage.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }))
        stage.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }))
      },
      { timeMs, x: at.x, y: at.y },
    )
    await page.waitForTimeout(800)
  }
  await page.waitForTimeout(3800)
  const { recs, all } = await readRecorder(page)
  const rows = toRows(recs)
  await saveReading(testInfo, '216-combo', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '216-rows', description: JSON.stringify(rows) })

  checkGroups(
    rows,
    [
      ['连击数弹跳：transform', is('combo', '.number', 'transform')],
      ['连击数失误闪红：color', is('combo', '.number', 'color')],
    ],
    true,
  )
  expect(rows.filter(is('combo', '.number', 'transform')).length, '三次加一 + 一次 miss 至少四条弹跳').toBeGreaterThanOrEqual(4)
  expect(errors).toEqual([])
})

test('216：设置页恢复默认钮的出现 / 退出与悬停层（transform / opacity），创建后 2 帧内起步、头几帧取值在曲线上', async ({ page }, testInfo) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.waitForTimeout(1500)
  await installRecorder(page)
  const slider = page.getByTestId('settings-volume-master')
  const button = page.getByTestId('settings-revert-volume-master')
  const setVolume = (value: number): Promise<void> =>
    slider.evaluate((el, v) => {
      const input = el as HTMLInputElement
      input.value = String(v)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, value)

  async function actions(): Promise<void> {
    await resetRecorder(page, 'in')
    await setVolume(40)
    await expect(button).toHaveAttribute('data-state', 'shown')
    await page.waitForTimeout(700)
    await resetRecorder(page, 'hover')
    await button.hover()
    await page.waitForTimeout(700)
    await page.mouse.move(640, 600)
    await page.waitForTimeout(700)
    await resetRecorder(page, 'out')
    await setVolume(60)
    await expect(button).toHaveAttribute('data-state', 'hidden')
    await page.waitForTimeout(700)
  }

  await actions() // 预热
  await clearRecorder(page)
  await actions()
  const { recs, all } = await readRecorder(page)
  const rows = toRows(recs)
  await saveReading(testInfo, '216-revert', { rows, stats: frameStats(all) })
  testInfo.annotations.push({ type: '216-rows', description: JSON.stringify(rows) })

  checkGroups(
    rows,
    [
      ['恢复钮出现：transform', is('in', 'settings-revert-volume-master', 'transform')],
      ['恢复钮出现：opacity', is('in', 'settings-revert-volume-master', 'opacity')],
      ['恢复钮悬停层：opacity', (r) => r.step === 'hover' && r.target.startsWith('.rtd-') && r.prop === 'opacity'],
      ['恢复钮退出：transform', is('out', 'settings-revert-volume-master', 'transform')],
      ['恢复钮退出：opacity', is('out', 'settings-revert-volume-master', 'opacity')],
    ],
    true,
  )
  expect(errors).toEqual([])
})
