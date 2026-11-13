// 49e：选歌页的预览音乐跟随已选速度 mod（官方 `SongSelect.ApplyModTrackAdjustments => true`，`SongSelect.cs:132`；`MusicController.cs:555-591` 打开时对当前曲目套所有
// `IApplicableToTrack` mod；离开屏幕各自恢复，`OsuScreen.cs:200-230`）。点唱机的曲目是 `HTMLAudioElement`：速率 = `playbackRate`，变调与否 = `preservesPitch`。
//
// 三层读数，各自独立：
//   · 元素的 `playbackRate` / `preservesPitch`（精确值，是接线的契约）；
//   · 元素 `currentTime` 相对墙钟的推进速率（耳朵听到的速度）：采样 2 s，`currentTime` 以音频渲染块推进、墙钟用 `performance.now()`，
//     单次读数抖动 ≲ 50 ms ⇒ 误差 ≲ 2.5%，相邻档（1.2 / 1.5、0.75 / 1）差 ≥ 20%，所以容差取 6%；
//   · 元素输出的基频：音源是 440 Hz 的正弦（`toneWav`），在点唱机并接的 `MediaElementAudioSourceNode` 上再并一个 AnalyserNode（fftSize 32768，抛物线插值，同 23c），
//     容差 ±1%（同 23c）。DT / HT 默认档基频不变，勾 Adjust pitch 后 × 速率，NC × 速率。
// 期望值手写（速率 = 设置值；变调 = 速率），不 import 产品里的速率函数。
//
// WU / WD：票面原写「保持 1.0」，官方 `ModTimeRamp.cs:63-66` 的构造函数在选歌页预览时按终止速率施加（`FinalRate.BindValueChanged(_ => applyRateAdjustment(double.PositiveInfinity), true)`），
// 协调方裁定照官方：预览取终止速率（默认 WU 1.5、WD 0.75）、Adjust pitch 缺省真 ⇒ 变调（第三条用例）。核对过程见 c-ss1 报告。
//
// 拔线（按代码推出，没有另建变异副本；先红后绿由单测与 `src/shell/jukebox.test.mts` 承担）：
//   · `SongSelect.svelte` 不调 `jukebox.setTrackAdjustment`，或调了但不在 `onDestroy` 里复位 ⇒ 第一条 / 第四条的速率与基频读数红；
//   · `jukebox.ts` 的 `#startTrack` 不给新元素套 `#adjustment` ⇒ 换曲后的新元素读数红（单测「换曲后新元素同样带调整」同条）。

import { test, expect, type Page, type Locator } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { installJukeboxAudioProbe } from './helpers/jukeboxLoadWindow'
import { enterSongSelectFromMenu, goToMenu, importSets, rowOf, type TestSet } from './helpers/jukeboxFlow'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'

const SET: TestSet = { setId: 849501, title: '49e 预览变速', audioSeconds: 240, lastObjectMs: 30_000 }
const SINE_HZ = 440

interface ElementState {
  readonly rate: number
  readonly preservesPitch: boolean
  readonly paused: boolean
}

/** 页面里装：在点唱机并接 `MediaElementAudioSourceNode` 的同一个 `createMediaElementSource` 上再并一路分析器，记在 `window.__49eTaps`。 */
function installMediaTap(): void {
  const taps: { element: HTMLMediaElement; analyser: AnalyserNode }[] = []
  ;(window as unknown as { __49eTaps: typeof taps }).__49eTaps = taps
  // 点唱机手里还持有 blob 的最后一个元素（被释放的元素 `src` 属性已移除）；`__38eAudioProbe` 是 `installJukeboxAudioProbe` 装的元素记录。
  ;(window as unknown as { __49eCurrent: () => HTMLAudioElement | null }).__49eCurrent = () => {
    const created = (window as unknown as { __38eAudioProbe: { created: HTMLAudioElement[] } }).__38eAudioProbe.created
    for (let i = created.length - 1; i >= 0; i--) if (created[i]!.getAttribute('src') !== null) return created[i]!
    return null
  }
  const native = AudioContext.prototype.createMediaElementSource
  AudioContext.prototype.createMediaElementSource = function (this: AudioContext, element: HTMLMediaElement) {
    const node = native.call(this, element)
    const analyser = this.createAnalyser()
    analyser.fftSize = 32768
    analyser.smoothingTimeConstant = 0
    node.connect(analyser)
    taps.push({ element, analyser })
    return node
  } as typeof AudioContext.prototype.createMediaElementSource
}

type Tap = { element: HTMLMediaElement; analyser: AnalyserNode }
type PageWin = { __38eAudioProbe: { created: HTMLAudioElement[] }; __49eTaps: Tap[]; __49eCurrent: () => HTMLAudioElement | null }

async function elementState(page: Page): Promise<ElementState | null> {
  return page.evaluate(() => {
    const el = (window as unknown as PageWin).__49eCurrent()
    return el ? { rate: el.playbackRate, preservesPitch: el.preservesPitch, paused: el.paused } : null
  })
}

/** 当前元素的播放位置相对墙钟的推进速率（2 s 窗口）。 */
async function advanceRate(page: Page, windowMs = 2000): Promise<number> {
  return page.evaluate(async (windowMs) => {
    const el = (window as unknown as PageWin).__49eCurrent()!
    const c0 = el.currentTime
    const t0 = performance.now()
    await new Promise<void>((resolve) => setTimeout(resolve, windowMs))
    return (el.currentTime - c0) / ((performance.now() - t0) / 1000)
  }, windowMs)
}

/** 当前元素输出的基频（Hz）：100–2000 Hz 里的谱峰，抛物线插值。 */
async function peakHz(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as PageWin
    const el = w.__49eCurrent()
    const tap = w.__49eTaps.find((t) => t.element === el)
    if (!tap) throw new Error('当前元素没有分析器：点唱机没走 createMediaElementSource')
    const bins = new Float32Array(tap.analyser.frequencyBinCount)
    tap.analyser.getFloatFrequencyData(bins)
    const binHz = tap.analyser.context.sampleRate / tap.analyser.fftSize
    let k = Math.ceil(100 / binHz)
    for (let i = k; i < Math.floor(2000 / binHz); i++) if (bins[i]! > bins[k]!) k = i
    const a = bins[k - 1]!
    const b = bins[k]!
    const c = bins[k + 1]!
    return (k + (0.5 * (a - c)) / (a - 2 * b + c)) * binHz
  })
}

/** 状态变化后基频要等分析窗（32768 点 ≈ 0.7 s）换成新音频：轮询到进了容差，超时报最后一次读数。 */
async function expectPitch(page: Page, ratio: number, why: string): Promise<void> {
  const expected = SINE_HZ * ratio
  await expect
    .poll(async () => Math.abs((await peakHz(page)) / expected - 1), { message: `${why}：基频应为 ${expected} Hz ± 1%`, timeout: 10_000 })
    .toBeLessThanOrEqual(0.01)
}

async function expectRate(page: Page, rate: number, preservesPitch: boolean, why: string): Promise<void> {
  await expect.poll(() => elementState(page), { message: `${why}：播放速率 ${rate}、${preservesPitch ? '变速不变调' : '变速变调'}`, timeout: 10_000 }).toMatchObject({ rate, preservesPitch, paused: false })
  const measured = await advanceRate(page)
  expect(Math.abs(measured / rate - 1), `${why}：播放位置每墙钟秒推进 ${measured.toFixed(3)} s，应为 ${rate}（±6%）`).toBeLessThanOrEqual(0.06)
}

const chip = (page: Page, acronym: string): Locator => page.getByTestId(`mod-chip-${acronym}`)

async function toggleChip(page: Page, acronym: string, active: boolean): Promise<void> {
  await chip(page, acronym).click()
  if (active) await expect(chip(page, acronym)).toHaveClass(/active/)
  else await expect(chip(page, acronym)).not.toHaveClass(/active/)
}

/** 先点芯片再展开（选中集合一变定制区就收起，`ModCustomisationPanel.cs:170-173`）：鼠标移到头部上。 */
async function expandCustomisation(page: Page): Promise<void> {
  await page.getByTestId('mod-customisation-header').hover()
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
}

async function collapseCustomisation(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'false')
}

/** 进选歌页、导入一首 240 s 的 440 Hz 正弦、点它：点唱机开始播预览，等到原速出声。 */
async function startPreview(page: Page): Promise<void> {
  await page.addInitScript(installJukeboxAudioProbe)
  await page.addInitScript(installMediaTap)
  await gotoSongSelect(page)
  const rows = await importSets(page, [SET])
  await rowOf(rows, SET).click()
  await expectRate(page, 1, true, '没选 mod 的基准')
  await expectPitch(page, 1, '没选 mod 的基准')
}

test.describe('49e 选歌页预览音乐跟随速度 mod', () => {
  test.setTimeout(180_000)

  test('DT：默认 1.5x 不变调；Adjust pitch 开 → 基频 × 1.5；速度改 1.2 → 1.2x；取消 mod → 回到 1.0x（都不用换曲）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startPreview(page)
    await openSongSelectMods(page)

    await toggleChip(page, 'dt', true)
    await expectRate(page, 1.5, true, 'DT 默认')
    await expectPitch(page, 1, 'DT 默认（变速不变调，`RateAdjustModHelper.cs:35-61`）')

    await expandCustomisation(page)
    await page.getByTestId('mod-setting-dt-adjust_pitch').setChecked(true)
    await expectRate(page, 1.5, false, 'DT + Adjust pitch')
    await expectPitch(page, 1.5, 'DT + Adjust pitch（变调）')
    await page.getByTestId('mod-setting-dt-adjust_pitch').setChecked(false)
    await expectRate(page, 1.5, true, 'DT 关掉 Adjust pitch')
    await expectPitch(page, 1, 'DT 关掉 Adjust pitch')

    await page.getByTestId('mod-setting-dt-speed_change').fill('1.2')
    await expectRate(page, 1.2, true, 'DT 速度 1.2')
    await expectPitch(page, 1, 'DT 速度 1.2')

    await collapseCustomisation(page)
    await toggleChip(page, 'dt', false)
    await expectRate(page, 1, true, '取消 DT')
    await expectPitch(page, 1, '取消 DT')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('HT 0.75x 不变调、勾 Adjust pitch 后基频 × 0.75；NC 1.5x 变调（基频 × 1.5）；AS 初始速率 1.3 → 1.3x', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startPreview(page)
    await openSongSelectMods(page)

    await toggleChip(page, 'ht', true)
    await expectRate(page, 0.75, true, 'HT 默认')
    await expectPitch(page, 1, 'HT 默认')
    await expandCustomisation(page)
    await page.getByTestId('mod-setting-ht-adjust_pitch').setChecked(true)
    await expectRate(page, 0.75, false, 'HT + Adjust pitch')
    await expectPitch(page, 0.75, 'HT + Adjust pitch')
    await collapseCustomisation(page)
    await toggleChip(page, 'ht', false)
    await expectRate(page, 1, true, '取消 HT')

    await toggleChip(page, 'nc', true)
    await expectRate(page, 1.5, false, 'NC 默认')
    await expectPitch(page, 1.5, 'NC 默认（Frequency 1.5，`ModNightcore.cs:41-58`）')
    await toggleChip(page, 'nc', false)
    await expectRate(page, 1, true, '取消 NC')

    await toggleChip(page, 'as', true)
    await expandCustomisation(page)
    await page.getByTestId('mod-setting-as-initial_rate').fill('1.3')
    await expectRate(page, 1.3, false, 'AS 初始速率 1.3（`ModAdaptiveSpeed.cs:134-137`；Adjust pitch 缺省真，`:50`）')
    await expectPitch(page, 1.3, 'AS 初始速率 1.3')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('WU / WD：预览取终止速率（WU 默认 1.5x、WD 默认 0.75x，变调；InitialRate 不参与），改终止速率立即生效（`ModTimeRamp.cs:65-66`、`:80-98`）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startPreview(page)
    await openSongSelectMods(page)

    await toggleChip(page, 'wu', true)
    await expectRate(page, 1.5, false, 'WU 默认终止速率 1.5')
    await expectPitch(page, 1.5, 'WU 默认（Adjust pitch 缺省真 ⇒ 变调，`ModWindUp.cs:34`）')
    await expandCustomisation(page)
    await page.getByTestId('mod-setting-wu-initial_rate').fill('1.2')
    await expectRate(page, 1.5, false, 'WU 改 InitialRate 1.2：预览仍是终止速率 1.5')
    await page.getByTestId('mod-setting-wu-final_rate').fill('1.8')
    await expectRate(page, 1.8, false, 'WU 终止速率 1.8')
    await expectPitch(page, 1.8, 'WU 终止速率 1.8')
    await collapseCustomisation(page)

    // WD 与 WU 互斥：点 WD 把 WU 换掉。
    await toggleChip(page, 'wd', true)
    await expectRate(page, 0.75, false, 'WD 默认终止速率 0.75')
    await expectPitch(page, 0.75, 'WD 默认')
    await toggleChip(page, 'wd', false)
    await expectRate(page, 1, true, '取消 WD')
    await expectPitch(page, 1, '取消 WD')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('带 DT 从选歌页回主菜单：点唱机继续播且为 1.0x、原调；再进选歌页恢复 1.5x（官方 `OsuScreen.cs:200-230` 进出屏幕各自恢复）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startPreview(page)
    await openSongSelectMods(page)
    await toggleChip(page, 'dt', true)
    await expectRate(page, 1.5, true, '选歌页里的 DT')
    const before = await page.evaluate(() => (window as unknown as { __38eAudioProbe: { created: unknown[] } }).__38eAudioProbe.created.length)

    await closeSongSelectMods(page)
    await goToMenu(page)
    await expectRate(page, 1, true, '主菜单里：DT 不再作用在点唱机上')
    await expectPitch(page, 1, '主菜单里')
    expect(await page.evaluate(() => (window as unknown as { __38eAudioProbe: { created: unknown[] } }).__38eAudioProbe.created.length), '回主菜单不重开曲目（同一个元素）').toBe(before)

    await enterSongSelectFromMenu(page)
    await expectRate(page, 1.5, true, '再进选歌页：按当前 mod 重新施加')
    await expectPitch(page, 1, '再进选歌页')
    expect(await page.evaluate(() => (window as unknown as { __38eAudioProbe: { created: unknown[] } }).__38eAudioProbe.created.length), '进选歌页不重开曲目（官方 `:498` 点唱机在播就不重开）').toBe(before)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
