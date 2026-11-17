// 163：点 logo 之后，（a）点击处理本身，（b）200 ms 后工具栏第一次出现那一帧，里面「读几何 / 读计算样式」强制出来的样式重算与布局要小。
//
// 官方 `ButtonSystem.cs` 点 logo 后 200 ms 才 `toolbar.Show()`，时机不改（c-perfx 的 155 / 本票 brief）。本仓的出现是 `App.svelte` `applyToolbarStep` 的 `setTimeout` 里
// 把 `toolbarVisibility` 置为可见 → `Toolbar.svelte` 把整条工具栏第一次挂上 → 起 `translate` / `opacity` 两条位移轨（`overlayMotion.ts` 的 `animateProp`）→
// `App.svelte` 的 rAF 循环逐帧读位移进度去重排舞台。哪一步在这一帧里强制了样式与布局，只能量出来。
//
// 量法：开机前（`addInitScript`）把会强制样式重算 / 布局的读接口包一层，记下每次调用的耗时与调用栈（`CSSStyleDeclaration.getPropertyValue`、`Element.getAnimations`、
// `document.getAnimations`、`getBoundingClientRect`、`getClientRects`、`offsetWidth` 等几何读取、`focus`、`scrollIntoView`）；耗时 ≥ 0.3 ms 的才记，
// 因为没有脏样式 / 脏布局时这些读接口只要几微秒，耗时大头就是它们顺带做掉的样式与布局。点 logo 之后只看两个窗口：
//   click：派发点击 → 同一任务里 Svelte 的刷新微任务跑完（点击处理本身；brief 目标暖档 ≤ 30 ms，改前远端读数 14–32 ms，已达标，没有可改的）；
//   show：点击后 150–600 ms（工具栏出现那一帧及之后的位移动画），读窗内强制耗时合计（brief 目标 ≤ 10 ms：未达成，见下）。
// 冷 / 暖分档（`tools/local/README.md`「量长帧先分冷暖」）：cold = 新浏览器里的第一次；warm = 同一浏览器先走一遍再开新上下文。
// 读数写进 annotation `163` 与 `OW_ARTIFACT_DIR`；判据只拦粗的回归（远端读数见报告 163 节）。
//
// 读法（报告 163 节的结论）：改前这个窗口里的强制读合计 40–65 ms，其中约一半是工具栏出现路径自己读的（`showForced`：`getComputedStyle` / `getAnimations`），
// 另一半是共享 logo 每帧读几何（`logoReads`）。把前者全部去掉（试过，`showForced` 降到 0）后，同一份脏样式（新挂上的工具栏子树 + 舞台重排）的重算
// 由紧随其后的第一次读承担，`logoReads` 等量涨上去，合计与 `maxGap` 不变：这条路试过、没有收益、已撤回。所以这里判合计，不单判 `showForced`。

import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'

test.use({ storageState: parallaxOffAtBoot })

const ART = process.env.OW_ARTIFACT_DIR

/** 单次判据：只拦粗的回归（ms）。 */
const CLICK_BOUND_MS = 80
/** 窗口内强制读合计（`showForced` + `logoReads`）：改前远端 ×6 读到 29–65 ms，这里只拦粗的回归。 */
const SHOW_FORCED_BOUND_MS = 150

interface ForcedCall {
  readonly api: string
  readonly dur: number
  readonly at: number
  readonly stack: string
}

/** 会被序列化进浏览器，不能引用外部标识符。 */
function installForcedLayoutProbe(): void {
  const calls: ForcedCall[] = []
  ;(window as unknown as { __owForced: ForcedCall[] }).__owForced = calls
  const record = (api: string, start: number): void => {
    const dur = performance.now() - start
    if (dur < 0.3) return
    const stack = (new Error().stack ?? '').split('\n').slice(2, 8).map((l) => l.trim().replace(/https?:\/\/[^/]+/, '')).join(' | ')
    calls.push({ api, dur: Math.round(dur * 100) / 100, at: Math.round(performance.now() * 10) / 10, stack })
  }
  const wrapMethod = (proto: object, name: string, label: string): void => {
    const orig = (proto as Record<string, unknown>)[name] as (...a: unknown[]) => unknown
    ;(proto as Record<string, unknown>)[name] = function (this: unknown, ...args: unknown[]): unknown {
      const start = performance.now()
      try {
        return orig.apply(this, args)
      } finally {
        record(label, start)
      }
    }
  }
  const wrapGetter = (proto: object, name: string, label: string): void => {
    const desc = Object.getOwnPropertyDescriptor(proto, name)
    if (!desc?.get) return
    const get = desc.get
    Object.defineProperty(proto, name, {
      ...desc,
      get(this: unknown) {
        const start = performance.now()
        try {
          return get.call(this)
        } finally {
          record(label, start)
        }
      },
    })
  }
  wrapMethod(CSSStyleDeclaration.prototype, 'getPropertyValue', 'getComputedStyle.getPropertyValue')
  wrapMethod(Element.prototype, 'getAnimations', 'Element.getAnimations')
  wrapMethod(Document.prototype, 'getAnimations', 'Document.getAnimations')
  wrapMethod(Element.prototype, 'getBoundingClientRect', 'getBoundingClientRect')
  wrapMethod(Element.prototype, 'getClientRects', 'getClientRects')
  wrapMethod(HTMLElement.prototype, 'focus', 'focus')
  wrapMethod(Element.prototype, 'scrollIntoView', 'scrollIntoView')
  for (const name of ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft']) wrapGetter(HTMLElement.prototype, name, name)
  for (const name of ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight']) wrapGetter(Element.prototype, name, name)
}

interface Reading {
  /** 点击派发 → 同任务里 Svelte 刷新微任务之后（ms）。 */
  readonly click: number
  /** 点击窗口内（派发起 50 ms）强制读的耗时合计与明细。 */
  readonly clickForced: number
  /** 点击后 150–600 ms 内强制读的耗时合计（ms）。 */
  readonly showForced: number
  /** 同窗口内共享 logo 每帧读几何（getBoundingClientRect）的耗时合计：它是点击后布局脏了、下一次读才做的那份布局，不属于工具栏，单列。 */
  readonly logoReads: number
  /** 点击后 150–450 ms 内最大的帧间隔（ms）。 */
  readonly maxGap: number
  readonly calls: readonly ForcedCall[]
}

async function toInitial(page: Page): Promise<void> {
  await page.addInitScript(installForcedLayoutProbe)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
}

/** 画面停稳（连续 6 帧 logo 尺寸不变）之后在一次 rAF 回调里点 logo，量点击处理与之后 600 ms 的强制读。 */
async function clickAndRead(page: Page): Promise<Reading> {
  const raw = await page.evaluate(
    () =>
      new Promise<{ click: number; t0: number; frames: number[] }>((resolve) => {
        const logo = document.querySelector<HTMLElement>('[data-testid="menu-logo"]')!
        const wrap = document.querySelector<HTMLElement>('.menu-logo-wrap') ?? logo
        let stable = 0
        let lastW = -1
        const step = (): void => {
          const w = wrap.getBoundingClientRect().width
          stable = w === lastW ? stable + 1 : 0
          lastW = w
          if (stable < 6) {
            requestAnimationFrame(step)
            return
          }
          const t0 = performance.now()
          logo.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
          logo.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }))
          logo.click()
          // Svelte 的刷新是点击里排下的微任务，排在这一条之前，所以这一条跑起来时刷新已经做完。
          queueMicrotask(() => {
            const click = performance.now() - t0
            const frames: number[] = []
            const tick = (t: number): void => {
              frames.push(t - t0)
              if (t - t0 < 700) requestAnimationFrame(tick)
              else resolve({ click, t0, frames })
            }
            requestAnimationFrame(tick)
          })
        }
        requestAnimationFrame(step)
      }),
  )
  const calls = await page.evaluate(() => (window as unknown as { __owForced: ForcedCall[] }).__owForced)
  const sum = (from: number, to: number, pick: (c: ForcedCall) => boolean = () => true): number => calls.filter((c) => c.at >= raw.t0 + from && c.at < raw.t0 + to && pick(c)).reduce((s, c) => s + c.dur, 0)
  const logoRead = (c: ForcedCall): boolean => c.api === 'getBoundingClientRect'
  const fr = raw.frames.filter((t) => t >= 150 && t <= 460)
  const maxGap = fr.slice(1).reduce((m, t, i) => Math.max(m, t - fr[i]!), 0)
  const round = (x: number): number => Math.round(x * 10) / 10
  return {
    click: round(raw.click),
    clickForced: round(sum(-1, 50)),
    showForced: round(sum(150, 600, (c) => !logoRead(c))),
    logoReads: round(sum(150, 600, logoRead)),
    maxGap: round(maxGap),
    calls: calls.filter((c) => c.at >= raw.t0 - 1 && c.at < raw.t0 + 700).map((c) => ({ ...c, at: Math.round(c.at - raw.t0) })),
  }
}

async function freshPage(browser: Browser): Promise<Page> {
  const use = test.info().project.use
  const context = await browser.newContext({ baseURL: use.baseURL, storageState: use.storageState as never, viewport: use.viewport ?? undefined, locale: use.locale })
  return context.newPage()
}

function record(name: string, reading: Reading): void {
  test.info().annotations.push({ type: '163', description: `${name} ${JSON.stringify({ click: reading.click, clickForced: reading.clickForced, showForced: reading.showForced, logoReads: reading.logoReads, maxGap: reading.maxGap })}` })
  if (!ART) return
  fs.mkdirSync(ART, { recursive: true })
  fs.writeFileSync(path.join(ART, `163-${name}-${test.info().repeatEachIndex}.json`), JSON.stringify(reading, null, 1))
}

test.describe('163 点 logo：点击处理与工具栏第一次出现的强制样式 / 布局', () => {
  test('cold：新浏览器里第一次点 logo', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toInitial(page)
    const reading = await clickAndRead(page)
    record('cold', reading)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    expect(reading.click, `点击处理：${JSON.stringify(reading)}`).toBeLessThan(CLICK_BOUND_MS)
    expect(reading.showForced + reading.logoReads, `工具栏出现窗口内强制读合计：${JSON.stringify(reading.calls)}`).toBeLessThan(SHOW_FORCED_BOUND_MS)
    expect(errors).toEqual([])
  })

  test('warm：同一浏览器先走一遍展开，再在新上下文里点 logo', async ({ browser }) => {
    const first = await freshPage(browser)
    await toInitial(first)
    await clickAndRead(first)
    await first.context().close()

    const page = await freshPage(browser)
    const errors = collectPageErrors(page)
    await toInitial(page)
    const reading = await clickAndRead(page)
    record('warm', reading)
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    expect(reading.click, `点击处理：${JSON.stringify(reading)}`).toBeLessThan(CLICK_BOUND_MS)
    expect(reading.showForced + reading.logoReads, `工具栏出现窗口内强制读合计：${JSON.stringify(reading.calls)}`).toBeLessThan(SHOW_FORCED_BOUND_MS)
    expect(errors).toEqual([])
    await page.context().close()
  })
})
