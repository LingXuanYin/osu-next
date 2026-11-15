// 59：选歌页脚三个按钮各自的强调色，以及按钮控制的浮层 / 弹层打开时按钮配色反转。
//
// 官方 `ScreenFooterButton.UpdateDisplay`（`ScreenFooterButton.cs:235-256`，pinned-b11b274d）：
//   - 强调色 `AccentColour`（`:48-58`）同时是底部强调条与图标的颜色，发光层 `glowBox` 恒用它（`:255`）；三个按钮各有自己的：Mods Lime1（`FooterButtonMods.cs:97`）、
//     Random Blue1（`FooterButtonRandom.cs:35`）、Options Purple1（`FooterButtonOptions.cs:41`）；
//   - `OverlayState == Visible`（Mods 浮层、Options 弹层打开期间，`FooterButtonOptions.Popover.cs:98-102`）时：底色 = 强调色，文字 / 图标 / 底条 = `colourProvider.Background6`（`:237-239`）；
//     悬停 `Lighten(0.2)` = RGB × 1.2（`:243-244`，framework `Color4Extensions.cs:106`）；颜色变化 150 ms OutQuint（`:246-253`）；
//   - 退出打开态从「开始关闭」那一刻算起，不等出场动效结束。
// 色值本仓自选（`docs/SPEC.md` §0），不得等于官方三个 hex；本 spec 读真实页面的计算样式（计算颜色、动画记录器），不读源码。
//
// 范围：只读 Mods / Random / Options 三个按钮（`.ss-footer-button` 的底色、文字、图标 `.ss-footer-button-icon`、底条 `::after`），不读页脚背景（43u / 49l）。
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { openLibrary } from './helpers/songSelect43m'
import { closeSongSelectMods, openSongSelectMods, openSongSelectOptions } from './helpers/songSelect43d'
import { SET_C, bgOsz } from './helpers/songSelect43q'

test.use({ viewport: { width: 1280, height: 720 } })
test.setTimeout(120_000)

const OUT_QUINT = 'cubic-bezier(0.23, 1, 0.32, 1)' // design/_tokens.css `--ease-out-quint`
const IDS = ['footer-mods', 'random-button', 'footer-options'] as const
type ButtonId = (typeof IDS)[number]

type Rgb = readonly [number, number, number]

/** 官方 `OsuColour.cs:434,422,416` 的 Lime1 / Blue1 / Purple1：本仓三个强调色都不得取这三个值。 */
const OFFICIAL: readonly Rgb[] = [
  [178, 255, 102],
  [102, 204, 255],
  [140, 102, 255],
]

interface Reading {
  /** 按钮自己的计算底色。 */
  bg: string
  /** 文字（`.ss-footer-button-text`）的计算颜色。 */
  text: string
  /** 图标（`.ss-footer-button-icon`）的计算颜色。 */
  icon: string
  /** 底部强调条（`::after`）的计算背景色。 */
  bar: string
  /** 发光层（`::before`）的计算背景。 */
  glow: string
  expanded: string | null
}

/** 同一次 evaluate（同一帧）里读完三个按钮。 */
function readAll(page: Page): Promise<Record<ButtonId, Reading>> {
  return page.evaluate((ids) => {
    const out: Record<string, unknown> = {}
    for (const id of ids) {
      const button = document.querySelector(`[data-testid="${id}"]`)!
      const icon = button.querySelector('.ss-footer-button-icon')!
      const text = button.querySelector('.ss-footer-button-text')!
      out[id] = {
        bg: getComputedStyle(button).backgroundColor,
        text: getComputedStyle(text).color,
        icon: getComputedStyle(icon).color,
        bar: getComputedStyle(button, '::after').backgroundColor,
        glow: getComputedStyle(button, '::before').backgroundImage,
        expanded: button.getAttribute('aria-expanded'),
      }
    }
    return out
  }, IDS as unknown as string[]) as Promise<Record<ButtonId, Reading>>
}

/** 四个颜色读数（底色 / 文字 / 图标 / 底条），不含发光层与 aria 状态。 */
const colours = (r: Reading): Pick<Reading, 'bg' | 'text' | 'icon' | 'bar'> => ({ bg: r.bg, text: r.text, icon: r.icon, bar: r.bar })

function parseColour(text: string): Rgb {
  const legacy = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(text)
  if (legacy) return [Number(legacy[1]), Number(legacy[2]), Number(legacy[3])]
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(text)
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255]
  throw new Error(`读不出颜色：${text}`)
}

/** 两个颜色是否是同一个（8 位取整的 ±1 内）。 */
function same(a: string, b: string, tolerance = 1): boolean {
  const x = parseColour(a)
  const y = parseColour(b)
  return x.every((v, i) => Math.abs(v - y[i]!) <= tolerance)
}

function hslOf([r, g, b]: Rgb): { h: number; s: number; l: number } {
  const rr = r / 255
  const gg = g / 255
  const bb = b / 255
  const max = Math.max(rr, gg, bb)
  const min = Math.min(rr, gg, bb)
  const d = max - min
  const l = (max + min) / 2
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  let h = 0
  if (d !== 0) {
    if (max === rr) h = ((gg - bb) / d) % 6
    else if (max === gg) h = (bb - rr) / d + 2
    else h = (rr - gg) / d + 4
  }
  return { h: (h * 60 + 360) % 360, s, l }
}

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number): number => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrast(a: string, b: string): number {
  const x = luminance(parseColour(a))
  const y = luminance(parseColour(b))
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** 色相的环形距离（度）。 */
const hueGap = (a: number, b: number): number => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

async function openCleanSongSelect(page: Page): Promise<void> {
  await openLibrary(page, [bgOsz(SET_C)], 1)
  await expect(page.getByTestId('footer-mods')).toBeEnabled({ timeout: 20_000 })
  await page.mouse.move(0, 0)
  await page.waitForTimeout(300)
}

/**
 * 「退出打开态从开始关闭那一刻算起，不等出场动效」（官方 `ScreenFooterButton.cs:235-256`）的检查，用**先后次序**而不是墙钟：
 * 页面里给按钮的 `aria-expanded` 挂 MutationObserver，它翻成非 `true` 的那一刻（观察者回调与改动同一个微任务检查点，DOM 还是改动当时的样子）记下浮层元素是否还挂着。
 * 浮层的出场动效期间元素仍挂着（500 ms 后才摘），所以「翻的时候浮层还在」= 没有等出场动效；颜色回到关闭态的时长由 59-D 读 150 ms OutQuint 的过渡参数担保。
 * 不用逐帧采样 + 「≤ 200 ms」：那条把帧间隔与主线程停顿都算进去（本机一次读到「回到关闭态」在 252 ms、远端槽 2 一次 241 ms，而过渡参数都没变），不是产品读数。
 */
async function observeCloseOrdering(page: Page, buttonTestId: string, overlayTestId: string): Promise<void> {
  await page.evaluate(
    ([button, overlay]) => {
      const w = window as unknown as { __flip59: { flipped: boolean; overlayMounted: boolean | null } }
      w.__flip59 = { flipped: false, overlayMounted: null }
      const el = document.querySelector(`[data-testid="${button}"]`)!
      new MutationObserver(() => {
        if (w.__flip59.flipped || el.getAttribute('aria-expanded') === 'true') return
        w.__flip59.flipped = true
        w.__flip59.overlayMounted = document.querySelector(`[data-testid="${overlay}"]`) !== null
      }).observe(el, { attributes: true, attributeFilter: ['aria-expanded'] })
    },
    [buttonTestId, overlayTestId],
  )
}

async function takeCloseOrdering(page: Page): Promise<{ flipped: boolean; overlayMounted: boolean | null }> {
  return page.evaluate(() => (window as unknown as { __flip59: { flipped: boolean; overlayMounted: boolean | null } }).__flip59)
}

/** 记录 `transitionrun`：到 `getAnimations()` 里取这条过渡的时长 / 延迟 / 缓动。`part` = 按钮自己 / 图标 / 文字 / 伪元素。 */
async function installTransitionRecorder(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __rec59?: unknown[]; __rec59On?: boolean }
    w.__rec59 = []
    if (w.__rec59On) return
    w.__rec59On = true
    document.addEventListener(
      'transitionrun',
      (event) => {
        const e = event as TransitionEvent
        const target = e.target as HTMLElement
        const pseudo = e.pseudoElement ?? ''
        const owner = target.closest('[data-testid]')?.getAttribute('data-testid') ?? ''
        if (!owner.startsWith('footer-') && owner !== 'random-button') return
        const anim = document
          .getAnimations()
          .filter((a): a is CSSTransition => a instanceof CSSTransition && a.transitionProperty === e.propertyName && (a.effect as KeyframeEffect | null)?.target === target && ((a.effect as KeyframeEffect).pseudoElement ?? '') === pseudo)
          .pop()
        // 同一帧里先后两次样式改动（悬停刚结束、接着 aria-expanded 翻）会让前一条过渡被后一条顶掉，事件到的时候它已经取消、`getAnimations()` 里找不到：
        // 那一条没有可读的参数，跳过（顶掉它的那一条自己会有记录）；「应有某某过渡」的断言仍要求至少一条能读到参数。
        if (!anim) return
        const timing = (anim.effect as KeyframeEffect | undefined)?.getTiming()
        const part = pseudo ? pseudo : target.classList.contains('ss-footer-button-icon') ? 'icon' : target.classList.contains('ss-footer-button-text') ? 'text' : target.getAttribute('data-testid') === owner ? 'button' : 'other'
        ;(w.__rec59 as unknown[]).push({ owner, part, property: e.propertyName, duration: Number(timing?.duration ?? Number.NaN), delay: Number(timing?.delay ?? Number.NaN), easing: timing?.easing ?? '' })
      },
      true,
    )
  })
}

interface TransitionRecord {
  owner: string
  part: 'button' | 'icon' | 'text' | '::after' | '::before' | 'other'
  property: string
  duration: number
  delay: number
  easing: string
}

async function takeTransitions(page: Page): Promise<TransitionRecord[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __rec59: unknown[] }
    const out = w.__rec59.slice()
    w.__rec59.length = 0
    return out as TransitionRecord[]
  })
}

/** 一条 `owner` 按钮的 `part` 上 `property` 的过渡：至少一条，且全部是 150 ms、无延迟、OutQuint。 */
function expectOutQuint150(recs: readonly TransitionRecord[], owner: string, part: TransitionRecord['part'], property: string, when: string): void {
  const found = recs.filter((r) => r.owner === owner && r.part === part && r.property === property)
  expect(found.length, `${when}：${owner} 的 ${part} 应有 ${property} 过渡（读到 ${recs.map((r) => `${r.owner}/${r.part}/${r.property}`).join(', ')}）`).toBeGreaterThan(0)
  for (const r of found) {
    expect(r.duration, `${when}：${owner} ${part} ${property} 150 ms`).toBe(150)
    expect(r.delay, `${when}：${owner} ${part} ${property} 无延迟`).toBe(0)
    expect(r.easing, `${when}：${owner} ${part} ${property} OutQuint`).toBe(OUT_QUINT)
  }
}

test('59-A 关闭态：三个按钮各有自己的强调色（底条两两不同、不取官方三个 hex、色族不变），图标与自己的底条同色，文字色不动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openCleanSongSelect(page)
  const closed = await readAll(page)

  const bars = IDS.map((id) => closed[id].bar)
  expect(new Set(bars).size, `三个底条颜色两两不同：${bars.join(' / ')}`).toBe(3)
  for (const id of IDS) {
    expect(closed[id].expanded === 'true', `${id} 没有任何面板打开`).toBe(false)
    for (const official of OFFICIAL) {
      const [r, g, b] = parseColour(closed[id].bar)
      expect([r, g, b].every((v, i) => Math.abs(v - official[i]!) < 0.5), `${id} 底条 ${closed[id].bar} 不得等于官方 rgb(${official.join(', ')})`).toBe(false)
    }
    expect(same(closed[id].icon, closed[id].bar, 0), `${id} 图标 ${closed[id].icon} 与自己的底条 ${closed[id].bar} 同色`).toBe(true)
  }
  // 色族（保持 Lime / Blue / Purple 三族；色值可微调）：黄绿 70–110°，天蓝 190–220°，紫 255–285°，且都是有色的颜色。
  const hue = (id: ButtonId): number => hslOf(parseColour(closed[id].bar)).h
  expect(hue('footer-mods'), `Mods 底条 ${closed['footer-mods'].bar} 是黄绿`).toBeGreaterThanOrEqual(70)
  expect(hue('footer-mods')).toBeLessThanOrEqual(110)
  expect(hue('random-button'), `Random 底条 ${closed['random-button'].bar} 是天蓝`).toBeGreaterThanOrEqual(190)
  expect(hue('random-button')).toBeLessThanOrEqual(220)
  expect(hue('footer-options'), `Options 底条 ${closed['footer-options'].bar} 是紫`).toBeGreaterThanOrEqual(255)
  expect(hue('footer-options')).toBeLessThanOrEqual(285)
  for (const id of IDS) expect(hslOf(parseColour(closed[id].bar)).s, `${id} 强调色有饱和度`).toBeGreaterThan(0.4)
  // 关闭态的文字色保持现状：三个按钮一样，且不是强调色。
  expect(same(closed['footer-mods'].text, closed['random-button'].text, 0)).toBe(true)
  expect(same(closed['footer-mods'].text, closed['footer-options'].text, 0)).toBe(true)
  for (const id of IDS) expect(same(closed[id].text, closed[id].bar, 4), `${id} 关闭态文字不是强调色`).toBe(false)
  expect(errors).toEqual([])
  // 拔线：三个按钮仍共用一个 `--ss-footer-accent` ⇒ 「两两不同」红；图标不读强调色 ⇒ 「图标与底条同色」红。
})

test('59-B Mods 浮层打开：Mods 按钮底色 = 自己的强调色，文字 / 图标 / 底条同色（浮层色相下最深的背景角色）且对比度 ≥ 4.5；悬停 = 强调色 × 1.2；点关闭时按钮立刻翻回关闭态、不等出场动效；Random / Options 不动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openCleanSongSelect(page)
  const closed = await readAll(page)

  await openSongSelectMods(page)
  await page.mouse.move(0, 0)
  await page.waitForTimeout(300) // ≥ 200 ms：颜色过渡（150 ms）与按钮悬停态的退出都已走完
  const open = await readAll(page)
  const mods = open['footer-mods']
  expect(mods.expanded).toBe('true')
  expect(same(mods.bg, closed['footer-mods'].bar, 1), `打开态底色 ${mods.bg} = 关闭态的底条（强调色）${closed['footer-mods'].bar}`).toBe(true)
  expect(same(mods.text, mods.icon, 1), `文字 ${mods.text} 与图标 ${mods.icon} 同色`).toBe(true)
  expect(same(mods.text, mods.bar, 1), `文字 ${mods.text} 与底条 ${mods.bar} 同色`).toBe(true)
  expect(contrast(mods.text, mods.bg), `文字 ${mods.text} 与底色 ${mods.bg} 的对比度`).toBeGreaterThanOrEqual(4.5)
  // 取的是浮层色相下的 Background6 = (s 0.1, l 0.1)（`overlayColourProvider.ts:79`），色相与此刻的页脚背景同属浮层色相。
  const deepest = hslOf(parseColour(mods.text))
  const footerHue = hslOf(parseColour(await page.getByTestId('song-select-footer').evaluate((el) => getComputedStyle(el).backgroundColor))).h
  expect(Math.abs(deepest.l - 0.1), `最深背景角色的明度 ${deepest.l.toFixed(3)}`).toBeLessThanOrEqual(0.015)
  expect(Math.abs(deepest.s - 0.1), `最深背景角色的饱和度 ${deepest.s.toFixed(3)}`).toBeLessThanOrEqual(0.03)
  expect(hueGap(deepest.h, footerHue), `最深背景角色的色相 ${deepest.h.toFixed(0)} 跟着浮层（页脚 ${footerHue.toFixed(0)}）`).toBeLessThanOrEqual(6)
  // Random / Options 此刻下沉隐藏，读数仍是关闭态的（官方只有 Mods 自己的按钮进入打开态）。
  expect(open['random-button'].expanded).toBeNull()
  expect(open['random-button'].bar, 'Random 底条不变').toBe(closed['random-button'].bar)
  expect(open['random-button'].icon, 'Random 图标不变').toBe(closed['random-button'].icon)

  // 悬停：底色 = 强调色 RGB × 1.2（截断到 255）。
  const box = (await page.getByTestId('footer-mods').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(300)
  const hovered = parseColour((await readAll(page))['footer-mods'].bg)
  const accent = parseColour(closed['footer-mods'].bar)
  accent.forEach((v, i) => expect(Math.abs(hovered[i]! - Math.min(255, v * 1.2)), `悬停底色第 ${i} 通道 ${hovered[i]} ≈ min(255, ${v} × 1.2)`).toBeLessThanOrEqual(2))
  await page.mouse.move(0, 0)
  await page.waitForTimeout(300)

  // 关闭：点关闭的那一刻按钮就翻回关闭态（`aria-expanded` 不再是 true），那时浮层还挂着（出场动效还没走完）；颜色随后的 150 ms OutQuint 过渡见 59-D。
  await observeCloseOrdering(page, 'footer-mods', 'mods-overlay')
  await page.getByTestId('footer-mods-close').click()
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  const ordering = await takeCloseOrdering(page)
  expect(ordering.flipped, 'Mods 按钮的 aria-expanded 在关闭时翻掉了').toBe(true)
  expect(ordering.overlayMounted, 'Mods 按钮翻回关闭态的那一刻浮层还挂着（不等出场动效结束）').toBe(true)
  expect(colours((await readAll(page))['footer-mods']), '出场动效结束后四个颜色读数都回到关闭态').toEqual(colours(closed['footer-mods']))
  expect(errors).toEqual([])
  // 拔线：没有 `[aria-expanded='true']` 的规则 ⇒ 打开态底色仍是 surface，第一条红；文字 / 图标 / 底条取别的色 ⇒ 同色或对比度红；悬停不乘 1.2 ⇒ 悬停断言红；
  //   关闭态等出场动效结束才翻（`aria-expanded` 绑在出场结束之后的状态上）⇒ 翻的时候浮层已摘，`overlayMounted` 红。
})

test('59-C Options 弹层打开：Options 按钮同样反转（默认配色下最深的背景角色），Mods / Random 读数不变；点关闭时按钮立刻翻回关闭态、不等出场动效', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openCleanSongSelect(page)
  const closed = await readAll(page)
  const footerBg = await page.getByTestId('song-select-footer').evaluate((el) => getComputedStyle(el).backgroundColor)

  await openSongSelectOptions(page)
  await page.mouse.move(0, 0)
  await page.waitForTimeout(300)
  const open = await readAll(page)
  const options = open['footer-options']
  expect(options.expanded).toBe('true')
  expect(same(options.bg, closed['footer-options'].bar, 1), `打开态底色 ${options.bg} = 关闭态的底条（强调色）${closed['footer-options'].bar}`).toBe(true)
  expect(same(options.text, options.icon, 1), `文字 ${options.text} 与图标 ${options.icon} 同色`).toBe(true)
  expect(same(options.text, options.bar, 1), `文字 ${options.text} 与底条 ${options.bar} 同色`).toBe(true)
  expect(contrast(options.text, options.bg), `文字 ${options.text} 与底色 ${options.bg} 的对比度`).toBeGreaterThanOrEqual(4.5)
  // 弹层开着页脚是默认配色：最深的背景角色不比默认页脚背景浅，色相仍是默认配色的（不是浮层的）。
  const deepest = hslOf(parseColour(options.text))
  const defaultFooter = hslOf(parseColour(footerBg))
  expect(deepest.l, `最深背景角色 ${options.text} 不比默认页脚背景 ${footerBg} 浅`).toBeLessThanOrEqual(defaultFooter.l + 0.015)
  expect(hueGap(deepest.h, defaultFooter.h), `最深背景角色的色相 ${deepest.h.toFixed(0)} 是默认配色的（${defaultFooter.h.toFixed(0)}）`).toBeLessThanOrEqual(6)
  // 其余两个按钮的读数不变。
  for (const id of ['footer-mods', 'random-button'] as const) {
    expect(open[id], `${id} 读数不变`).toEqual(closed[id])
  }
  expect(open['random-button'].expanded, 'Random 没有浮层，永远不进入打开态').toBeNull()

  await observeCloseOrdering(page, 'footer-options', 'options-panel')
  await page.getByTestId('footer-options-close').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  const ordering = await takeCloseOrdering(page)
  expect(ordering.flipped, 'Options 按钮的 aria-expanded 在关闭时翻掉了').toBe(true)
  expect(ordering.overlayMounted, 'Options 按钮翻回关闭态的那一刻弹层还挂着（不等出场动效结束）').toBe(true)
  expect(colours((await readAll(page))['footer-options']), '出场动效结束后四个颜色读数都回到关闭态').toEqual(colours(closed['footer-options']))
  expect(errors).toEqual([])
})

test('59-D 进入 / 退出打开态：按钮底色、文字、图标、底条的颜色变化都是 150 ms OutQuint、无延迟（Mods 与 Options 各一遍）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openCleanSongSelect(page)
  await installTransitionRecorder(page)

  // Mods：进入。
  await takeTransitions(page)
  await openSongSelectMods(page)
  const modsIn = await takeTransitions(page)
  expectOutQuint150(modsIn, 'footer-mods', 'button', 'background-color', 'Mods 进入')
  expectOutQuint150(modsIn, 'footer-mods', 'button', 'color', 'Mods 进入')
  expectOutQuint150(modsIn, 'footer-mods', 'icon', 'color', 'Mods 进入')
  expectOutQuint150(modsIn, 'footer-mods', '::after', 'background-color', 'Mods 进入')
  // Mods：退出（从点关闭钮的那一刻起，不等出场动效）。
  await page.getByTestId('footer-mods-close').click()
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  const modsOut = await takeTransitions(page)
  expectOutQuint150(modsOut, 'footer-mods', 'button', 'background-color', 'Mods 退出')
  expectOutQuint150(modsOut, 'footer-mods', 'button', 'color', 'Mods 退出')
  expectOutQuint150(modsOut, 'footer-mods', 'icon', 'color', 'Mods 退出')
  expectOutQuint150(modsOut, 'footer-mods', '::after', 'background-color', 'Mods 退出')
  await closeSongSelectMods(page)
  await page.mouse.move(0, 0)
  await page.waitForTimeout(300)

  // Options：进入与退出。
  await takeTransitions(page)
  await openSongSelectOptions(page)
  const optionsIn = await takeTransitions(page)
  expectOutQuint150(optionsIn, 'footer-options', 'button', 'background-color', 'Options 进入')
  expectOutQuint150(optionsIn, 'footer-options', 'button', 'color', 'Options 进入')
  expectOutQuint150(optionsIn, 'footer-options', 'icon', 'color', 'Options 进入')
  expectOutQuint150(optionsIn, 'footer-options', '::after', 'background-color', 'Options 进入')
  await page.getByTestId('footer-options-close').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)
  const optionsOut = await takeTransitions(page)
  expectOutQuint150(optionsOut, 'footer-options', 'button', 'background-color', 'Options 退出')
  expectOutQuint150(optionsOut, 'footer-options', 'button', 'color', 'Options 退出')
  expectOutQuint150(optionsOut, 'footer-options', 'icon', 'color', 'Options 退出')
  expectOutQuint150(optionsOut, 'footer-options', '::after', 'background-color', 'Options 退出')
  expect(errors).toEqual([])
  // 拔线：按钮 `transition` 里没有 `color` ⇒ `color` 条红；图标 / `::after` 没有各自的 `transition` ⇒ 对应条红；时长或缓动写错 ⇒ 150 / OutQuint 红。
})
