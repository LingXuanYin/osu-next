// 73：选中的难度面板上，选中层、键盘光标层、悬停层叠在一起时，难度名与谱师名对**真实像素**的对比度 ≥ 4.5:1（WCAG 2.x AA 正文，43e / 43o 的验收线，不放宽）。
//
// 为什么要这条：官方 `Panel.cs:136-165` 的结构是内容在下、四层加色层（悬停 / 选中 / 键盘光标 / 激活闪光）在上，所以文字和底一起被加亮。
// 对比度的另外三处验收各缺一块：
//   · `src/screens/songSelectRowContrast.test.mts`（单测）只建模了行底 + 悬停层，没有选中层、键盘光标层（102 起补上了：选中层、键盘光标层、三角纹交叉都在它的「102」一节里）；
//   · `43n-songselect-panel-motion.spec.ts` 的真实像素用例只有一个夹具、一个星级、短名字，指针已移开（没有悬停）；
//   · `43e-songselect-active-contrast.spec.ts` 读 computed style，看不见子元素上的加色层与伪元素。
// 点一行之后最常见的状态是「选中 + 键盘光标 + 指针还在行上」，名字长的行字形会伸到面板右半边，加色渐变在那里最亮——这个组合此前没有被量过。
//
// 条件网格（brief「Desired behavior」）：
//   · 状态：选中 + 键盘光标（稳态 0.5）／选中 + 键盘光标 + 悬停／选中 + 悬停（光标挪走，等 1000 ms 淡出走完）；
//   · 星级：0.1、2.0、3.3、4.2、4.9、6.7、8.0（每个星级一条用例）；星级由 43i 的计算钩子 `__ow43iCalculateStarRating` 钉住（按难度名里的 `S<星级>` 取值，导入前就装好）；
//   · 文字位置：1280×720；难度名一行（长难度名）与谱师名一行（长谱师名），文字都长到被标题行的省略号截断，字形右缘落在最右能到的位置；
//   · 脉动：选中层的脉动盒钉在 `PULSE_PEAK`（0.8）上量并断言；`PULSE_FLOOR`（0.4）与脉动盒初值 1（首拍之前、没有节拍时盒子的值）各量一组，只写进 annotation。
//     钉法：`opacity: … !important`（重要声明压过 Web Animations，节拍触发的动画照常跑也改不了读数）。
//   键盘层 80 ms 淡入时的峰值、激活闪光这类一次性瞬态不断言；量之前读回各层的 computed 值，状态不对就红，不量错的状态。
//
// 量法（`helpers/glyphContrast.ts`）：A/B 截图——A = 文字可见，B = 同一区域文字设成 `visibility: hidden`；字形像素取「各层都隐藏时」|A − B| 大的那一批（掩膜），在各层照常显示的 A / B 上逐点算对比度取最差。
// 43n 原来的挑法（整块截图里 |A − B| ≥ 0.8 × 最大值）会把右侧偏亮的字形像素当成「不是字形」丢掉，这里改了，几种读数都写进 annotation（`legacy`：原挑法；`ratio`：0.8 掩膜；`coreRatio`：0.95 掩膜），
// 掩膜的横向范围（`glyphRightPct`）证明量到了文字的右缘。
// **断言用 `pureRatio`，页面用 DPR 3**：0.8 掩膜里含边缘抗锯齿像素（字色与底色的混合），对比度比字色本身低；0.95 核心像素又会漏掉被加色推到饱和的像素（它们看上去就是纯字色）。
// `pureRatio` 绕开这两个问题：字的纯色（各层隐藏时量，DPR 3 下笔画有足够多被字形完全盖住的像素）+ 各层在每个字形位置带来的加色（夹到 255），对该位置真实的底色算对比度，逐位置取最差，
// 正是 WCAG 说的「字色对底色」；模型与浏览器实际合成的像素对不对得上，由 `modelDeviation` 自检（断言 ≤ 12 色阶）。
// 开机即关菜单视差（`parallaxOffAtBoot`，50h）：选歌页背景不随指针位置平移，指针放在行上与移开读的是同一张背景。
// 三角纹层（`.ss-row-tri`）冻在起始相位（`freezeTriangles`）：它是在动的动画（285 起是画布上一条不带关键帧的时钟动画），不冻的话 A / B 两张截图看到的底不一样；冻住之后它仍在画面里，读数里照常含它。
// 它不是本票要量的三层，但它是真实像素的一部分。
// （104 更正：这里原先写「对照（加色层全隐藏）里仍有少数谱师名的格子 < 4.5」，与 c-ss4 报告的「126 格全部 ≥ 4.91」矛盾。以重新量到的为准：冻在 currentTime = 0 的那一个相位上，三角纹交叉没有落在字下面，所以读数 ≥ 4.91；
// 三角纹的图案由面板键哈希出的种子定，面板键含导入时的 UUID，每次导入都不同，冻住的只是随机的一次。交叉落在字下面的最坏相位只能靠模型：`src/screens/songSelectRowContrast.test.mts` 的「104」一节，未选中面板的谱师名为此改用官方 Content2。）
//
// 夹具现场合成：每个星级两个集合、每个集合一个难度（一个是长难度名、一个是长谱师名），不含真实社区谱面。集合里只放一个难度是刻意的：
// 按 ↑ 把键盘光标挪走时，光标落到集合面板上（不激活）、选中不变；两个难度的集合里 ↑ 会走到另一个难度面板并激活它。
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { selectDifficulty } from './helpers/songSelect43o'
import { dismissNotifications } from './helpers/songSelect43v'
import { measureGlyphContrast } from './helpers/glyphContrast'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { PANEL_LAYER_TIMING, PULSE_FLOOR, PULSE_PEAK } from '../src/screens/songSelectPanelLayers.ts'

const AA = 4.5
const STARS = [0.1, 2.0, 3.3, 4.2, 4.9, 6.7, 8.0] as const
const LONG = 'The Quick Brown Fox Jumps Over The Lazy Dog And Keeps Running Far Past The Edge Of The Panel'

interface RowDef {
  readonly kind: 'version' | 'mapper'
  readonly version: (star: number) => string
  readonly creator: string
  /** 量哪一段文字（`data-testid`）。 */
  readonly text: 'row-version' | 'row-mapper'
}

/** 难度名一行：长难度名撑到省略号，谱师名排在它后面被整个截掉；谱师名一行：难度名短，长谱师名撑到省略号。 */
const ROWS: readonly RowDef[] = [
  { kind: 'version', version: (s) => `S${s} Long ${LONG}`, creator: 'Mapper', text: 'row-version' },
  { kind: 'mapper', version: (s) => `S${s} Short`, creator: `Mapper ${LONG}`, text: 'row-mapper' },
]

interface StateDef {
  readonly id: 'keyboard' | 'keyboard+hover' | 'hover'
  readonly keyboard: boolean
  readonly hover: boolean
}

const STATES: readonly StateDef[] = [
  { id: 'keyboard', keyboard: true, hover: false },
  { id: 'keyboard+hover', keyboard: true, hover: true },
  { id: 'hover', keyboard: false, hover: true },
]

interface PulseDef {
  readonly id: 'peak' | 'floor' | 'initial'
  readonly value: number
  /** 断言还是只写进 annotation。 */
  readonly assert: boolean
}

const PULSES: readonly PulseDef[] = [
  { id: 'peak', value: PULSE_PEAK, assert: true },
  { id: 'floor', value: PULSE_FLOOR, assert: false },
  { id: 'initial', value: 1, assert: false },
]

/** 每个文字位置一个集合、集合里只有一个难度：点集合面板就选中它的唯一难度，按 ↑ 光标落到集合面板上（不激活）、选中不变——43e 的做法。
 *  集合里有两个难度的话，↑ 会走到另一个难度面板并激活它（官方键盘遍历），选中就换了。 */
const setTitle = (row: RowDef, star: number): string => `73 ${row.kind} ${star}`

function buildOsu(opts: { setId: number; star: number; row: RowDef }): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: 0

[Metadata]
Title:${setTitle(opts.row, opts.star)}
TitleUnicode:${setTitle(opts.row, opts.star)}
Artist:73 artist
ArtistUnicode:73 artist
Creator:${opts.row.creator}
Version:${opts.row.version(opts.star)}
Tags:
BeatmapID:0
BeatmapSetID:${opts.setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,2,0,50,1,0

[HitObjects]
100,100,1500,5,0,0:0:0:0:
`
}

function oszFiles(star: number, index: number): Array<{ name: string; mimeType: string; buffer: Buffer }> {
  return ROWS.map((row, i) => {
    const setId = 7300 + index * 10 + i
    return { name: `73-${setId}.osz`, mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'a.osu': buildOsu({ setId, star, row }) }, toneWav(2)) }
  })
}

/** 官方 `FormatUtils.FormatStarRating`：向下取整到两位小数（`songSelectStarRating.ts` 的 `formatStarRating` 同一个公式）。 */
const starText = (star: number): string => (Math.floor(star * 100) / 100).toFixed(2)

/** 等列表里选中的面板静止：位置连续几帧不变、没有 translate / box-shadow 过渡在跑。 */
async function panelStill(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const row = document.querySelector('.ss-row.active') as HTMLElement
        const snap = () => {
          const r = row.getBoundingClientRect()
          return `${r.x.toFixed(3)},${r.y.toFixed(3)},${r.width.toFixed(3)}`
        }
        let last = snap()
        let still = 0
        const step = () => {
          const now = snap()
          const running = row.getAnimations().some((a) => a.playState === 'running' && a instanceof CSSTransition && ['translate', 'box-shadow'].includes(a.transitionProperty))
          if (now === last && !running) still++
          else {
            still = 0
            last = now
          }
          if (still >= 8) resolve()
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
  )
}

/** 选中面板上各层此刻的状态（`waitForState` 的判据与超时时的诊断共用同一份读数）。 */
function readLayerState(args: { keyboard: boolean; hover: boolean; settleAlpha: number }): { ok: boolean; detail: Record<string, unknown> } {
  const row = document.querySelector('.ss-row.active') as HTMLElement | null
  if (!row) return { ok: false, detail: { row: null } }
  const op = (el: Element | null, pseudo?: string): number => (el ? Number.parseFloat(getComputedStyle(el, pseudo).opacity) : Number.NaN)
  const near = (v: number, target: number): boolean => Math.abs(v - target) < 0.0005
  const keyboardRunning = document.getAnimations().some((a) => a.playState === 'running' && a.effect instanceof KeyframeEffect && a.effect.target === row && a.effect.pseudoElement === '::after')
  const flashRunning = row.querySelector('[data-testid="panel-activation-flash"]')!.getAnimations().some((a) => a.playState === 'running')
  const detail = {
    keyboardSelected: row.getAttribute('data-keyboard-selected') === 'true',
    afterOpacity: op(row, '::after'),
    keyboardRunning,
    flashRunning,
    hovered: row.matches(':hover'),
    hoverLayer: op(row.querySelector('[data-testid="panel-hover-layer"]')),
    selectionLayer: op(row.querySelector('[data-testid="panel-selection-layer"]')),
    flashLayer: op(row.querySelector('[data-testid="panel-activation-flash"]')),
  }
  const ok =
    detail.keyboardSelected === args.keyboard &&
    near(detail.afterOpacity, args.keyboard ? args.settleAlpha : 0) &&
    !keyboardRunning &&
    !flashRunning &&
    detail.hovered === args.hover &&
    near(detail.hoverLayer, args.hover ? 1 : 0) &&
    near(detail.selectionLayer, 1) &&
    near(detail.flashLayer, 0)
  return { ok, detail }
}

/** 等选中的面板进入 `state`：键盘层到稳态 0.5（或淡出到 0）、悬停层到 1（或 0）、选中层 1、激活闪光 0、面板静止。超时就把各层此刻的读数写进报错。 */
async function waitForState(page: Page, state: StateDef, where: string): Promise<void> {
  const args = { keyboard: state.keyboard, hover: state.hover, settleAlpha: PANEL_LAYER_TIMING.keyboardSettleAlpha }
  const deadline = Date.now() + 15_000
  for (;;) {
    const r = await page.evaluate(readLayerState, args)
    if (r.ok) break
    if (Date.now() > deadline) throw new Error(`${where}：15 s 内各层没有进入「${state.id}」状态，此刻读数 ${JSON.stringify(r.detail)}`)
    await frames(page, 2)
  }
  await panelStill(page)
}

async function frames(page: Page, n = 3): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
        requestAnimationFrame(step)
      }),
    n,
  )
}

/**
 * 冻住选中行的三角纹层（`.ss-row-tri`，官方 `PanelBeatmap.cs:105-111` 的 `TrianglesV2`）：285 起整层是一个画布、由一条线性无限循环的时钟动画驱动（`Triangles.svelte`；此前每个三角形一条 CSS 动画），
 * A / B 两张截图之间它们会移动，B 里「文字下面的底」就不是 A 里文字下面的那张底（环线只有 1 像素宽，挪一点就从有变没）。
 * 把动画停在 `currentTime = 0`（= 每个三角形自己的起始相位，布局由种子定，所以每次运行都是同一张图案），A / B 看到同一张底；三角纹本身仍在，读数里照常含它。
 */
async function freezeTriangles(page: Page): Promise<number> {
  return page.evaluate(() => {
    const row = document.querySelector('.ss-row.active') as HTMLElement
    const animations = row.getAnimations({ subtree: true }).filter((a) => a.effect instanceof KeyframeEffect && (a.effect.target as Element | null)?.closest('.ss-row-tri') !== null)
    for (const a of animations) {
      a.pause()
      a.currentTime = 0
    }
    return animations.length
  })
}

async function pinPulse(page: Page, value: number): Promise<void> {
  await page.evaluate((v) => document.documentElement.style.setProperty('--c73-pulse', String(v)), value)
  await frames(page)
  const read = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.querySelector('.ss-row.active [data-testid="panel-pulse-box"]')!).opacity))
  expect(read, '脉动盒钉住了').toBeCloseTo(value, 4)
}

test.describe('1280x720 选中 + 键盘光标 + 悬停', () => {
  // DPR 3：笔画足够宽，才有被字形完全盖住的像素可取（见断言处）。50h：开机即关菜单视差，背景不随指针位置平移（理由见 `parallaxOffAtBoot`）。
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3, storageState: parallaxOffAtBoot })

  STARS.forEach((star, index) => {
    test(`${star.toFixed(1)}★：难度名与谱师名在 ${STATES.length} 种状态下对真实像素的对比度 ≥ ${AA}:1（脉动盒钉在 ${PULSE_PEAK}）`, async ({ page }, testInfo) => {
      test.setTimeout(300_000)
      const errors = collectPageErrors(page)
      // 43i 的星级计算钩子：按难度名里的 `S<星级>` 取值。必须在导入之前装好——跟随器的结果进缓存之后不会再算第二遍。
      await page.addInitScript(() => {
        ;(globalThis as unknown as { __ow43iCalculateStarRating: unknown }).__ow43iCalculateStarRating = async (beatmap: { metadata: { version: string } }) => {
          const m = /^S(\d+(?:\.\d+)?) /.exec(beatmap.metadata.version)
          return m ? Number(m[1]) : 1
        }
      })
      await gotoSongSelect(page)
      await expect(page.getByTestId('empty-library')).toBeVisible()
      await page.getByTestId('osz-file-input').setInputFiles(oszFiles(star, index))
      await expect(page.getByTestId('beatmap-set')).toHaveCount(ROWS.length, { timeout: 60_000 })
      await dismissNotifications(page)
      await page.addStyleTag({ content: '[data-testid="panel-pulse-box"] { opacity: var(--c73-pulse, 0.8) !important }' })

      const cells: Array<Record<string, number | string>> = []
      for (const row of ROWS) {
        const version = row.version(star)
        await page.mouse.move(1278, 718)
        await selectDifficulty(page, { set: setTitle(row, star), version })
        await expect(page.locator('.ss-row.active').getByTestId('row-star')).toContainText(starText(star), { timeout: 20_000 })

        for (const state of STATES) {
          // 进入状态：选中 + 键盘光标 = 刚点完的样子，指针移开；悬停 = 指针放到行上；光标挪走 = 焦点到搜索框再按 ↑（选中不变，光标去了相邻面板）。
          const where = `${star.toFixed(1)}★ ${row.kind} 行 ${state.id}`
          if (state.id === 'keyboard') await page.mouse.move(1278, 718)
          else if (state.id === 'keyboard+hover') {
            await panelStill(page)
            const box = (await page.locator('.ss-row.active .ss-row-text').first().boundingBox())!
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 })
          } else {
            await page.getByTestId('search-input').focus()
            await page.keyboard.press('ArrowUp')
            // 光标离开选中的面板：列表按新的光标位置重新居中、选中的面板右移 25 单位（`Panel.updateXOffset`）。等面板停下来再把指针放到行文字区中心，
            // 否则按移动途中的盒子放，停稳之后指针落在行外、悬停就丢了。
            await expect(page.locator('.ss-row.active[data-keyboard-selected="true"]')).toHaveCount(0)
            await panelStill(page)
            const moved = (await page.locator('.ss-row.active .ss-row-text').first().boundingBox())!
            await page.mouse.move(moved.x + moved.width / 2, moved.y + moved.height / 2, { steps: 3 })
          }
          await waitForState(page, state, where)
          expect(await freezeTriangles(page), `${where}：三角纹层要有动画可冻`).toBeGreaterThan(0)

          // 252 / B-13：集内面板的标题行改成 flex，难度名与谱师名各自带省略号（难度名最多占行宽 − 60 单位，谱师名至少可见），所以「被省略号截断」的是被测的那个文字元素自己，
          // 不再是整个标题行；它的右缘就是省略号的位置（难度名行里在标题行右缘左边约 60 单位，谱师名行里 = 标题行右缘）。
          const titleBox = await page.evaluate((testId) => {
            const title = document.querySelector('.ss-row.active .ss-row-title') as HTMLElement
            const text = document.querySelector(`.ss-row.active [data-testid="${testId}"]`) as HTMLElement
            const rowEl = document.querySelector('.ss-row.active') as HTMLElement
            const t = title.getBoundingClientRect()
            const r = rowEl.getBoundingClientRect()
            return { overflow: text.scrollWidth > text.clientWidth + 1 || title.scrollWidth > title.clientWidth + 1, right: text.getBoundingClientRect().right, rowLeft: r.left, rowWidth: r.width, titleRight: t.right }
          }, row.text)
          expect(titleBox.overflow, `${row.kind} 行：被测文字被省略号截断（字形伸到最右能到的位置）`).toBe(true)

          for (const pulse of PULSES) {
            await pinPulse(page, pulse.value)
            const reading = await measureGlyphContrast(page, `.ss-row.active [data-testid="${row.text}"]`, { within: '.ss-row.active .ss-row-title' })
            const rightPct = (reading.glyphRight - titleBox.rowLeft) / titleBox.rowWidth
            expect(reading.pureGlyphs, `${row.kind} 行 ${state.id}：字形像素要占到量`).toBeGreaterThan(50)
            expect(reading.coreGlyphs, `${row.kind} 行 ${state.id}：核心像素（笔画被字形几乎完全盖住的）要有足够多，纯字色与合成模型的自检靠它们`).toBeGreaterThan(20)
            // 自检：加色的合成模型（纯字色 + 各层加色，夹到 255）与浏览器实际合成出来的像素对得上。差得大说明读数不可信，不是产品问题。
            expect(reading.modelDeviation, `${row.kind} 行 ${state.id}：纯字色模型与实际像素的差（中位数，色阶）`).toBeLessThanOrEqual(12)
            expect(titleBox.right - reading.glyphRight, `${row.kind} 行 ${state.id}：量到的字形要到省略号跟前（右缘距标题行右缘 ≤ 40 px）`).toBeLessThanOrEqual(40)
            const cell = {
              star,
              state: state.id,
              text: row.text,
              pulse: pulse.id,
              pulseValue: pulse.value,
              pureRatio: Number(reading.pureRatio.toFixed(3)),
              ratio: Number(reading.ratio.toFixed(3)),
              coreRatio: Number(reading.coreRatio.toFixed(3)),
              legacy: Number(reading.legacyRatio.toFixed(3)),
              glyphs: reading.pureGlyphs,
              coreGlyphs: reading.coreGlyphs,
              modelDeviation: Number(reading.modelDeviation.toFixed(1)),
              textColour: reading.textColour.join('/'),
              glyphRightPct: Number((rightPct * 100).toFixed(1)),
              worst: reading.pureWorst ? `${reading.pureWorst.x},${reading.pureWorst.y} 字 ${reading.pureWorst.text.join('/')} 底 ${reading.pureWorst.background.join('/')}` : '',
            }
            cells.push(cell)
            // 每格读完立刻写进 annotation：后面的格子超时 / 失败时，已经量到的读数也在报告里。
            testInfo.annotations.push({ type: `73 读数 ${where} ${row.text} 脉动${pulse.id}`, description: JSON.stringify(cell) })
            if (pulse.assert) {
              if (reading.pureRatio < AA) {
                const rowBox = (await page.locator('.ss-row.active').boundingBox())!
                const left = Math.max(0, rowBox.x)
                const clip = { x: left, y: rowBox.y, width: Math.min(1280 - left, rowBox.width), height: rowBox.height }
                await testInfo.attach(`red-${star.toFixed(1)}-${row.kind}-${state.id}.png`, { body: await page.screenshot({ clip, animations: 'allow' }), contentType: 'image/png' })
              }
              // 断言用纯字色读数（`pureRatio`）：字的纯色 + 各层在这个位置带来的加色（夹到 255），对这个位置真实的底色算对比度，逐位置取最差——就是 WCAG 说的「字色对底色」。
              // 0.8 掩膜的读数（`ratio`）含边缘抗锯齿像素（字色与底色的混合），偏低；0.95 核心像素读数（`coreRatio`）会漏掉被加色推到饱和的像素，偏高。两个都只写进 annotation 作对照。
              expect.soft(reading.pureRatio, `${where}（脉动盒 ${pulse.value}）：${row.text} 纯字色读数最差 ${reading.pureRatio.toFixed(3)}:1（0.8 掩膜 ${reading.ratio.toFixed(3)}，核心像素 ${reading.coreRatio.toFixed(3)}），字形右缘在面板宽的 ${(rightPct * 100).toFixed(1)}%，最差点 ${cell.worst}`).toBeGreaterThanOrEqual(AA)
            }
          }
        }
      }

      const asserted = cells.filter((c) => c.pulse === 'peak')
      const lowest = asserted.reduce((a, b) => (Number(b.pureRatio) < Number(a.pureRatio) ? b : a))
      testInfo.annotations.push({ type: `73 最低读数 ${star.toFixed(1)}★（脉动盒 ${PULSE_PEAK}）`, description: JSON.stringify(lowest) })
      expect(errors).toEqual([])
    })
  })
})
