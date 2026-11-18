// 05d 号票（DEBTS D97）：离开 Initial 时按钮区与各按钮的展开推迟 150 ms——端到端计时证明。
//
// 官方（`osu.Game/Screens/Menu/ButtonSystem.cs`，@ pinned-b11b274d）：
//
//   set
//   {
//       ...
//       updateLogoState(lastState);                                            // :435，在 using 之前 ⇒ logo 不延迟
//       buttonArea.FinishTransforms(true);                                     // :439
//       using (buttonArea.BeginDelayedSequence(lastState == ButtonSystemState.Initial ? 150 : 0))   // :441
//       {
//           buttonArea.ButtonSystemState = state;                              // :443
//           foreach (var b in buttonArea.OfType<MainMenuButton>())
//               b.ButtonSystemState = state;                                   // :446
//       }
//   }
//
// `BeginDelayedSequence` 的第二参数缺省 `recursive = true`（框架 `Transformable.cs:276`），`CompositeDrawable.AddDelay`
// 把它加给整棵子树（`CompositeDrawable.cs:1284-1296`）⇒ 搁板的 `ScaleTo` 与每个按钮 `animateState()` 的
// `ResizeTo`/`FadeIn` 一起推迟，而 `IsPresent`/`HandleNonPositionalInput`（`MainMenuButton.cs:81-83`、`:296`）这类
// 属性是立即生效的。本产品照做：`MainMenu.svelte` 的 `.menu-stage` 上声明 `--mm-expand-delay: 150ms`，
// 只有「展开态」那一侧的过渡带它（CSS 过渡取变化后那一侧的样式）；`MainMenuButton.svelte` 的宽度/负边距与
// 标签不透明度、`MainMenu.svelte` 的 `.mm-band` 与 `.mm-area`（按钮区整块淡入，官方 `ButtonArea.cs:75-86` 的
// `InternalChild.FadeTo(…, 300)`，线性）都引用它。logo（`MenuLogo.svelte` 的按钮 `menu-logo`）不引用。
//
// 按钮区整块淡入（05d 第 7 条）：`.mm-area` 的 `opacity` 在展开方向 0 → 1、时长 300 ms（`--duration-fast`）、前面多 150 ms；
// 收起方向 1 → 0、300 ms、不延迟（`ButtonArea.cs:83` 的 `FadeTo(…, 300)` 两个方向相同：不延迟不等于瞬间）。线性的判据见下面用例里的
// `LINEAR_SPREAD_MS`：每个中间采样反推出的淡入起点（elapsed - opacity × 300）应当是同一个常数；收起方向对称，
// 淡出起点是 elapsed - (1 - opacity) × 300，耗时同样断言 300 ± 2g。
//
// 计时怎么量（不写死 16.7 ms，也不假设 vsync 源）：
//   - 动作在页内同步派发（`dispatchEvent`），在一次 rAF 回调里发出；以这次回调拿到的帧时间戳 `T`（`dispatchT`）为
//     零点。CSS 过渡的起点就是这一帧的样式重算（动作所在任务结束后 Svelte 在微任务里改完 DOM，随后同一帧做样式
//     重算），用的是同一条时间线，所以零点取帧时间戳而不是 `performance.now()`（后者晚于帧时间戳最多一帧，会把
//     下界白白放宽）。`performance.now()` 另外记在 `clickT` 里，只作诊断。
//   - 几何用逐帧 rAF 采样 `getBoundingClientRect()`：它同步 flush 样式与布局，读到的是这一帧回调时刻的值。
//   - 设 `g` = 本次运行实测的帧间隔（采样时间戳两两差的中位数）。
//       有 150 ms 延迟 ⇒ 第一个非零宽度出现在 `t - T > 150` 的第一帧，所以 `elapsed >= 150`（取 `150 - g` 作下界留
//       一帧的余量）；没有延迟 ⇒ 实测在动作后第 2 帧读到变化，`elapsed ≈ 2g`（计时读数见
//       `.scratch/rebuild/lane-reports-2026-10-01/05d-evidence/seg2/`）。上界取 `3g + 1`，比实测多留一帧：原先的
//       `2g + 1` 只比实测多 1 ms 左右，机器忙时掉一帧就会误报。收起方向按钮区的「不延迟」用这个上界（收起时 logo 推迟 150 ms，117 A-16）；展开时的 logo 见下一条（94）。
//   - 94：展开方向的 logo 不再用 `3g + 1`。logo 直径由共享 logo 层 JS 逐帧驱动（`logoLayer.ts` 在 rAF 里发现状态键变化才起补间，起点是那一帧），
//     点击之后要经「层的 rAF → 写直径 → 探针 rAF」才读得到首个变化，帧延迟 2–4 帧随回调先后与帧率变（本机 31 ms 帧 2–3 帧；远端 16.7 ms 帧第 4 帧 = 66.6 ms 才起步，
//     上界 3g + 1 = 51 ms 在那里基线 19/20 红）；另外远端点击之后常有一次 100–200 ms 的主线程停顿，第 2 帧就落在 133–233 ms 处，logo 与按钮落在同一帧里首次被读到，
//     帧序号与首帧时刻都分不出「推迟与否」（第一版相对量判据 `logo.elapsed < 150 - g`、`logo.n < play.n` 在远端 10/10 红）。
//     第二版判据（到按钮首次变宽那一帧 logo 已走 10%）在变异（logo 也推迟 150 ms）下 3 次只红 1 次：停顿把按钮首次变宽的那一帧推得很晚，被推迟的 logo 到那时也走了 10% 以上。
//     所以 logo「没被 150 ms 推迟」改成反推补间的起点：Easing.In 的进度 p = (已走时间 / 200)²，占位宽与缩放成正比，由采样的宽度反推「已走多久」，
//     起点 = 采样时刻 − 200 × √p；再减去「点击之后第一帧」的时刻（点击任务里的停顿不算延迟）：没被推迟的 ≈ 0–2 帧，被推迟 150 ms 的 ≈ 150，界取 75 ms。
//     第二版（起点 < 150 − g/2，不扣第一帧）在远端 10 次红 1 次（停顿 150 ms，起点 152.4）、变异 5/5 红；第三版把「第一帧」扣掉（界 75）；第三/四版在远端 10 次仍红 2 次（起点比第一帧晚 86.2 / 77.3 ms）：
//     层的起点取的是它自己读取段里的 `performance.now()`（`SharedLogo.svelte` 的 `readFrameInput`），而「第一帧」取的是 rAF 帧时间戳，两者之间隔着第一帧里的样式重算与布局（点击后菜单整页换版式，远端 80 ms 量级）。
//     第五版：「第一帧」改取探针在该帧读完几何之后的 `performance.now()`（`Sample.pn`），帧内的工作量两边抵掉；界取 0.6 × 150 = 90（被推迟的 ≈ 150，没被推迟的 ≈ 0）。
//   - 仪器自检：`3g < 150` ms（帧间隔小于 50 ms）才在 150 ms 的窗口里采得到至少 3 帧；否则直接报「仪器分辨不了」，
//     不给假绿。本机 `--gpu` 下 rAF 约 31 ms（RDP 会话 32 Hz，见 CLAUDE.md），16.7 ms 只是 SwiftShader 下的值。
//     收起方向的自检与上界（`3g + 1 < 150 - g`）不动。
//   - 读数（g、elapsed、各元素第一帧）写进 annotations，`--reporter=line,json` 可逐次读。
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { readScreenUnit } from './helpers/screenUnit117'

// 50h：本文件量按钮区与各按钮的版式（宽度落到 160），开机即关菜单视差，屏幕坐标 = 版式坐标（理由见 `parallaxOffAtBoot`）。
test.use({ storageState: parallaxOffAtBoot })

/** 官方 `ButtonSystem.cs:441`，逐字的毫秒数。 */
const OFFICIAL_INITIAL_DELAY_MS = 150

interface Rect {
  readonly w: number
  readonly h: number
}

interface Sample {
  readonly t: number
  /** 这一帧采样读完之后的 `performance.now()`（与帧时间戳同一条时间线）：帧里的工作（样式重算、布局）做完的时刻，94 用它当「第一帧」的参照。 */
  readonly pn: number
  readonly play: Rect
  readonly settings: Rect
  readonly logo: Rect
  readonly band: Rect
  /** `.mm-area`（按钮区整块）的计算不透明度。 */
  readonly area: number
}

interface Probe {
  /** 派发动作那次 rAF 回调的帧时间戳（零点）。 */
  readonly dispatchT: number
  /** 动作的捕获阶段监听里读到的 `performance.now()`，只作诊断。 */
  readonly clickT: number
  readonly samples: readonly Sample[]
}

declare global {
  interface Window {
    __ow05dProbe?: { dispatchT: number; clickT: number; samples: Sample[]; raf: number | undefined }
  }
}

/**
 * 逐帧采样 + 在画面停稳（连续 6 帧几何完全不变）之后的下一次 rAF 回调里派发一次动作。
 * `action = 'click'`：在 logo 上派发 pointerdown / pointerup / click；`'escape'`：在当前焦点元素上派发 keydown Escape。
 */
async function startProbe(page: Page, action: 'click' | 'escape'): Promise<void> {
  await page.evaluate((kind) => {
    const rect = (el: Element): Rect => {
      const r = el.getBoundingClientRect()
      return { w: r.width, h: r.height }
    }
    const must = (sel: string): Element => {
      const el = document.querySelector(sel)
      if (!el) throw new Error(`05d 探针：找不到 ${sel}`)
      return el
    }
    const read = (): Omit<Sample, 't' | 'pn'> => ({
      play: rect(must('[data-testid="menu-button-play"]')),
      settings: rect(must('[data-testid="menu-button-settings"]')),
      // 223：看得见的 logo 尺寸是按钮带变换的盒子；`.menu-logo-wrap` 在动画途中是布局基准，不跟着变。
      logo: rect(must('[data-testid="menu-logo"]')),
      band: rect(must('.mm-band')),
      area: Number(getComputedStyle(must('.mm-area')).opacity),
    })
    const same = (a: Omit<Sample, 't' | 'pn'>, b: Omit<Sample, 't' | 'pn'>): boolean =>
      a.play.w === b.play.w &&
      a.settings.w === b.settings.w &&
      a.logo.w === b.logo.w &&
      a.logo.h === b.logo.h &&
      a.band.h === b.band.h &&
      a.area === b.area

    const probe = { dispatchT: Number.NaN, clickT: Number.NaN, samples: [] as Sample[], raf: undefined as number | undefined }
    window.__ow05dProbe = probe

    let stable = 0
    let fired = false
    let last = read()
    const step = (t: number): void => {
      const now = read()
      stable = same(now, last) ? stable + 1 : 0
      last = now
      probe.samples.push({ t, pn: performance.now(), ...now })
      if (!fired && stable >= 6) {
        // 同一次回调里先采样、再派发：这一帧的采样是动作之前的基线，动作之后的第一个采样在下一帧。
        fired = true
        probe.dispatchT = t
        if (kind === 'click') {
          const logo = must('[data-testid="menu-logo"]')
          window.addEventListener('pointerdown', () => (probe.clickT = performance.now()), { capture: true, once: true })
          logo.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
          logo.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }))
          ;(logo as HTMLElement).click()
        } else {
          const target = document.activeElement ?? window
          window.addEventListener('keydown', () => (probe.clickT = performance.now()), { capture: true, once: true })
          target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        }
      }
      probe.raf = requestAnimationFrame(step)
    }
    probe.raf = requestAnimationFrame(step)
  }, action)
}

/** 等动作之后采到 `minAfter` 帧，停掉采样，取回数据。 */
async function readProbe(page: Page, minAfter: number): Promise<Probe> {
  await expect
    .poll(
      async () =>
        page.evaluate(
          ({ min }) => {
            const p = window.__ow05dProbe
            if (!p || !Number.isFinite(p.dispatchT)) return 0
            const after = p.samples.filter((s) => s.t > p.dispatchT).length
            if (after >= min && p.raf !== undefined) {
              cancelAnimationFrame(p.raf)
              p.raf = undefined
            }
            return after
          },
          { min: minAfter },
        ),
      { message: '05d 探针：动作没有发生，或动作之后没有采到足够的帧', timeout: 15000 },
    )
    .toBeGreaterThanOrEqual(minAfter)
  return page.evaluate(() => {
    const p = window.__ow05dProbe
    if (!p) throw new Error('05d 探针：没有数据')
    return { dispatchT: p.dispatchT, clickT: p.clickT, samples: p.samples }
  })
}

/** 实测帧间隔：采样时间戳两两差的中位数（偶发长帧不影响中位数）。 */
function medianFrameGap(probe: Probe): number {
  const ts = probe.samples.map((s) => s.t)
  const diffs: number[] = []
  for (let i = 1; i < ts.length; i++) {
    const d = ts[i]! - ts[i - 1]!
    if (d > 0) diffs.push(d)
  }
  if (diffs.length < 5) throw new Error(`05d 探针：帧间隔样本只有 ${diffs.length} 个，太少`)
  diffs.sort((a, b) => a - b)
  return diffs[Math.floor(diffs.length / 2)]!
}

/** 动作之前最后一个采样（基线）。 */
function baseline(probe: Probe): Sample {
  const before = probe.samples.filter((s) => s.t <= probe.dispatchT)
  if (before.length < 6) throw new Error('05d 探针：动作之前的基线帧太少')
  return before[before.length - 1]!
}

/** 动作之后第一个满足条件的采样，连同它是动作后的第几帧（1 起）与距零点的毫秒数。 */
function firstAfter(probe: Probe, pred: (s: Sample) => boolean): { n: number; elapsed: number } | undefined {
  const after = probe.samples.filter((s) => s.t > probe.dispatchT)
  const i = after.findIndex(pred)
  return i < 0 ? undefined : { n: i + 1, elapsed: after[i]!.t - probe.dispatchT }
}

/** 官方 `ButtonArea.State` 的淡入时长（`ButtonArea.cs:83`），与 `--duration-fast` 同为 300 ms。 */
const FADE_DURATION_MS = 300
/** 线性判据的容差：中间采样反推起点的最大漂移。线性读数是 0.0002 ms；把同样 10 个采样时刻代入 CSS `ease` 算出 92.8 ms、
 *  `ease-in-out` 72.6 ms、`ease-out` 51.8 ms（`.scratch/rebuild/lane-reports-2026-10-01/05d-evidence/seg2/readings/ease-spread.txt`，
 *  由同一 `seg2/` 下的 `scripts/ease-spread.tmp.mjs.txt` 算），25 ms 夹在两者之间。 */
const LINEAR_SPREAD_MS = 25

/** 动作之后、不透明度严格在 (0, 1) 之间的采样，及其反推出的淡入（`in`：进度 = 不透明度）或淡出（`out`：进度 = 1 - 不透明度）
 *  起点（零点起算的毫秒）。线性过渡时，同一次淡入/淡出里每个采样反推出的起点相同。 */
function partialAreaSamples(probe: Probe, direction: 'in' | 'out'): { elapsed: number; opacity: number; impliedStart: number }[] {
  return probe.samples
    .filter((s) => s.t > probe.dispatchT && s.area > 0 && s.area < 1)
    .map((s) => {
      const elapsed = s.t - probe.dispatchT
      const progress = direction === 'in' ? s.area : 1 - s.area
      return { elapsed, opacity: s.area, impliedStart: elapsed - progress * FADE_DURATION_MS }
    })
}

function note(name: string, value: unknown): void {
  test.info().annotations.push({ type: `05d-${name}`, description: JSON.stringify(value) })
}

test('从 Initial 点击 logo：按钮区与各按钮的展开推迟 150 ms，logo 不推迟（官方 BeginDelayedSequence(150)）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  await startProbe(page, 'click')
  const probe = await readProbe(page, 20)
  const g = medianFrameGap(probe)
  const base = baseline(probe)
  // 基线：按钮宽 0、搁板收平、logo 原尺寸（否则「第一个变化」没有意义）。
  expect(base.play.w).toBe(0)
  expect(base.settings.w).toBe(0)
  expect(base.band.h).toBe(0)
  expect(base.logo.w).toBe(base.logo.h)
  // 仪器自检：150 ms 的窗口里至少采得到 3 帧（94：logo 判据是相对量，见文件头）。
  expect(3 * g, `帧间隔 ${g.toFixed(1)} ms 太大，分辨不了 150 ms 的延迟`).toBeLessThan(OFFICIAL_INITIAL_DELAY_MS)

  const play = firstAfter(probe, (s) => s.play.w > 0)
  const settings = firstAfter(probe, (s) => s.settings.w > 0)
  const band = firstAfter(probe, (s) => s.band.h > 0)
  const logo = firstAfter(probe, (s) => s.logo.w !== base.logo.w)
  note('expand', { g, play, settings, band, logo, clickToDispatch: probe.dispatchT - probe.clickT })
  expect(play, '点击之后「开始游玩」按钮的宽度一直没有变化').toBeDefined()
  expect(settings, '点击之后「设置」按钮的宽度一直没有变化').toBeDefined()
  expect(band, '点击之后搁板一直没有长出').toBeDefined()
  expect(logo, '点击之后 logo 一直没有收缩').toBeDefined()

  // 150 ms 的延迟：下界 150 - g（留一帧余量）。没有延迟时 elapsed ≈ 2g（动作后第 2 帧，见文件头）。
  expect(play!.elapsed, `从点击到「开始游玩」开始变宽 ${play!.elapsed.toFixed(1)} ms（g=${g.toFixed(1)} ms）`).toBeGreaterThanOrEqual(
    OFFICIAL_INITIAL_DELAY_MS - g,
  )
  // 上界只拦「延迟被写成了几百毫秒」：190 ms 处 OutExpo 已 ≈ 71 px。
  // 94：远端点击后常有 100–500 ms 的主线程停顿（实测第一次变宽落在 466.7 / 533.2 ms），停顿不是延迟；先从 elapsed 里扣掉「超过两帧的那部分帧间隔」（Σ max(0, 帧间隔 − 2g)）再比 450。
  const afterTimes = probe.samples.filter((s) => s.t > probe.dispatchT).map((s) => s.t)
  const stallExcess = afterTimes.slice(0, play!.n).reduce((sum, t, i) => sum + Math.max(0, t - (i === 0 ? probe.dispatchT : afterTimes[i - 1]!) - 2 * g), 0)
  note('expand-stall', { stallExcess, firstFrameElapsed: afterTimes[0]! - probe.dispatchT })
  expect(play!.elapsed - stallExcess, `从点击到「开始游玩」开始变宽 ${play!.elapsed.toFixed(1)} ms（扣掉停顿 ${stallExcess.toFixed(1)} ms），超出 450 ms 上界`).toBeLessThanOrEqual(450)

  // 「一起」：设置按钮与搁板同一个延迟窗口（相差不超过 1 帧）。
  expect(Math.abs(settings!.n - play!.n), '两个按钮应当同一帧开始变宽').toBeLessThanOrEqual(1)
  expect(Math.abs(band!.n - play!.n), '搁板应当与按钮同一帧开始长出').toBeLessThanOrEqual(1)
  expect(band!.elapsed, `搁板 ${band!.elapsed.toFixed(1)} ms 开始长出，应当同样晚于 150 - g`).toBeGreaterThanOrEqual(
    OFFICIAL_INITIAL_DELAY_MS - g,
  )

  // logo 不延迟（官方 `ButtonSystem.cs:435` 的 `updateLogoState` 在 `BeginDelayedSequence` 之前，`:441` 只有 lastState == Initial 的按钮区才延迟 150 ms，`:493` 的 `logo.ScaleTo(0.5, 200, In)`）。
  // 94：判据是补间的「起点」，不是帧序号或首帧时刻（见文件头）。远端点击之后有一次 100–200 ms 的主线程停顿（第 2 帧就在 133–233 ms 处），logo 与按钮落在同一帧里首次被读到，
  // 序号与首帧时刻都分不出来；但 logo 的补间是 Easing.In（p = (已走时间 / 200)²）从缩放 1 到 0.5，占位宽与缩放成正比，所以每个中间采样都能反推「它已经走了多久」：
  // 起点 = 采样时刻 − 200 × √p，p = (基线宽 − 当前宽) / (0.5 × 基线宽)。没被推迟的 logo 起点在点击后的头几帧里（≤ 3 帧）；被推迟 150 ms 的 logo 起点 ≥ 150。
  // 取第一个进度在 5%–98% 的采样（进度太小反推放大噪声）；第一个变化的采样已经 ≥ 98%（停顿吞掉了整段补间）时只能给上界：起点 ≤ 采样时刻 − 200。
  const afterSamples = probe.samples.filter((s) => s.t > probe.dispatchT)
  const logoProgress = (w: number): number => (base.logo.w - w) / (0.5 * base.logo.w)
  const progressed = afterSamples.find((s) => logoProgress(s.logo.w) >= 0.05)
  expect(progressed, 'logo 展开之后应当收缩').toBeDefined()
  const pAt = logoProgress(progressed!.logo.w)
  const progressedElapsed = progressed!.t - probe.dispatchT
  const logoStartMs = pAt < 0.98 ? progressedElapsed - 200 * Math.sqrt(pAt) : progressedElapsed - 200
  // 起点比的是「点击之后第一帧」而不是点击本身：点击的任务里有 0–500 ms 的停顿（上面的 `expand-stall`），层的 rAF 要等停顿之后的第一帧才发现状态键变了、补间才起步，
  // 没被推迟的 logo 起点 ≈ 那一帧（第二版用「起点 < 150 − g/2」在远端 1/10 红：停顿 150 ms，起点 152.4）；被推迟 150 ms 的 logo 起点 ≈ 那一帧 + 150（变异读数 176.7 / 187.7 / 202.0 / 185.2 / 180.4，第一帧 26–52 ms）。
  // 读到的宽度可能是上一帧层写下的（探针的 rAF 先于层的 rAF 时晚一帧），所以界取 150 的一半：没被推迟的最多 2 帧（本机 62 ms），被推迟的 ≈ 150。
  const firstFrameElapsed = afterSamples[0]!.pn - probe.dispatchT
  const logoStartRel = logoStartMs - firstFrameElapsed
  const logoStartBound = OFFICIAL_INITIAL_DELAY_MS * 0.6
  note('expand-logo-start', { logoStartMs, firstFrameElapsed, logoStartRel, bound: logoStartBound, progress: pAt, sampleElapsed: progressedElapsed, logoN: logo!.n, playN: play!.n, playElapsed: play!.elapsed })
  expect(
    logoStartRel,
    `logo 补间的起点在点击后第一帧（${firstFrameElapsed.toFixed(1)} ms）之后 ${logoStartRel.toFixed(1)} ms（起点 ${logoStartMs.toFixed(1)} ms；第一个进度 ${(pAt * 100).toFixed(0)}% 的采样在 ${progressedElapsed.toFixed(1)} ms）：不应受 150 ms 影响，应小于 ${logoStartBound} ms`,
  ).toBeLessThan(logoStartBound)

  // 05d 第 7 条：按钮区整块淡入（官方 `ButtonArea.cs:75-86` 的 `InternalChild.FadeTo(1, 300)`，线性），延迟同 150 ms。
  expect(base.area, '基线：按钮区整块应当是全透明（官方 InternalChild.Alpha = 0，ButtonArea.cs:37）').toBe(0)
  const area = firstAfter(probe, (s) => s.area > 0)
  note('expand-area', { g, area, partial: partialAreaSamples(probe, 'in') })
  expect(area, '点击之后按钮区整块一直没有开始淡入').toBeDefined()
  expect(area!.elapsed, `按钮区 ${area!.elapsed.toFixed(1)} ms 开始淡入，应当同样晚于 150 - g（延迟同 --mm-expand-delay）`).toBeGreaterThanOrEqual(
    OFFICIAL_INITIAL_DELAY_MS - g,
  )
  expect(Math.abs(area!.n - play!.n), '按钮区淡入应当与按钮同一帧起步').toBeLessThanOrEqual(1)
  // 淡到 1，且用了 300 ms（`--duration-fast`）：第一个 area > 0 的采样与第一个 area === 1 的采样都量化到帧，
  // 所以两者之差落在 300 ± g 内；断言取 300 ± 2g（留一帧余量）。
  const areaFull = firstAfter(probe, (s) => s.area >= 1)
  expect(areaFull, '按钮区整块一直没有淡到 1').toBeDefined()
  const areaSpan = areaFull!.elapsed - area!.elapsed
  note('expand-area-span', { areaSpan, areaStartElapsed: area!.elapsed, areaFullElapsed: areaFull!.elapsed })
  // 94：两个端点各自量化到「这一帧与上一帧的间隔」，帧间隔平稳时它们 ≤ g，所以容差取 2g；远端点击后的长帧（读数 400 / 516.7 / 683.3 ms）会把端点各推迟一个长帧，
  // 容差取 max(2g, 两个端点所在帧各自的间隔之和)——只放过「端点落在长帧上」的量化，曲线形状仍由下面的线性判据（每个中间采样反推起点一致）守着。
  const afterT = probe.samples.filter((s) => s.t > probe.dispatchT).map((s) => s.t)
  const gapAt = (n: number): number => afterT[n - 1]! - (n >= 2 ? afterT[n - 2]! : probe.dispatchT)
  const spanTol = Math.max(2 * g, gapAt(area!.n) + gapAt(areaFull!.n))
  note('expand-area-span-tol', { spanTol, gapStart: gapAt(area!.n), gapFull: gapAt(areaFull!.n) })
  expect(areaSpan, `按钮区淡入耗时 ${areaSpan.toFixed(1)} ms，应约 300 ms（官方 FadeTo(…, 300)；容差 ${spanTol.toFixed(1)}）`).toBeGreaterThanOrEqual(FADE_DURATION_MS - spanTol)
  expect(areaSpan, `按钮区淡入耗时 ${areaSpan.toFixed(1)} ms，应约 300 ms（官方 FadeTo(…, 300)；容差 ${spanTol.toFixed(1)}）`).toBeLessThanOrEqual(FADE_DURATION_MS + spanTol)
  // 线性（官方默认 Easing.None）：每个中间采样反推出的「起点」 = elapsed - opacity * 300 应当是同一个常数；
  // 换成 `ease` 之类的曲线，反推起点会随进度大幅漂移（见 `LINEAR_SPREAD_MS` 的注释；读数在 `05d-expand-area` annotation 的 partial 里）。
  const starts = partialAreaSamples(probe, 'in').map((p) => p.impliedStart)
  // 94：淡入窗口里的最大帧间隔决定采得到几个中间值（300 ms 的窗口 / 最大帧间隔 − 1，至多 3 个）；远端点击后的长帧会让它只剩 1–2 个，此时线性判据（≥ 2 个才有「漂移」）退化，
  // 记进 annotation `expand-area-linear`，不把仪器采不到当成产品的错。
  const fadeGaps = afterT.slice(area!.n - 1, areaFull!.n).map((t, i, all) => (i === 0 ? gapAt(area!.n) : t - all[i - 1]!))
  const needPartial = Math.max(1, Math.min(3, Math.floor(FADE_DURATION_MS / Math.max(...fadeGaps)) - 1))
  expect(starts.length, `淡入过程里应当采到几个中间值（窗口里最大帧间隔 ${Math.max(...fadeGaps).toFixed(1)} ms，至少 ${needPartial} 个）`).toBeGreaterThanOrEqual(needPartial)
  const spread = starts.length >= 2 ? Math.max(...starts) - Math.min(...starts) : 0
  note('expand-area-linear', { spread, min: Math.min(...starts), max: Math.max(...starts) })
  expect(spread, `按钮区淡入反推起点的漂移 ${spread.toFixed(1)} ms，线性应当接近 0`).toBeLessThanOrEqual(LINEAR_SPREAD_MS)

  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  expect(errors).toEqual([])
})

test('从 TopLevel 收起（Esc）：按钮区与各按钮立即开始，不延迟（官方 lastState != Initial 时延迟 0）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })

  // 真实展开并等它落稳（含 05d 的 150 ms 延迟）：宽度到 160（原始宽，`MainMenuButton.cs:74`）；117（A-01）起是 160 个屏幕单位。
  const u = await readScreenUnit(page)
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  // 05e（D308）：按钮行左移后「开始游玩」会落在点击 logo 时指针停的地方，悬停放大到 240；本条量的是不悬停的 160，所以把指针移开。
  await page.mouse.move(5, 5)
  await expect
    .poll(async () => (await page.getByTestId('menu-button-play').boundingBox())?.width ?? 0, { message: '展开没有落到 160u' })
    .toBeCloseTo(160 * u, 2)

  await startProbe(page, 'escape')
  // 20 帧（本机约 625 ms）：收起的淡出要 300 ms，加上起步的 1~2 帧，原来的 12 帧（约 375 ms）到 0 太紧。
  const probe = await readProbe(page, 20)
  const g = medianFrameGap(probe)
  const base = baseline(probe)
  expect(base.play.w).toBeCloseTo(160 * u, 2)
  expect(base.settings.w).toBeCloseTo(160 * u, 2)
  expect(base.band.h).toBeCloseTo(100 * u, 1)
  expect(3 * g + 1, `帧间隔 ${g.toFixed(1)} ms 太大，分辨不了 150 ms 的延迟`).toBeLessThan(OFFICIAL_INITIAL_DELAY_MS - g)

  const play = firstAfter(probe, (s) => s.play.w < base.play.w)
  const settings = firstAfter(probe, (s) => s.settings.w < base.settings.w)
  const band = firstAfter(probe, (s) => s.band.h < base.band.h)
  const logo = firstAfter(probe, (s) => s.logo.w !== base.logo.w)
  note('collapse', { g, play, settings, band, logo, clickToDispatch: probe.dispatchT - probe.clickT })
  expect(play, '按下 Esc 之后「开始游玩」按钮的宽度一直没有变化').toBeDefined()
  expect(settings, '按下 Esc 之后「设置」按钮的宽度一直没有变化').toBeDefined()
  expect(band, '按下 Esc 之后搁板一直没有收').toBeDefined()
  expect(logo, '按下 Esc 之后 logo 一直没有放大').toBeDefined()

  // 无延迟：样式在按下 Esc 的任务里就切换，动作后第 2 帧就该看到变化；上界 3g + 1 多留一帧（见文件头），仍小于 150 - g。
  const bound = 3 * g + 1
  expect(play!.elapsed, `从按下 Esc 到「开始游玩」开始变窄 ${play!.elapsed.toFixed(1)} ms（g=${g.toFixed(1)} ms）`).toBeLessThanOrEqual(bound)
  expect(settings!.elapsed, `从按下 Esc 到「设置」开始变窄 ${settings!.elapsed.toFixed(1)} ms`).toBeLessThanOrEqual(bound)
  expect(band!.elapsed, `从按下 Esc 到搁板开始收 ${band!.elapsed.toFixed(1)} ms`).toBeLessThanOrEqual(bound)
  // 117（A-16）：logo 回屏心推迟 `buttonArea.Alpha × 150` ms（`ButtonSystem.cs:464-474` 的 `Scheduler.AddDelayed`；TopLevel 时 Alpha = 1），
  // 与按钮区「不延迟」不同——此前这里断言 logo 也立即起步，与官方不符。下界留一帧，上界同展开那条的 150 ms 延迟 + 3g + 1。
  expect(logo!.elapsed, `从按下 Esc 到 logo 开始放大 ${logo!.elapsed.toFixed(1)} ms，应推迟 150 ms`).toBeGreaterThanOrEqual(OFFICIAL_INITIAL_DELAY_MS - g)
  expect(logo!.elapsed, `从按下 Esc 到 logo 开始放大 ${logo!.elapsed.toFixed(1)} ms`).toBeLessThanOrEqual(OFFICIAL_INITIAL_DELAY_MS + bound)

  // 05d 第 7 条（收起方向）：按钮区整块 1 → 0，不延迟（官方 lastState == TopLevel 时 BeginDelayedSequence(0)），
  // 但时长与展开一样是 300 ms 线性（`ButtonArea.cs:83` 的 `FadeTo(…, 300)` 两个方向相同）——「不延迟」不等于「瞬间」，
  // 所以下面除了起步，还断言淡出耗时与线性，与展开那一条对称。
  expect(base.area, '基线：展开稳定后按钮区整块应当是 1').toBe(1)
  const area = firstAfter(probe, (s) => s.area < 1)
  note('collapse-area', { g, area, partial: partialAreaSamples(probe, 'out') })
  expect(area, '按下 Esc 之后按钮区整块一直没有开始淡出').toBeDefined()
  expect(area!.elapsed, `从按下 Esc 到按钮区开始淡出 ${area!.elapsed.toFixed(1)} ms`).toBeLessThanOrEqual(bound)
  // 淡到 0，且用了 300 ms：第一个 area < 1 的采样与第一个 area <= 0 的采样都量化到帧，两者之差落在 300 ± g 内；断言取 300 ± 2g。
  const areaGone = firstAfter(probe, (s) => s.area <= 0)
  expect(areaGone, '按钮区整块一直没有淡到 0').toBeDefined()
  const areaSpan = areaGone!.elapsed - area!.elapsed
  note('collapse-area-span', { areaSpan, areaStartElapsed: area!.elapsed, areaGoneElapsed: areaGone!.elapsed })
  expect(areaSpan, `按钮区淡出耗时 ${areaSpan.toFixed(1)} ms，应约 300 ms（官方 FadeTo(…, 300)，两个方向相同）`).toBeGreaterThanOrEqual(
    FADE_DURATION_MS - 2 * g,
  )
  expect(areaSpan, `按钮区淡出耗时 ${areaSpan.toFixed(1)} ms，应约 300 ms（官方 FadeTo(…, 300)，两个方向相同）`).toBeLessThanOrEqual(
    FADE_DURATION_MS + 2 * g,
  )
  // 线性：每个中间采样反推出的淡出起点 = elapsed - (1 - opacity) * 300 应当是同一个常数（判据同展开那一条）。
  const outStarts = partialAreaSamples(probe, 'out').map((p) => p.impliedStart)
  expect(outStarts.length, '淡出过程里应当采到几个中间值').toBeGreaterThanOrEqual(3)
  const outSpread = Math.max(...outStarts) - Math.min(...outStarts)
  note('collapse-area-linear', { spread: outSpread, min: Math.min(...outStarts), max: Math.max(...outStarts) })
  expect(outSpread, `按钮区淡出反推起点的漂移 ${outSpread.toFixed(1)} ms，线性应当接近 0`).toBeLessThanOrEqual(LINEAR_SPREAD_MS)

  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  expect(errors).toEqual([])
})
