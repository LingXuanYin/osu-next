// 163 / 169 / 170 共用：点主菜单 logo 之后，工具栏出现的那段时间（点击 → 200 ms 后工具栏展开 → 500 ms 滑入）里「强制样式 / 布局」的量法。
//
// 量法（163 起）：开机前（`addInitScript`）把会强制样式重算 / 布局的读接口包一层，记下每次调用的耗时与调用栈（`CSSStyleDeclaration.getPropertyValue`、
// `Element.getAnimations`、`document.getAnimations`、`getBoundingClientRect`、`getClientRects`、`offsetWidth` 等几何读取、`focus`、`scrollIntoView`）；
// 耗时 >= 0.3 ms 的才记，因为没有脏样式 / 脏布局时这些读接口只要几微秒，耗时大头就是它们顺带做掉的样式与布局。
// 冷 / 暖分档（`tools/local/README.md`「量长帧先分冷暖」）：cold = 新浏览器里的第一次；warm = 同一浏览器先走一遍再开新上下文。

import fs from 'node:fs'
import path from 'node:path'
import { expect, type Browser, type Page, type TestInfo } from '@playwright/test'

export interface ForcedCall {
  readonly api: string
  readonly dur: number
  readonly at: number
  readonly stack: string
}

/** 会被序列化进浏览器，不能引用外部标识符。 */
export function installForcedLayoutProbe(): void {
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

export interface Reading {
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

export async function toInitial(page: Page): Promise<void> {
  await page.addInitScript(installForcedLayoutProbe)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
}

/** 画面停稳（连续 6 帧 logo 尺寸不变）之后在一次 rAF 回调里点 logo，量点击处理与之后 600 ms 的强制读。 */
export async function clickAndRead(page: Page): Promise<Reading> {
  const raw = await page.evaluate(
    () =>
      new Promise<{ click: number; t0: number; frames: number[] }>((resolve) => {
        const logo = document.querySelector<HTMLElement>('[data-testid="menu-logo"]')!
        // 223：logo 的布局盒（`.menu-logo-wrap`）在动画途中是布局基准、不跟着变，看得见的尺寸是按钮带变换的盒子。
        const wrap = logo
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
          performance.mark('ow-click-t0')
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

export async function freshPage(browser: Browser, info: TestInfo): Promise<Page> {
  const use = info.project.use
  const context = await browser.newContext({ baseURL: use.baseURL, storageState: use.storageState as never, viewport: use.viewport ?? undefined, locale: use.locale })
  return context.newPage()
}

/** 把读数写进 annotation `<票号>` 与 `OW_ARTIFACT_DIR`。 */
export function recordReading(info: TestInfo, ticket: string, name: string, reading: Reading, extra: Record<string, unknown> = {}): void {
  info.annotations.push({
    type: ticket,
    description: `${name} ${JSON.stringify({ click: reading.click, clickForced: reading.clickForced, showForced: reading.showForced, logoReads: reading.logoReads, maxGap: reading.maxGap, ...extra })}`,
  })
  const art = process.env.OW_ARTIFACT_DIR
  if (!art) return
  fs.mkdirSync(art, { recursive: true })
  fs.writeFileSync(path.join(art, `${ticket}-${name}-${info.repeatEachIndex}.json`), JSON.stringify({ ...reading, ...extra }, null, 1))
}
