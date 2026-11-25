// 120：选歌页 UI/UX 自查（`.scratch/rebuild/audit-2026-11-16/findings.md` B-01…B-13）的修复验收。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）逐条出处写在每个用例的标题与注释里。期望值由本文件按官方常数独立写出（不 import 产品的 `src/screens/*`）。
// 动效一律用页内 rAF 逐帧采样（rAF 帧时刻 + 计算样式），「动作之后的帧」按事件到达时已采了几帧（`markIndex`，195）来划，不拿 `timeStamp` 与帧时刻比大小；归一化后与官方缓动的闭式比；
// 不靠挂钟、不靠全屏截图。帧间隔取本次运行实测（本机 RDP 约 31 ms、远端约 16.7 ms，见 `tools/local/README.md`）。
// 设了 `OW_ARTIFACT_DIR`（远端门禁）时，把每条动效的采样与元件级截图写进去，供报告引用。
import { test, expect, type Locator, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openLibrary, oszOf, setByKey } from './helpers/songSelect43m'
import { clickAtRest, dismissNotifications, quiet } from './helpers/songSelect43v'
import { difficultyRow, setPanel } from './helpers/songSelect43o'
import { useRealLoaderClock } from './helpers/navigation'
import { armFrameStall } from './helpers/frameStall'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(120_000)

const ASH = setByKey('Ash')
const BIRCH = setByKey('Birch')
const CEDAR = setByKey('Cedar')

const outQuint = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 5
const inQuad = (t: number): number => Math.min(1, Math.max(0, t)) ** 2

// ---- 证据 -------------------------------------------------------------------------------------------------------------

const ART = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '120') : null
function artifact(name: string, data: unknown): void {
  test.info().annotations.push({ type: `120:${name}`, description: JSON.stringify(data).slice(0, 4000) })
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  writeFileSync(join(ART, `${name}.json`), JSON.stringify(data, null, 1))
}
async function shot(page: Page, name: string, selector: string): Promise<void> {
  if (!ART) return
  mkdirSync(ART, { recursive: true })
  const loc = page.locator(selector).first()
  if ((await loc.count()) === 0) return
  await loc.screenshot({ path: join(ART, `${name}.png`) }).catch(() => undefined)
}

// ---- 逐帧采样器 -------------------------------------------------------------------------------------------------------

interface Rec<V> {
  t: number
  v: V
}
interface Sampled<V> {
  rec: Rec<V>[]
  /** 第一条匹配的输入事件的 `timeStamp`（与 `performance.now()` 同一时基）；没有则为 null。只用来算「动作之后多少毫秒」的读数，不用来划「动作之后的帧」。 */
  mark: number | null
  /**
   * 事件到达那一刻 `rec` 已有的条数 = 事件之后第一条采样的下标；没有事件则为 null。
   * 195：输入在一帧开始（rAF 回调的 `ts`）之后、同一帧的 rAF 回调之前到达时，那一帧的 `ts` 小于事件的 `timeStamp`，可是它采到的已经是事件处理之后的状态
   * （退场动画在这一帧里已经存在）。按 `r.t > mark` 划「动作之后」会把这一帧滤掉；`rec.slice(markIndex)` 与帧落在事件的哪一侧无关。
   */
  markIndex: number | null
}

/** 动作之后的采样（按帧序号划，见 `Sampled.markIndex`）。 */
function framesAfter<V>(s: Sampled<V>): Rec<V>[] {
  return s.markIndex === null ? [] : s.rec.slice(s.markIndex)
}

/**
 * 195：设 `OW_INPUT_MID_FRAME=1`，被观察的那一下输入改由页内在**一帧的 rAF 回调开头、采样器记这一帧之前**派发（pointerdown + click / keydown），
 * 造出「输入在帧开始之后、同一帧的 rAF 回调之前到达」的相位：这一帧的 `ts` 小于事件 `timeStamp`，却已经采到事件处理之后的状态。没设走真实输入。
 * 通过的判据在开关打开时也要通过；按 `r.t > mark` 划帧的旧判据在这个相位上必红。
 */
const MID_FRAME = process.env.OW_INPUT_MID_FRAME === '1'

type SamplerWindow = { __s120: { pre: Array<() => void> } }

/** 点一个元素：缺省走真实点击；`OW_INPUT_MID_FRAME=1` 时在下一帧的 rAF 回调开头派发（见上）。 */
async function clickObserved(page: Page, target: Locator, midFrame: boolean = MID_FRAME): Promise<void> {
  if (!midFrame) {
    await target.click()
    return
  }
  await target.evaluate((el) => {
    ;(window as unknown as SamplerWindow).__s120.pre.push(() => {
      const opts = { bubbles: true, composed: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true }
      el.dispatchEvent(new PointerEvent('pointerdown', opts))
      el.dispatchEvent(new PointerEvent('pointerup', opts))
      ;(el as HTMLElement).click()
    })
  })
  await page.waitForFunction(() => (window as unknown as SamplerWindow).__s120.pre.length === 0)
}

/** 按一个键：缺省走真实按键；`OW_INPUT_MID_FRAME=1` 时在下一帧的 rAF 回调开头派发 keydown。 */
async function pressObserved(page: Page, key: string): Promise<void> {
  if (!MID_FRAME) {
    await page.keyboard.press(key)
    return
  }
  await page.evaluate((k) => {
    ;(window as unknown as SamplerWindow).__s120.pre.push(() => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, composed: true, cancelable: true })))
  }, key)
  await page.waitForFunction(() => (window as unknown as SamplerWindow).__s120.pre.length === 0)
}

/** 装采样器：每帧调一次 `probe`（页内函数的源码），并在 `markOn` 这类输入事件第一次发生时记下它的 timeStamp。 */
async function startSampler(page: Page, probe: string, markOn: string | null = null): Promise<void> {
  // 183：设了 OW_FRAME_STALL_MS 时，动作之后第 2 帧起占住主线程一次（没设什么都不做），见 helpers/frameStall.ts。
  await armFrameStall(page, markOn ? { on: [markOn] } : {})
  await page.evaluate(
    ([src, markType]) => {
      const w = window as unknown as Record<string, unknown>
      const fn = new Function(`return (${src})`)() as () => unknown
      const state = { rec: [] as Array<{ t: number; v: unknown }>, running: true, mark: null as number | null, markIndex: null as number | null, pre: [] as Array<() => void> }
      w.__s120 = state
      if (markType) {
        window.addEventListener(
          markType,
          (e) => {
            if (state.mark === null) {
              state.mark = e.timeStamp
              state.markIndex = state.rec.length
            }
          },
          { capture: true },
        )
      }
      // 时间戳取 rAF 回调的参数（= 这一帧的 `document.timeline` 时刻，CSS / WAAPI 动画按它取样），不取回调里的 `performance.now()`：
      // 主线程有长任务时（远端 c-ux-select-green-2 的 B-03：一帧 64 ms、再一帧 329 ms）后者会比动画实际取样的时刻晚几十毫秒，拟合误差被冤枉放大。
      const sample = (ts: number): void => {
        state.rec.push({ t: ts, v: fn() })
        requestAnimationFrame(loop)
      }
      const loop = (ts: number): void => {
        if (!state.running) return
        // `OW_INPUT_MID_FRAME`：登记的动作在这一帧采样之前派发（`pre` 平时是空的）；派发完把这一帧的采样推迟 50 ms（别的帧照常走），
        // 让事件之后的微任务、定时器和下一帧里才起播的动画都先落定：真实输入里「帧起点（`ts`）→ 输入事件及其后续 → 这一帧的 rAF 回调」就是这个次序，
        // 采到的那一帧 `ts` 比事件 `timeStamp` 早、状态却已经是事件之后的。派发前先等到「现在」晚于 `ts`：
        // 本机 RDP 下 rAF 的 `ts` 可以比 `performance.now()` 还靠后（预测的帧时刻），不等的话事件 `timeStamp` 反而小于 `ts`，造不出要的相位。
        if (state.pre.length > 0) {
          while (performance.now() < ts + 2) {
            /* 等 */
          }
          for (const act of state.pre.splice(0)) act()
          setTimeout(() => sample(ts), 50)
          return
        }
        sample(ts)
      }
      state.rec.push({ t: performance.now(), v: fn() })
      requestAnimationFrame(loop)
    },
    [probe, markOn] as const,
  )
}

async function stopSampler<V>(page: Page): Promise<Sampled<V>> {
  return page.evaluate(() => {
    const s = (window as unknown as { __s120: { rec: Array<{ t: number; v: unknown }>; running: boolean; mark: number | null; markIndex: number | null } }).__s120
    s.running = false
    return { rec: s.rec, mark: s.mark, markIndex: s.markIndex }
  }) as Promise<Sampled<V>>
}

/** 本次运行实测的帧间隔中位数（ms）。 */
function frameMedian(rec: Rec<unknown>[]): number {
  const d = rec.slice(1).map((r, i) => r.t - rec[i]!.t).sort((a, b) => a - b)
  return d.length ? d[Math.floor(d.length / 2)]! : 16.7
}

function frameStats(rec: Rec<unknown>[]): { p50: number; p95: number; max: number; over25: number } {
  const d = rec.slice(1).map((r, i) => r.t - rec[i]!.t).sort((a, b) => a - b)
  if (d.length === 0) return { p50: 0, p95: 0, max: 0, over25: 0 }
  return { p50: +d[Math.floor(d.length / 2)]!.toFixed(1), p95: +d[Math.floor(d.length * 0.95)]!.toFixed(1), max: +d[d.length - 1]!.toFixed(1), over25: d.filter((x) => x > 25).length }
}

/**
 * 归一化曲线误差：样本 (t, value) 相对 [from → to] 的进度，与 `ease((t − t0) / duration)` 比，返回最大绝对差。
 * t0 是动画起点：下界由调用方给（= 元素第一次被采到的那一帧减一帧），上界 = 第一次采到之后的第 3 个渲染帧，按帧数不按毫秒。
 * 起播要等几帧：Svelte 的过渡先挂一个 0 时长的占位动画、它结束（下一帧）才建真正的动画，后者再在下一次绘制时定 `startTime`；
 * 元素因此在初值上停两到三帧，主线程有长帧时这几帧就长（远端 c-ux-select-frames-after `B02-switch-set.json`：出现于 13 ms，
 * 13 → 63 ms 一个 50 ms 的长帧，约 97 ms 起播；`B05-to-ranking.json`：出现于 4 ms，约 70 ms 起播，都是第三帧之内）。起播之后与闭式曲线逐帧吻合。
 * 起播的帧数是框架与浏览器的调度，曲线形状（缓动、时长）才是官方要对照的；起播延迟另记在返回值里（`startDelay`，毫秒）。
 */
function curveError(samples: Array<{ t: number; value: number }>, from: number, to: number, duration: number, ease: (t: number) => number, t0Low: number, frame: number, t0Cap?: number): { err: number; t0: number; startDelay: number } {
  const sorted = [...samples].sort((a, b) => a.t - b.t)
  // t0 的上界：默认是第 4 个样本（其余用例的起点都在前三个样本之内）。B-05 传 `t0Cap`（第一个离开起点值的样本）：起播晚两帧就放不下默认上界，
  // 而起播的延迟不属于曲线的形状；起点不晚于第一个动过的样本。
  const t0High = Math.max(t0Low + frame, t0Cap ?? sorted[Math.min(3, sorted.length - 1)]?.t ?? t0Low + frame)
  let best = { err: Infinity, t0: t0Low }
  for (let k = 0; k <= 100; k++) {
    const t0 = t0Low + (k / 100) * (t0High - t0Low)
    let err = 0
    for (const s of samples) {
      const progress = (s.value - from) / (to - from)
      const expected = ease((s.t - t0) / duration)
      err = Math.max(err, Math.abs(progress - expected))
    }
    if (err < best.err) best = { err, t0 }
  }
  return { err: +best.err.toFixed(3), t0: best.t0, startDelay: +(best.t0 - (sorted[0]?.t ?? best.t0)).toFixed(1) }
}

/** 页内读到的一条关键帧动画的声明（`KeyframeEffect`）：回收中的行身上 Svelte 建的退场动画。 */
interface ExpiryAnimation {
  duration: number
  delay: number
  easing: string
  kf: Array<{ offset: number; opacity: number | null; transform: string | null }>
}

/** 页内读到的离场动画的声明（`KeyframeEffect`）：详情内容（`tabContentOut`）退场时的不透明度与 translate。 */
interface TabOutAnimation {
  duration: number
  delay: number
  kf: Array<{ offset: number; opacity: number | null; translate: string | null }>
}

/** 页内：元素自身到 `<body>` 的累乘不透明度（WAAPI / CSS 动画都反映在计算样式里）。 */
const EFF = `(el) => { let o = 1; for (let e = el; e && e instanceof HTMLElement; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o }`

async function settleFrames(page: Page, n: number): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count
        const step = (): void => (--left <= 0 ? resolve() : void requestAnimationFrame(step))
        requestAnimationFrame(step)
      }),
    n,
  )
}

async function u(page: Page): Promise<number> {
  return page.getByTestId('song-select').evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--ss-u')))
}

// ---- B-01 ------------------------------------------------------------------------------------------------------------

test('B-01 集合面板背景的三段黑遮罩向左斜切（官方 Shear 0.8：x′ = x − 0.8y，PanelSetBackground.cs:100-104；DrawInfo.cs:46-50 → MatrixExtensions.cs:86-91），左下角整列被盖住', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  const probe = await setPanel(page, '43m 02 Birch').first().evaluate((panel) => {
    const content = panel.querySelector<HTMLElement>('[data-testid="set-content"]')!
    const shade = panel.querySelector<HTMLElement>('.panel-bg-shade')!
    const c = content.getBoundingClientRect()
    const m = new DOMMatrix(getComputedStyle(shade).transform)
    // 遮罩左下角（本地 (0, h)）经变换后的 x，相对内容区左缘
    const h = shade.offsetHeight
    const bottomLeftX = m.transformPoint(new DOMPoint(0, h)).x
    return { contentH: c.height, skewC: m.c, bottomLeftX }
  })
  artifact('B01-shade', probe)
  await shot(page, 'B01-set-collapsed', '[data-testid="beatmap-set"]:not(.is-expanded)')
  // 官方：底边左移 0.8 × 高，遮罩的左下角落在内容区左缘之外 ⇒ 左缘整列在遮罩之内。
  expect(probe.skewC, '斜切矩阵的 c 分量 = −0.8（向左）').toBeCloseTo(-0.8, 2)
  expect(probe.bottomLeftX, '遮罩左下角在内容区左缘之左').toBeLessThan(-0.5 * probe.contentH)
})

// ---- B-02 ------------------------------------------------------------------------------------------------------------

test('B-02 换选集合：新难度行 400 ms OutQuint 淡入（Panel.cs:253），旧难度行 150 ms OutQuint 淡出 + 200 ms Out 右移 100 单位后才移除（Carousel.cs:1148-1158）', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  const unit = await u(page)
  const before = await page.locator('.ss-row').evaluateAll((rows) => rows.map((r) => ({ v: r.querySelector('[data-testid="row-version"]')?.textContent ?? '', x: r.getBoundingClientRect().x })))
  const ashX = Object.fromEntries(before.map((b) => [b.v, b.x]))
  await startSampler(
    page,
    // 回收中的行第一次被采到时，顺手读它身上退场动画的声明（时长、延迟、逐关键帧的不透明度与 transform），之后每帧只带一个标记：
    // 「淡出中途有没有帧落在里面」取决于帧落在哪（OutQuint 150 ms：不透明度 0.95 → 0.02 只占 1.5 → 82 ms，起播那一帧后面若紧跟一个 ≥ 82 ms 的长帧就一个中间帧也采不到），
    // 动画本身的声明不依赖帧时刻。
    `() => {
      const eff = ${EFF}
      return [...document.querySelectorAll('.ss-row')].map((r) => {
        const expiring = r.hasAttribute('data-panel-expiring')
        if (expiring && !r.__kf) {
          r.__kf = r.getAnimations().flatMap((a) => {
            const e = a.effect
            if (!(e instanceof KeyframeEffect)) return []
            const t = e.getComputedTiming()
            return [{ duration: t.duration, delay: t.delay, easing: e.getTiming().easing, kf: e.getKeyframes().map((k) => ({ offset: k.computedOffset, opacity: k.opacity === undefined ? null : Number(k.opacity), transform: typeof k.transform === 'string' ? k.transform : null })) }]
          })
        }
        return { v: r.querySelector('[data-testid="row-version"]')?.textContent ?? '', x: +r.getBoundingClientRect().x.toFixed(2), o: +eff(r).toFixed(4), expiring, kf: expiring && r.__kf && !r.__kfSent ? ((r.__kfSent = true), r.__kf) : undefined }
      })
    }`,
    'pointerdown',
  )
  const target = setPanel(page, '43m 02 Birch').first().getByTestId('set-title')
  const box = (await target.boundingBox())!
  if (MID_FRAME) await clickObserved(page, target)
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(900)
  const s = await stopSampler<Array<{ v: string; x: number; o: number; expiring: boolean; kf?: ExpiryAnimation[] }>>(page)
  const frame = frameMedian(s.rec)
  artifact('B02-switch-set', { frame, mark: s.mark, ashX, stats: frameStats(s.rec), rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  expect(s.mark).not.toBeNull()
  const mark = s.mark!

  // 新行（Birch-*）：第一次出现时还没满不透明，曲线贴 OutQuint 400。
  const birch = s.rec.flatMap((r) => r.v.filter((x) => x.v.startsWith('Birch-') && !x.expiring).map((x) => ({ t: r.t, value: x.o, v: x.v })))
  expect(birch.length, '新集合的难度行出现了').toBeGreaterThan(0)
  const firstBirch = birch.filter((b) => b.v === birch[0]!.v)
  const appear = firstBirch[0]!.t
  expect(firstBirch[0]!.value, `新行第一次出现时的不透明度（出现于动作后 ${(appear - mark).toFixed(0)} ms）`).toBeLessThan(0.9)
  expect(firstBirch[firstBirch.length - 1]!.value).toBeGreaterThan(0.99)
  const fadeIn = curveError(firstBirch.filter((b) => b.t - appear < 450), 0, 1, 400, outQuint, appear - frame, frame)
  artifact('B02-fadein-fit', fadeIn)
  expect(fadeIn.err, '淡入与 OutQuint 400 的最大归一化偏差').toBeLessThan(0.12)

  // 旧行（Ash-*）：动作之后仍在 DOM 里若干帧，不透明度逐帧下降、x 逐帧右移，然后移除。
  const ashAfter = framesAfter(s).flatMap((r) => r.v.filter((x) => x.v.startsWith('Ash-')).map((x) => ({ t: r.t - mark, ...x })))
  // 「旧行淡出、右移，而不是一下消失」：不数「落在淡出中途的采样帧」——OutQuint 150 ms 里不透明度处在 0.95 → 0.02 的只有起播后 1.5 → 82 ms，
  // 起播那一帧后面紧跟一个 ≥ 82 ms 的长帧（远端换集合时 50–67 ms 的帧一直有）就一个中间帧也采不到，用例因此偶发红（129 分支 12 次红 1，`旧行有处在淡出中途的帧` 收到 0），
  // 红的时候产品并没有错。改读回收中的行身上退场动画的声明（第一次被采到时读下来的关键帧）：它不依赖帧落在哪，淡出与右移两条曲线都逐关键帧与官方闭式比。
  const expiryAnimations = (version: string): ExpiryAnimation[] => s.rec.flatMap((r) => r.v.filter((x) => x.v === version && x.kf !== undefined).flatMap((x) => x.kf!))
  const dxOf = (transform: string | null): number => {
    const match = transform ? [...transform.matchAll(/translateX\(([-\d.e]+)px\)/g)].pop() : undefined
    return match ? Number(match[1]) : Number.NaN
  }
  const expiryFits: Array<{ version: string; opacityErr: number; shiftErr: number; finalShift: number; keyframes: number }> = []
  for (const version of ['Ash-E', 'Ash-N', 'Ash-H']) {
    const outro = expiryAnimations(version).filter((a) => a.kf.some((k) => k.transform !== null))
    expect(outro.length, `旧行 ${version} 回收时带着退场动画（不是一下摘掉）`).toBe(1)
    const a = outro[0]!
    expect(a.duration, '退场总时长 200 ms（淡出 150、右移 200 取长的）').toBe(200)
    expect(a.delay).toBe(0)
    expect(a.kf.length, '关键帧不止首尾').toBeGreaterThan(4)
    let opacityErr = 0
    let shiftErr = 0
    for (const k of a.kf) {
      const elapsed = k.offset * 200
      opacityErr = Math.max(opacityErr, Math.abs((k.opacity ?? Number.NaN) - (1 - outQuint(elapsed / 150))))
      shiftErr = Math.max(shiftErr, Math.abs(dxOf(k.transform) - 100 * unit * (1 - (1 - elapsed / 200) ** 2)) / (100 * unit))
    }
    expiryFits.push({ version, opacityErr: +opacityErr.toFixed(4), shiftErr: +shiftErr.toFixed(4), finalShift: dxOf(a.kf[a.kf.length - 1]!.transform), keyframes: a.kf.length })
    expect(opacityErr, `${version} 淡出关键帧与 OutQuint 150 的最大偏差`).toBeLessThan(0.03)
    expect(shiftErr, `${version} 右移关键帧与 Out（二次）200 的最大归一化偏差`).toBeLessThan(0.03)
    expect(dxOf(a.kf[a.kf.length - 1]!.transform), `${version} 右移总量 100 单位`).toBeCloseTo(100 * unit, 0)
    expect(a.kf[a.kf.length - 1]!.opacity, `${version} 终点完全透明`).toBe(0)
  }
  artifact('B02-expiry-keyframes', expiryFits)
  const expE = ashAfter.filter((x) => x.expiring && x.v === 'Ash-E').map((x) => ({ t: x.t + mark, value: x.o }))
  expect(expE.length, '旧行回收中至少被采到一帧').toBeGreaterThan(0)
  const fadeOut = curveError(expE, 1, 0, 150, outQuint, expE[0]!.t - frame, frame)
  artifact('B02-fadeout-fit', fadeOut)
  expect(fadeOut.err, '旧行淡出与 OutQuint 150 的最大归一化偏差').toBeLessThan(0.12)
  const maxShift = Math.max(...ashAfter.filter((x) => x.expiring).map((x) => x.x - (ashX[x.v] ?? x.x)))
  expect(maxShift, '右移总量不超过 100 单位（加一帧余量）').toBeLessThanOrEqual(100 * unit + 2)
  const last = s.rec[s.rec.length - 1]!.v
  expect(last.filter((x) => x.v.startsWith('Ash-')).length, '旧行最终被移除').toBe(0)
})

test('B-02 回收中途同一集合又回来（Ash → Birch → Ash，间隔短于 200 ms）：被复用的面板还原成正常面板，不留下回收中的残影', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  const click = async (name: string): Promise<void> => {
    const box = (await setPanel(page, name).first().getByTestId('set-title').boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  }
  await click('43m 02 Birch')
  await page.waitForTimeout(60)
  await click('43m 01 Ash')
  await page.waitForTimeout(800)
  const state = await page.evaluate(() => ({
    expiring: document.querySelectorAll('[data-panel-expiring]').length,
    rows: [...document.querySelectorAll<HTMLElement>('.ss-row')].map((r) => ({ testid: r.getAttribute('data-testid'), kind: r.getAttribute('data-panel-kind'), inert: r.inert, position: getComputedStyle(r).position })),
  }))
  artifact('B02-reuse', state)
  expect(state.expiring, '没有残留的回收中面板').toBe(0)
  expect(state.rows.length).toBeGreaterThan(0)
  for (const r of state.rows) {
    expect(r, '复用的行是正常面板').toEqual({ testid: 'beatmap-row', kind: 'beatmap', inert: false, position: expect.not.stringMatching(/^absolute$/) })
  }
  await expect(page.getByTestId('selected-version')).toHaveText(/^Ash-/)
})

// ---- B-03 ------------------------------------------------------------------------------------------------------------

test('B-03 进入选歌页：左侧楔形区从 −150 单位、筛选栏从 +150 单位 600 ms OutQuint 滑入并 200 ms In 淡入（BeatmapTitleWedge.cs:207-211、BeatmapDetailsArea.cs:57-61、FilterControl.cs:365-369）；页脚 500 ms OutQuint 上移 75 单位（ScreenFooter.cs:169-175）', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  // 帧统计只量「进页」本身：导入之后的后台收尾（难度计算等）先落定。
  await page.waitForTimeout(2000)
  const unit = await u(page)
  const rest = await page.evaluate(() => {
    const r = (s: string) => document.querySelector<HTMLElement>(s)!.getBoundingClientRect()
    return { left: r('[data-testid="song-select-left"]').x, controls: r('[data-testid="song-select-controls"]').x, footer: r('[data-testid="song-select-footer"]').y }
  })
  const play = page.getByTestId('menu-button-play')
  const toMenu = async (): Promise<void> => {
    await page.getByTestId('footer-back').click()
    await expect(page.getByTestId('main-menu')).toBeVisible()
    await expect(page.getByTestId('song-select')).toHaveCount(0)
    if (!(await play.isVisible())) await page.getByTestId('menu-logo').click()
    await expect(play).toBeVisible()
    await page.waitForTimeout(600)
  }
  // 量的是「再次进页」的稳态：先完整走一遍带内容的进场（滑入照常播完），再回主菜单量第二次。
  // 不预热时量到的是这个渲染进程里**第一次**把有内容的左侧楔形区当作独立合成层光栅化（`openLibrary` 进页时库还是空的、进场又被 `gotoSongSelect` 跳到终点）：
  // 远端 GPU 主线程上一次 ~250 ms 的光栅任务，同一浏览器里第二次只剩 ~15 ms（`c-ux-select-bisect*`：关掉 `.ss-col-left` 的滑入就没有这笔，关掉淡入、星级胶囊、子楔形、渐变底都还在）。
  // 这笔首次开销照实记在报告里，不靠这个用例的帧统计反映。
  await toMenu()
  await play.click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.waitForTimeout(1200)
  await toMenu()
  await startSampler(
    page,
    `() => { const eff = ${EFF}; const q = (s) => document.querySelector(s); const l = q('[data-testid="song-select-left"]'), c = q('[data-testid="song-select-controls"]'), f = q('[data-testid="song-select-footer"]'); return { left: l ? { x: l.getBoundingClientRect().x, o: eff(l) } : null, controls: c ? { x: c.getBoundingClientRect().x, o: eff(c) } : null, footer: f ? { y: f.getBoundingClientRect().y } : null } }`,
    'pointerdown',
  )
  await play.click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.waitForTimeout(1200)
  const s = await stopSampler<{ left: { x: number; o: number } | null; controls: { x: number; o: number } | null; footer: { y: number } | null }>(page)
  const frame = frameMedian(s.rec)
  artifact('B03-enter', { frame, rest, unit, stats: frameStats(s.rec), rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  const present = s.rec.filter((r) => r.v.left && r.v.controls && r.v.footer)
  expect(present.length).toBeGreaterThan(3)
  const t0 = present[0]!.t
  const first = present[0]!.v
  expect(first.left!.x - rest.left, '左侧第一帧在静止位置之左').toBeLessThan(-20)
  expect(first.controls!.x - rest.controls, '筛选栏第一帧在静止位置之右').toBeGreaterThan(20)
  expect(first.footer!.y - rest.footer, '页脚第一帧在静止位置之下').toBeGreaterThan(5)
  const leftFit = curveError(present.map((r) => ({ t: r.t, value: r.v.left!.x })), rest.left - 150 * unit, rest.left, 600, outQuint, t0 - frame, frame)
  const ctrlFit = curveError(present.map((r) => ({ t: r.t, value: r.v.controls!.x })), rest.controls + 150 * unit, rest.controls, 600, outQuint, t0 - frame, frame)
  const footFit = curveError(present.map((r) => ({ t: r.t, value: r.v.footer!.y })), rest.footer + 75 * unit, rest.footer, 500, outQuint, t0 - frame, frame)
  const fadeFit = curveError(present.filter((r) => r.t - t0 < 300).map((r) => ({ t: r.t, value: r.v.left!.o })), 0, 1, 200, inQuad, t0 - frame, frame)
  artifact('B03-fit', { leftFit, ctrlFit, footFit, fadeFit })
  expect(leftFit.err, '左侧位移 vs OutQuint 600').toBeLessThan(0.12)
  expect(ctrlFit.err, '筛选栏位移 vs OutQuint 600').toBeLessThan(0.12)
  expect(footFit.err, '页脚位移 vs OutQuint 500').toBeLessThan(0.12)
  expect(fadeFit.err, '左侧淡入 vs In 200').toBeLessThan(0.2)
  const last = present[present.length - 1]!.v
  expect(Math.abs(last.left!.x - rest.left)).toBeLessThan(1)
  expect(Math.abs(last.controls!.x - rest.controls)).toBeLessThan(1)
})

// ---- B-04 ------------------------------------------------------------------------------------------------------------

test('B-04 按开始：选歌页 300 ms OutQuint 淡出后才不画（SongSelect.cs:79,691-695 OnSuspending；129 起挂起而不卸载），淡出期间不接收输入', async ({ page }) => {
  // 真实过渡屏时钟：缺省的快进会让 Gameplay 在这 300 ms 里就装配（主线程长帧），量不到选歌页自己的淡出。
  useRealLoaderClock(page)
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  // 每帧读：选歌页根节点的累乘不透明度、是否不接收输入（指针与读屏）、它身上不透明度动画的时长与当前时刻（与计算样式同一时刻读，主线程卡顿时也成对）。
  // 129：淡出走完之后选歌页挂起、不画（`visibility: hidden`），与原先卸载一样记成 null。
  await startSampler(
    page,
    `() => { const eff = ${EFF}; const m = document.querySelector('[data-testid="song-select"]'); if (!m || getComputedStyle(m).visibility === 'hidden') return null; const a = m.getAnimations().find((x) => (x.effect?.getKeyframes() ?? []).some((k) => 'opacity' in k)); return { o: eff(m), blocked: getComputedStyle(m).pointerEvents === 'none' && m.getAttribute('aria-hidden') === 'true', dur: a ? a.effect.getTiming().duration : null, at: a ? a.currentTime : null } }`,
    'keydown',
  )
  await pressObserved(page, 'Enter')
  // 采样窗口盖住过渡屏第一次整屏光栅（远端 GPU 主线程上一个 ~350 ms 的光栅任务）：改前它落在按键后 ~615 ms 起、跨过原先 900 ms 的窗口尾，
  // 帧统计只量到半截；改后选歌页还在淡出时它落在 ~170 ms 起，整段都在窗口里——两边要在同一个窗口里比（`c-ux-select-trace3-*` 的 GPUTASK）。
  await page.waitForTimeout(1500)
  const s = await stopSampler<{ o: number; blocked: boolean; dur: number | null; at: number | null } | null>(page)
  artifact('B04-start', { mark: s.mark, stats: frameStats(s.rec), rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
  expect(s.mark).not.toBeNull()
  const mark = s.mark!
  const fading = framesAfter(s).filter((r) => r.v !== null && r.v.at !== null).map((r) => r.v!)
  expect(fading.length, '按下之后选歌页还在、带着淡出动画的帧数').toBeGreaterThan(0)
  expect(fading.every((f) => f.dur === 300), '淡出时长 300 ms').toBe(true)
  expect(fading.every((f) => f.blocked), '淡出期间不接收输入（177 起：pointer-events: none + aria-hidden，焦点移出并挡在外面，不再设 inert）').toBe(true)
  const err = Math.max(...fading.filter((f) => f.at! > 0 && f.at! < 300).map((f) => Math.abs(f.o - (1 - outQuint(f.at! / 300)))), 0)
  artifact('B04-fit', { err, n: fading.length })
  expect(err, '淡出曲线 vs OutQuint（按动画自己的时刻配对）').toBeLessThan(0.06)
  const gone = framesAfter(s).filter((r) => r.v === null)
  expect(gone.length, '最终不画（挂起）').toBeGreaterThan(0)
  expect(gone[0]!.t - mark, '不画不早于 300 ms').toBeGreaterThan(280)
  await expect(page.getByTestId('song-select'), '129：挂起而不卸载').toHaveAttribute('data-suspended', 'true')
  await expect(page.getByTestId('player-loader')).toBeVisible()
})

// ---- B-05 ------------------------------------------------------------------------------------------------------------

/** B-05 的用例体；`midFrame` 为真时输入落在一帧开始之后、同一帧的 rAF 回调之前（见 `MID_FRAME`，195）。 */
const b05ToRanking =
  (midFrame: boolean) =>
  async ({ page }: { page: Page }): Promise<void> => {
    await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
    await dismissNotifications(page)
    await quiet(page)
    const unit = await u(page)
    const x0 = (await page.getByTestId('metadata-wedge').boundingBox())!.x
    await startSampler(
      page,
      // 离场中的详情内容（`aria-hidden`，`tabContentOut`）身上的退场动画：读到之后把它的声明（时长、逐关键帧的 opacity / translate）带在那一帧上，之后每帧不再带。
      // 「淡出中途有没有帧落在里面」取决于帧落在哪（OutQuint 300 ms 里不透明度 0.98 → 0.02 只占起播后约 1 → 165 ms，起播后紧跟一个长帧就一个中间帧也采不到），动画声明不依赖帧落点。
      `() => { const eff = ${EFF}; const d = document.querySelector('[data-testid="metadata-wedge"]'); const r = document.querySelector('#song-select-ranking-content'); if (d && d.getAttribute('aria-hidden') === 'true' && !d.__kf) { const kf = d.getAnimations().flatMap((a) => { const e = a.effect; if (!(e instanceof KeyframeEffect) || !e.getKeyframes().some((k) => 'translate' in k)) return []; return [{ duration: e.getComputedTiming().duration, delay: e.getComputedTiming().delay, kf: e.getKeyframes().map((k) => ({ offset: k.computedOffset, opacity: k.opacity === undefined ? null : Number(k.opacity), translate: typeof k.translate === 'string' ? k.translate : null })) }] }); if (kf.length > 0) d.__kf = kf } return { d: d ? { x: d.getBoundingClientRect().x, o: eff(d), kf: d.__kf && !d.__kfSent ? ((d.__kfSent = true), d.__kf) : undefined } : null, r: r ? { o: eff(r) } : null } }`,
      'pointerdown',
    )
    await clickObserved(page, page.getByTestId('ranking-tab'), midFrame)
    await page.waitForTimeout(700)
    const s = await stopSampler<{ d: { x: number; o: number; kf?: TabOutAnimation[] } | null; r: { o: number } | null }>(page)
    const frame = frameMedian(s.rec)
    artifact('B05-to-ranking', { frame, x0, unit, mark: s.mark, stats: frameStats(s.rec), rec: s.rec.map((r) => ({ t: +(r.t - (s.mark ?? 0)).toFixed(1), v: r.v })) })
    expect(s.markIndex, '采到了动作').not.toBeNull()
    const after = framesAfter(s)
    // 183：不数「落在淡出中途的采样帧」（同 B-02：起播那一帧后面紧跟一个长帧就一个中间帧也采不到）。改读离场动画的声明，逐关键帧与官方闭式比：不透明度 1 − OutQuint(t/300)、左移 100 单位 × OutQuint(t/300)（`BeatmapMetadataWedge.cs:268-272`）。
    const tabOut = after.flatMap((r) => (r.v.d?.kf !== undefined ? r.v.d.kf : []))
    expect(tabOut.length, '详情内容离场时带着一条退场动画（不是一下摘掉）').toBe(1)
    const out = tabOut[0]!
    expect(out.duration, '退场总时长 300 ms').toBe(300)
    expect(out.delay).toBe(0)
    expect(out.kf.length, '关键帧不止首尾').toBeGreaterThan(4)
    const shiftOf = (translate: string | null): number => parseFloat(translate ?? 'NaN')
    let tabOpacityErr = 0
    let tabShiftErr = 0
    for (const k of out.kf) {
      tabOpacityErr = Math.max(tabOpacityErr, Math.abs((k.opacity ?? Number.NaN) - (1 - outQuint(k.offset))))
      tabShiftErr = Math.max(tabShiftErr, Math.abs(shiftOf(k.translate) + 100 * unit * outQuint(k.offset)) / (100 * unit))
    }
    artifact('B05-expiry-keyframes', { opacityErr: +tabOpacityErr.toFixed(4), shiftErr: +tabShiftErr.toFixed(4), keyframes: out.kf.length, last: out.kf[out.kf.length - 1] })
    expect(tabOpacityErr, '详情内容淡出关键帧与 OutQuint 300 的最大偏差').toBeLessThan(0.03)
    expect(tabShiftErr, '详情内容左移关键帧与 OutQuint 300 × 100 单位的最大归一化偏差').toBeLessThan(0.03)
    expect(out.kf[out.kf.length - 1]!.opacity, '终点完全透明').toBe(0)
    expect(shiftOf(out.kf[out.kf.length - 1]!.translate), '左移总量 100 单位').toBeCloseTo(-100 * unit, 0)
    expect(Math.min(...after.filter((r) => r.v.d).map((r) => r.v.d!.x - x0)), '详情内容向左移').toBeLessThan(-5)
    const ranking = after.filter((r) => r.v.r).map((r) => ({ t: r.t, value: r.v.r!.o }))
    expect(ranking.length).toBeGreaterThan(0)
    expect(ranking[0]!.value, '排行榜内容第一帧没满').toBeLessThan(0.9)
    // 起点的上界 = 第一个离开 0 的采样；整段都没动就取第一个采样（起点定在它之前，淡入没发生就红）。
    const movedAt = ranking.find((x) => x.value > 0.001)?.t ?? ranking[0]!.t
    const fit = curveError(ranking.filter((x) => x.t - ranking[0]!.t < 400), 0, 1, 300, outQuint, ranking[0]!.t - frame, frame, movedAt)
    artifact('B05-fit', fit)
    // 阈值 0.12 → 0.05。原值与同文件里其他淡入的阈值相同，抓不到 400 ms 的淡入：审查模拟的 400 ms 淡入（负例）读 0.07–0.116，0.12 放过去了。
    // 150 次实录的最大误差是 0.007；0.05 落在实录与负例之间。临时提交把排行榜淡入改成 400 ms 跑这两条，它们应当红在这一条上（报告 c-ssdetail340.md）。
    expect(fit.err, '排行榜淡入 vs OutQuint 300').toBeLessThan(0.05)
    expect(after.some((r) => r.v.d && r.v.r), '两者有同时在场的帧（交叉淡化）').toBe(true)
    expect(s.rec[s.rec.length - 1]!.v.d, '详情内容最终卸载').toBeNull()
  }

test('B-05 详情 → 排行榜：详情内容 300 ms OutQuint 淡出并左移 100 单位（BeatmapMetadataWedge.cs:268-272），排行榜内容 300 ms OutQuint 淡入（BeatmapLeaderboardWedge.cs:207-210），两者交叉', b05ToRanking(MID_FRAME))

test('B-05 详情 → 排行榜（195：输入落在一帧开始之后、同一帧 rAF 回调之前，起点按帧序号划，带退场动画的那一帧不会被滤掉）', b05ToRanking(true))

test('B-05 离场途中又换回来（详情 → 排行榜 → 详情，间隔短于 300 ms）：被复用的内容还原成正常页签内容，能点', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  await page.getByTestId('ranking-tab').click()
  await page.waitForTimeout(60)
  await page.getByTestId('details-tab').click()
  await page.waitForTimeout(800)
  const state = await page.getByTestId('metadata-wedge').evaluate((el) => {
    const cs = getComputedStyle(el)
    return { id: el.id, ariaHidden: el.getAttribute('aria-hidden'), inert: (el as HTMLElement).inert, position: cs.position, pointerEvents: cs.pointerEvents, opacity: cs.opacity, translate: cs.translate }
  })
  artifact('B05-reuse', state)
  expect(state, '复用的详情内容是正常页签内容').toEqual({ id: 'song-select-details-content', ariaHidden: null, inert: false, position: expect.not.stringMatching(/^absolute$/), pointerEvents: 'auto', opacity: '1', translate: 'none' })
  await expect(page.getByTestId('metadata-wedge')).toHaveCount(1)
  const hit = await page.getByTestId('metadata-wedge').evaluate((el) => {
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 20))
    return !!top && el.contains(top)
  })
  expect(hit, '详情内容在命中测试里是最上层').toBe(true)
})

// ---- B-06 ------------------------------------------------------------------------------------------------------------

test('B-06 标题楔形：星级是按星级着色的胶囊、难度信息在自带底色的子楔形里（BeatmapTitleWedge.DifficultyDisplay.cs:60-200）、长度与 BPM 带图标（BeatmapTitleWedge.cs:150-158）', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  const read = () =>
    page.getByTestId('title-wedge').evaluate((wedge) => {
      const star = wedge.querySelector<HTMLElement>('[data-testid="selected-star"]')!
      const sub = wedge.querySelector<HTMLElement>('[data-testid="title-difficulty-wedge"]')
      const bg = (el: Element | null) => (el ? getComputedStyle(el).backgroundColor : null)
      const subBg = sub ? [sub, ...sub.querySelectorAll(':scope > *')].map((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).backgroundImage]).find(([c, i]) => c !== 'rgba(0, 0, 0, 0)' || i !== 'none') ?? null : null
      return {
        starBg: bg(star),
        subExists: sub !== null,
        subHas: sub ? ['selected-star', 'selected-version', 'selected-mapper', 'difficulty-stats'].filter((id) => sub.querySelector(`[data-testid="${id}"]`)) : [],
        subBg,
        lengthIcon: wedge.querySelector('[data-testid="selected-length"] svg') !== null,
        bpmIcon: wedge.querySelector('[data-testid="selected-bpm"] svg') !== null,
        // 内底在文字之下：物件数与难度条中心处最上层的元素是它们自己（第一轮截图里内底盖住了物件数，文字被压暗）。
        // 装饰层都是 `pointer-events: none`（命中测试会跳过它们），量之前临时打开，量完复原。
        onTop: (() => {
          const decor = [...wedge.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter((e) => getComputedStyle(e).pointerEvents === 'none')
          for (const d of decor) d.style.pointerEvents = 'auto'
          const ids = ['object-stats', 'difficulty-stats'].filter((id) => {
            const el = wedge.querySelector<HTMLElement>(`[data-testid="${id}"]`)
            if (!el) return false
            const r = el.getBoundingClientRect()
            const hit = document.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + r.height / 2)
            return hit !== null && el.contains(hit)
          })
          for (const d of decor) d.style.pointerEvents = ''
          return ids
        })(),
      }
    })
  const easy = await read()
  await shot(page, 'B06-title-wedge-easy', '[data-testid="title-wedge"]')
  await clickAtRest(page, difficultyRow(page, 'Ash-H').first().locator('.ss-row-title'))
  await expect(page.getByTestId('selected-version')).toHaveText('Ash-H')
  await page.waitForTimeout(400)
  const hard = await read()
  await shot(page, 'B06-title-wedge-hard', '[data-testid="title-wedge"]')
  artifact('B06-wedge', { easy, hard })
  expect(easy.starBg, '星级胶囊有底色').not.toBe('rgba(0, 0, 0, 0)')
  expect(hard.starBg, '不同星级的胶囊底色不同').not.toBe(easy.starBg)
  expect(easy.subExists, '难度子楔形存在').toBe(true)
  expect(easy.subHas).toEqual(['selected-star', 'selected-version', 'selected-mapper', 'difficulty-stats'])
  expect(easy.subBg, '子楔形自带底色').not.toBeNull()
  expect(easy.lengthIcon && easy.bpmIcon, '长度与 BPM 带图标').toBe(true)
  expect(easy.onTop, '物件数与难度条不被内底盖住').toEqual(['object-stats', 'difficulty-stats'])
})

// ---- B-07 ------------------------------------------------------------------------------------------------------------

test('B-07 轮播没有描边与圆角裁剪框，右侧有黑 0 → 0.5 的横向渐变底（SongSelect.cs:252-298、257-261）', async ({ page }) => {
  await openLibrary(page)
  await dismissNotifications(page)
  await quiet(page)
  const probe = await page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('[data-testid="beatmap-sets"]')!
    const cs = getComputedStyle(list)
    const grad = document.querySelector<HTMLElement>('[data-testid="song-select-right-gradient"]')
    return {
      border: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth],
      radius: cs.borderTopLeftRadius,
      gradient: grad ? getComputedStyle(grad).backgroundImage : null,
    }
  })
  artifact('B07-list', probe)
  await shot(page, 'B07-right-column', '[data-testid="song-select-right"]')
  expect(probe.border).toEqual(['0px', '0px', '0px', '0px'])
  expect(probe.radius).toBe('0px')
  expect(probe.gradient ?? '', '右侧渐变底').toContain('linear-gradient')
})

// 136：出血（官方 `SongSelect.cs:276-277` `BleedTop = FilterControl.HEIGHT_FROM_SCREEN_TOP + 5`、`BleedBottom = ScreenFooter.HEIGHT + 5`）。
// 官方轮播的 `Scroll` 不裁剪（`Carousel.cs:318` `Masking = false`），可视区 = 轮播盒向上伸 BleedTop、向下伸 BleedBottom = 整个选歌页（`Carousel.cs:961-963`）：
// 面板滑到筛选栏下面、页脚后面。筛选栏铺着一块楔形底（`FilterControl.cs:97-107` `WedgeBackground`，水平镜像，`InputBlockingContainer`），画在轮播之上（同一容器里排在轮播之后，`SongSelect.cs:290`）；
// 页脚在整个选歌页之上（`OsuGame.cs:1125-1130`）。本仓：滚动元素（`beatmap-sets`）上伸到选歌页顶、下伸到屏幕底，原来的位置留一个占位盒（`beatmap-sets-box`）。

/** 把列表滚到 `where`（`'top'` / `'bottom'` / 一个 0–1 的比例），等滚动与面板都停下。 */
async function scrollListTo(page: Page, where: 'top' | 'bottom' | number): Promise<void> {
  await page.getByTestId('beatmap-sets').evaluate((el, w) => {
    const max = el.scrollHeight - el.clientHeight
    el.scrollTop = w === 'top' ? 0 : w === 'bottom' ? max : Math.round(max * w)
  }, where)
  await quiet(page)
}

interface BleedProbe {
  screenTop: number
  viewportH: number
  list: { top: number; bottom: number; left: number; right: number }
  box: { top: number; bottom: number } | null
  controlsBottom: number
  footerTop: number
  wedge: { top: number; bottom: number; left: number; right: number; bg: string; pointerEvents: string } | null
  /** 每个取样点上：最上面那个元素属于谁，以及下面有没有面板。 */
  stacks: Array<{ at: string; x: number; y: number; top: 'controls' | 'footer' | 'panel' | 'other'; panelBelow: boolean }>
}

async function bleedProbe(page: Page, points: Array<{ at: string; y: 'controls-bottom' | 'footer-mid' | 'gap-above-footer' }>): Promise<BleedProbe> {
  return page.evaluate((pts) => {
    const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
    const list = q('beatmap-sets')!
    const lr = list.getBoundingClientRect()
    const box = q('beatmap-sets-box')?.getBoundingClientRect() ?? null
    const controls = q('song-select-controls')!
    const footer = q('song-select-footer')!
    const main = q('song-select')!
    const cr = controls.getBoundingClientRect()
    const fr = footer.getBoundingClientRect()
    const wedgeEl = q('song-select-filter-wedge')
    const wr = wedgeEl?.getBoundingClientRect()
    const owner = (e: Element): 'controls' | 'footer' | 'panel' | 'other' =>
      controls.contains(e) ? 'controls' : footer.contains(e) ? 'footer' : e.closest('[data-panel-kind]') ? 'panel' : 'other'
    // 取样的横坐标：列表宽的 70% 处（面板带弧形与状态横移，左缘离列表左缘最多约 180 单位，70% 处在所有面板之内）。
    const x = lr.left + lr.width * 0.7
    const stacks = pts.map((p) => {
      const y = p.y === 'controls-bottom' ? cr.bottom - 2 : p.y === 'footer-mid' ? fr.top + fr.height / 2 : fr.top - 1.5
      const els = document.elementsFromPoint(x, y)
      return { at: p.at, x, y, top: els.length ? owner(els[0]!) : 'other', panelBelow: els.some((e) => e.closest('[data-panel-kind]') !== null) }
    })
    return {
      screenTop: main.getBoundingClientRect().top + parseFloat(getComputedStyle(main).paddingTop),
      viewportH: window.innerHeight,
      list: { top: lr.top, bottom: lr.bottom, left: lr.left, right: lr.right },
      box: box ? { top: box.top, bottom: box.bottom } : null,
      controlsBottom: cr.bottom,
      footerTop: fr.top,
      wedge: wr && wedgeEl ? { top: wr.top, bottom: wr.bottom, left: wr.left, right: wr.right, bg: getComputedStyle(wedgeEl).backgroundImage, pointerEvents: getComputedStyle(wedgeEl).pointerEvents } : null,
      stacks,
    }
  }, points)
}

test('B-07 出血：滚动元素上伸到选歌页顶、下伸到屏幕底（BleedTop / BleedBottom，SongSelect.cs:276-277）；面板滑到筛选栏的楔形底与页脚之下，被它们盖住（FilterControl.cs:97-107、SongSelect.cs:290）', async ({ page }) => {
  await openLibrary(page)
  await dismissNotifications(page)
  await quiet(page)
  // 滚到底：末项底停在居中线上方 BleedBottom（官方），上面的面板一直排到选歌页顶，正压在筛选栏下面。
  await scrollListTo(page, 'bottom')
  const atBottom = await bleedProbe(page, [{ at: '筛选栏底边内侧', y: 'controls-bottom' }])
  // 滚到顶：首项顶在居中线下方 BleedTop，面板一直排到屏幕底，正压在页脚后面。
  await scrollListTo(page, 'top')
  const atTop = await bleedProbe(page, [
    { at: '页脚正中', y: 'footer-mid' },
    { at: '轮播盒底与页脚顶之间的 5 单位', y: 'gap-above-footer' },
  ])
  artifact('B07-bleed', { atBottom, atTop })
  await shot(page, 'B07-bleed-right-column', '[data-testid="song-select-right"]')

  expect(atTop.list.top, '面板的裁剪区伸到筛选栏底之上').toBeLessThan(atTop.controlsBottom)
  expect(atTop.list.bottom, '面板的裁剪区伸到页脚顶之下').toBeGreaterThan(atTop.footerTop)
  expect(Math.abs(atTop.list.top - atTop.screenTop), `滚动元素顶 = 选歌页顶（工具栏底）：${atTop.list.top} vs ${atTop.screenTop}`).toBeLessThan(0.5)
  expect(Math.abs(atTop.list.bottom - atTop.viewportH), `滚动元素底 = 屏幕底：${atTop.list.bottom} vs ${atTop.viewportH}`).toBeLessThan(0.5)
  expect(atTop.box, '原来的位置留着占位盒').not.toBeNull()
  expect(atTop.box!.top, '占位盒在筛选栏之下').toBeGreaterThan(atTop.controlsBottom)
  expect(atTop.box!.bottom, '占位盒在页脚之上').toBeLessThan(atTop.footerTop)

  // 筛选栏的楔形底：盖住从选歌页顶到筛选栏底的整块，接指针（官方 `WedgeBackground` 是 `InputBlockingContainer`）。
  expect(atTop.wedge, '筛选栏有楔形底').not.toBeNull()
  expect(atTop.wedge!.bg, '楔形底有底色').toContain('gradient')
  expect(atTop.wedge!.top, '楔形底顶到选歌页顶之上（官方 Margin.Top = −10 藏起上方圆角）').toBeLessThan(atTop.screenTop)
  expect(atTop.wedge!.bottom, '楔形底盖到筛选栏底').toBeGreaterThanOrEqual(atTop.controlsBottom)
  expect(atTop.wedge!.pointerEvents, '楔形底接指针，点不穿到下面的面板').not.toBe('none')

  for (const s of [...atBottom.stacks, ...atTop.stacks]) {
    if (s.at === '轮播盒底与页脚顶之间的 5 单位') {
      expect(s.top, `${s.at}（${s.x.toFixed(0)}, ${s.y.toFixed(1)}）：面板露在这里、在最上面`).toBe('panel')
      continue
    }
    expect(s.panelBelow, `${s.at}（${s.x.toFixed(0)}, ${s.y.toFixed(1)}）：下面有面板（滑进了出血区）`).toBe(true)
    expect(s.top, `${s.at}（${s.x.toFixed(0)}, ${s.y.toFixed(1)}）：盖在面板上面的是${s.at.startsWith('页脚') ? '页脚' : '筛选栏'}`).toBe(s.at.startsWith('页脚') ? 'footer' : 'controls')
  }
})

// 136 验收：元件级截图（DPR 2；1280×720、1920×1080、1024×768）。只在远端（`OW_ARTIFACT_DIR`）落盘；改前、改后跑同一条，图在 `120/B07-dpr2-*.png`。
// 截的是右列整条（选歌页顶到屏幕底，含页脚那一段）：列表滚到中段，面板同时压在筛选栏下与页脚后。
test.describe('B-07 出血截图（DPR 2）', () => {
  test.use({ deviceScaleFactor: 2 })
  for (const vp of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
    { width: 1024, height: 768 },
  ]) {
    test(`${vp.width}x${vp.height}`, async ({ page }) => {
      await page.setViewportSize(vp)
      await openLibrary(page)
      await dismissNotifications(page)
      await quiet(page)
      await scrollListTo(page, 0.5)
      const right = (await page.getByTestId('song-select-right').boundingBox())!
      artifact(`B07-dpr2-${vp.width}x${vp.height}`, { right })
      if (!ART) return
      mkdirSync(ART, { recursive: true })
      const x = Math.max(0, right.x - 60)
      await page.screenshot({ path: join(ART, `B07-dpr2-${vp.width}x${vp.height}.png`), clip: { x, y: 0, width: vp.width - x, height: vp.height } })
    })
  }
})

// 136 验收「滚动帧间隔不比改前差」：页内每帧把 scrollTop 加 6 px，连走 180 帧（出血之后挂载的面板更多），记 rAF 的帧间隔。
// 只登记读数（`120/B07-scroll-frames.json`）；改前、改后在远端同一负载下成对跑，比较在报告里。
test('B-07 滚动帧间隔（读数，改前改后成对比较）', async ({ page }) => {
  await openLibrary(page)
  await dismissNotifications(page)
  await quiet(page)
  await scrollListTo(page, 'top')
  const rec = await page.getByTestId('beatmap-sets').evaluate(
    (el) =>
      new Promise<Array<{ t: number; v: number }>>((resolve) => {
        const out: Array<{ t: number; v: number }> = []
        let n = 0
        const step = (ts: number): void => {
          out.push({ t: ts, v: el.scrollTop })
          el.scrollTop += 6
          if (++n < 180) requestAnimationFrame(step)
          else resolve(out)
        }
        requestAnimationFrame(step)
      }),
  )
  const mounted = await page.locator('[data-testid="beatmap-sets"] [data-panel-kind]').count()
  const stats = frameStats(rec)
  artifact('B07-scroll-frames', { stats, mounted, intervals: rec.slice(1).map((r, i) => +(r.t - rec[i]!.t).toFixed(2)) })
  expect(rec.length).toBe(180)
})

// ---- B-08 ------------------------------------------------------------------------------------------------------------

test('B-08 搜索框：连续键入只在停手 250 ms 后重筛一次（SongSelect.cs:870-884 filter_delay）', async ({ page }) => {
  await openLibrary(page)
  await dismissNotifications(page)
  await quiet(page)
  await page.getByTestId('search-input').focus()
  await page.evaluate(() => {
    const w = window as unknown as { __b08: { changes: number[]; keys: number[] } }
    w.__b08 = { changes: [], keys: [] }
    const count = document.querySelector('[data-testid="search-match-count"]')!
    new MutationObserver(() => w.__b08.changes.push(performance.now())).observe(count, { childList: true, characterData: true, subtree: true })
    window.addEventListener('keydown', (e) => w.__b08.keys.push(e.timeStamp), { capture: true })
  })
  await page.keyboard.type('Ash', { delay: 70 })
  await expect(page.getByTestId('search-match-count')).toHaveText('3 个匹配')
  await page.waitForTimeout(400)
  const r = await page.evaluate(() => (window as unknown as { __b08: { changes: number[]; keys: number[] } }).__b08)
  const lastKey = r.keys[r.keys.length - 1]!
  artifact('B08-debounce', { keys: r.keys.map((k) => +(k - r.keys[0]!).toFixed(1)), changes: r.changes.map((c) => +(c - r.keys[0]!).toFixed(1)) })
  expect(r.changes.length, '匹配数只变了一次').toBe(1)
  expect(r.changes[0]! - lastKey, '在最后一个键之后约 250 ms 才变').toBeGreaterThan(230)
})

// ---- B-09 ------------------------------------------------------------------------------------------------------------

test('B-09 搜不到结果：轮播区居中的占位（NoResultsPlaceholder.cs：宽 300、图标 50、Title 字号标题、600 ms OutQuint 淡入），带可点的「清除搜索」建议，点了清空搜索', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  await page.getByTestId('search-input').fill('zzzzzzzz')
  await startSampler(page, `() => { const eff = ${EFF}; const p = document.querySelector('[data-testid="no-results-placeholder"]'); return p ? eff(p) : null }`)
  await expect(page.getByTestId('no-results-placeholder')).toBeVisible()
  await page.waitForTimeout(800)
  const s = await stopSampler<number | null>(page)
  artifact('B09-fade', { stats: frameStats(s.rec), rec: s.rec.map((r) => ({ t: +r.t.toFixed(1), v: r.v })) })
  const shown = s.rec.filter((r) => r.v !== null)
  expect(shown[0]!.v!, '占位第一帧没满').toBeLessThan(0.9)
  const unit = await u(page)
  const geo = await page.evaluate(() => {
    const p = document.querySelector<HTMLElement>('[data-testid="no-results-placeholder"]')!
    const inner = p.querySelector<HTMLElement>('[data-testid="no-results-body"]')!
    const title = p.querySelector<HTMLElement>('[data-testid="no-results-title"]')!
    const area = document.querySelector<HTMLElement>('[data-testid="song-select-right"]')!.getBoundingClientRect()
    const b = inner.getBoundingClientRect()
    return { cx: b.x + b.width / 2, width: b.width, areaCx: area.x + area.width / 2, titleSize: parseFloat(getComputedStyle(title).fontSize), icon: p.querySelector('[data-testid="no-results-icon"]')?.getBoundingClientRect().width ?? 0 }
  })
  await shot(page, 'B09-placeholder', '[data-testid="no-results-placeholder"]')
  artifact('B09-geo', { ...geo, unit })
  expect(Math.abs(geo.cx - geo.areaCx), '水平居中于轮播区').toBeLessThan(20 * unit)
  expect(geo.width).toBeCloseTo(300 * unit, 0)
  expect(geo.titleSize, 'Title 字号 32 单位').toBeCloseTo(32 * unit, 0)
  expect(geo.icon).toBeCloseTo(50 * unit, 0)
  await expect(page.getByTestId('no-search-results')).toBeVisible()
  await page.getByTestId('no-results-clear-search').click()
  await expect(page.getByTestId('search-input')).toHaveValue('')
  await expect(page.getByTestId('no-results-placeholder')).toHaveCount(0, { timeout: 3000 })
  await expect(page.getByTestId('search-match-count')).toHaveText('6 个匹配')
})

// ---- B-10 ------------------------------------------------------------------------------------------------------------

test('B-10 集合面板悬停只有官方那一层（Panel.cs:338-348，100 ms 进 / 1000 ms 出 OutQuint），没有额外的 120 ms 线性背景提亮', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await quiet(page)
  const panel = setPanel(page, '43m 02 Birch').first()
  const box = (await panel.getByTestId('set-title').boundingBox())!
  await page.mouse.move(box.x + 4, box.y + 4)
  await page.waitForTimeout(50)
  const transitions = await panel.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>('*')]
      .flatMap((e) => e.getAnimations().map((a) => ({ cls: e.className.toString(), dur: (a.effect as KeyframeEffect).getTiming().duration, easing: (a.effect as KeyframeEffect).getTiming().easing, prop: (a as CSSTransition).transitionProperty ?? '' })))
      .filter((a) => a.prop === 'opacity'),
  )
  artifact('B10-hover', transitions)
  expect(await panel.locator('.panel-bg-hover').count(), '没有额外的悬停提亮层').toBe(0)
  expect(transitions.filter((t) => t.dur === 120), '没有 120 ms 的不透明度过渡').toEqual([])
})

// ---- B-11 ------------------------------------------------------------------------------------------------------------

test('B-11 页脚 Mods 按钮文字固定（FooterButtonMods.cs:95），数量只在上方概要条里', async ({ page }) => {
  await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
  await dismissNotifications(page)
  await page.getByTestId('footer-mods').click()
  await page.getByTestId('mod-chip-hd').click()
  await page.getByTestId('mod-chip-dt').click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('footer-mods')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('footer-mods-summary-mods')).toHaveText('HD DT')
  await expect(page.getByTestId('footer-mods').locator('.ss-footer-button-text')).toHaveText('Mods')
})

// ---- B-12 ------------------------------------------------------------------------------------------------------------

test('B-12 面板右键菜单开着时滚动滚轮：菜单留着，并跟着它的面板移动（framework ContextMenuContainer.cs:68-98,107-131）', async ({ page }) => {
  await openLibrary(page)
  await dismissNotifications(page)
  await quiet(page)
  const title = setPanel(page, '43m 03 Cedar').first().getByTestId('set-title')
  await clickAtRest(page, title, 'right')
  const menu = page.getByTestId('context-menu')
  await expect(menu).toBeVisible()
  await page.waitForTimeout(400)
  const before = { menu: (await menu.boundingBox())!, panel: (await title.boundingBox())! }
  await page.mouse.wheel(0, 120)
  await page.waitForTimeout(800)
  await expect(menu, '滚轮之后菜单仍在').toBeVisible()
  const after = { menu: (await menu.boundingBox())!, panel: (await title.boundingBox())! }
  artifact('B12-menu', { before, after })
  const panelDy = after.panel.y - before.panel.y
  expect(Math.abs(panelDy), '面板确实被滚动了').toBeGreaterThan(10)
  expect(after.menu.y - before.menu.y, '菜单跟着面板走').toBeCloseTo(panelDy, 0)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
})

// ---- B-13 ------------------------------------------------------------------------------------------------------------

test.describe('B-13 1024×768', () => {
  test.use({ viewport: { width: 1024, height: 768 } })
  test('未选中的难度行谱师名完整显示（PanelBeatmap.cs:136-162：难度名与作者横排、不被挤掉）', async ({ page }) => {
    await openLibrary(page, [oszOf(ASH), oszOf(BIRCH), oszOf(CEDAR)], 6)
    await dismissNotifications(page)
    await quiet(page)
    const rows = await page.locator('.ss-row').evaluateAll((els) =>
      els.map((row) => {
        const title = row.querySelector<HTMLElement>('.ss-row-title')!
        const mapper = row.querySelector<HTMLElement>('[data-testid="row-mapper"]')!
        return { version: row.querySelector('[data-testid="row-version"]')?.textContent, active: row.classList.contains('active'), titleOverflow: title.scrollWidth - title.clientWidth, mapperOverflow: mapper.scrollWidth - mapper.clientWidth, mapperRight: mapper.getBoundingClientRect().right, titleRight: title.getBoundingClientRect().right }
      }),
    )
    await shot(page, 'B13-carousel-1024', '[data-testid="beatmap-sets"]')
    artifact('B13-rows', rows)
    expect(rows.length).toBe(3)
    for (const r of rows) {
      expect(r.titleOverflow, `${r.version} 的标题行不溢出`).toBeLessThanOrEqual(0)
      expect(r.mapperOverflow, `${r.version} 的谱师名不溢出`).toBeLessThanOrEqual(0)
      expect(r.mapperRight, `${r.version} 的谱师名没被行裁掉`).toBeLessThanOrEqual(r.titleRight + 0.5)
    }
  })
})
