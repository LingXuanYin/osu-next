// 46f（DEBTS D270）：界面图标改用矢量图标后，页面上不再有由系统 emoji 字体或符号字体画的图标。
//
// 判据读渲染结果，与 46d 2b（`tests/46d2b-control-font.spec.ts`）同一套读法：每个非 ASCII 文字节点的父元素，
// 用 CDP `CSS.getPlatformFontsForNode` 读它实际由哪些平台字体画，不得含 Segoe UI Emoji、Segoe UI Symbol、
// Cambria Math、Arial、微软雅黑（YaHei）。CSS 生成内容（`::before`/`::after` 的 `content`）不是文字节点，
// 也一并读：把它的字符复制成一个隐藏的探针节点（同字族、字号、字重），读那个节点的平台字体。
// 每一屏的读数记进用例注解（JSON reporter 的 annotations），读数入证据。
// 非空前提：每一屏必须读到非 ASCII 文字节点，否则判据为空、用例会假绿。开场例外：模式图标出现的那一段里没有文字，
// 那一条的判据是结构性的（见该用例）。
// 矢量图标（SVG path）不经字体，读不到文字节点：这些位置另有结构断言——图标元素存在、尺寸非零；开场则断言容器里没有符号字符
// （没有字符，就没有字体可画它）。
//
// 覆盖（每屏一条用例）：主菜单（齿轮、开始游玩圆标）；开场（四个模式图标）；选歌页（难度行、页脚、排序，
// 打开难度面板右键菜单前后）；过渡屏（返回钮）；点唱机（浮层文字）；通知（关闭钮）；设置页；结算页（底栏与星级，46e 并入之后）。
// 拔线：在 `mut-copy` 副本里把任一换过的图标换回原字符，对应屏幕的用例必须红（读数见 46f 报告）。
import { test, expect, type Locator, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { globalSettled } from './helpers/songSelect43m'
import { collectPageErrors } from './helpers/pageErrors'
import { advanceLoaderClock, installLoaderClock, startFromSelect } from './helpers/loader16b'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { openRowMenu } from './helpers/panelMenu293'

/** 非 ASCII、且不是字母、数字、空白或 CJK 标点：符号、箭头、几何图形、数学运算符，以及其余的标点。 */
const SYMBOL_RE = /[^\u0000-\u007f\p{L}\p{N}\p{Z}　-〿＀-￯]/u
/** 不得画文字或图标的字体：系统 emoji、系统符号、数学字体、UA 控件字族 Arial、中文回落的微软雅黑。 */
const FORBIDDEN_FAMILY = /Segoe UI (Emoji|Symbol)|Cambria Math|^Arial$|YaHei|雅黑/i

const RESULT_TITLE = '46f results'
const RESULT_VERSION = '46f slider'
const RESULT_HEAD_MS = 2000
/** 同 46e：不按任何键，谱面打到这个时刻即进结算。 */
const RESULTS_READ_MS = 6300

const DEMO_OSZ = demoOszPayload('osu')

interface Reading {
  screen: string
  /** 节点的标签与第一个类名；伪元素以 `::before` / `::after` 结尾。 */
  desc: string
  text: string
  /** 符号字符的码位（逐个列出）；没有符号字符的节点为空串。 */
  symbols: string
  /** 这个节点实际由哪些平台字体画。 */
  fonts: string[]
}

/** 本屏每个渲染中的非 ASCII 文字节点与伪元素内容：描述、文字、符号码位、它实际由哪些平台字体画。 */
async function probeFonts(page: Page, screen: string): Promise<Reading[]> {
  const marked = await page.evaluate((symbolSource: string) => {
    const symbol = new RegExp(symbolSource, 'u')
    const nonAscii = /[^\u0000-\u007f]/u
    const w = window as unknown as { __probeSeq?: number }
    const nextId = (): number => {
      const id = (w.__probeSeq ?? 0) + 1
      w.__probeSeq = id
      return id
    }
    const describe = (el: Element): string => {
      const first = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : ''
      return el.tagName.toLowerCase() + (first ? `.${first}` : '')
    }
    const symbolsOf = (s: string): string[] => {
      const out: string[] = []
      for (const ch of s) {
        if (symbol.test(ch)) out.push(`U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`)
      }
      return out
    }
    type Entry = { id: number; desc: string; text: string; symbols: string[] }
    const entries = new Map<Element, Entry>()
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const s = node.textContent ?? ''
      const parent = node.parentElement
      if (!parent || !nonAscii.test(s)) continue
      let entry = entries.get(parent)
      if (!entry) {
        entry = { id: nextId(), desc: describe(parent), text: '', symbols: [] }
        entries.set(parent, entry)
        parent.setAttribute('data-probe-id', String(entry.id))
      }
      entry.text = `${entry.text} ${s.trim()}`.trim()
      entry.symbols.push(...symbolsOf(s))
    }
    const out: Entry[] = Array.from(entries.values())
    // 伪元素的生成内容不是文字节点：复制一个隐藏的探针节点（同字族、字号、字重、字形），读它的平台字体。
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      for (const which of ['::before', '::after'] as const) {
        const cs = getComputedStyle(el, which)
        const raw = cs.content
        if (cs.display === 'none' || raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) continue
        const text = raw.slice(1, -1)
        if (!nonAscii.test(text)) continue
        const probe = document.createElement('span')
        probe.setAttribute('data-probe-clone', '')
        probe.textContent = text
        probe.style.cssText = `position:fixed;left:0;top:0;opacity:0;pointer-events:none;font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};font-style:${cs.fontStyle};letter-spacing:${cs.letterSpacing}`
        document.body.appendChild(probe)
        const id = nextId()
        probe.setAttribute('data-probe-id', String(id))
        out.push({ id, desc: `${describe(el)}${which}`, text: `"${text}"`, symbols: symbolsOf(text) })
      }
    }
    return out.map((e) => ({ id: e.id, desc: e.desc, text: e.text.slice(0, 40), symbols: e.symbols.join(' ') }))
  }, SYMBOL_RE.source)

  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
    const readings: Reading[] = []
    for (const m of marked) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-probe-id="${m.id}"]` })
      if (!nodeId) continue
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
      // 不渲染（display:none）的节点没有平台字体，不算进读数。
      if (fonts.length === 0) continue
      readings.push({ screen, desc: m.desc, text: m.text, symbols: m.symbols, fonts: fonts.map((f: { familyName: string }) => f.familyName) })
    }
    return readings
  } finally {
    await cdp.detach()
    await page.evaluate(() => document.querySelectorAll('[data-probe-clone]').forEach((n) => n.remove()))
  }
}

function offenders(readings: readonly Reading[]): string[] {
  return readings
    .filter((r) => r.fonts.some((f) => FORBIDDEN_FAMILY.test(f)))
    .map((r) => `${r.desc}「${r.text}」符号 ${r.symbols || '（无）'} 由 ${r.fonts.filter((f) => FORBIDDEN_FAMILY.test(f)).join(' / ')} 画`)
}

/** 本屏的读数记进用例注解（读数入证据）；要求非空，且没有节点由禁止的字体画。 */
async function expectFontClean(page: Page, screen: string): Promise<void> {
  const readings = await probeFonts(page, screen)
  test.info().annotations.push({
    type: 'font-probe',
    description: JSON.stringify({ screen, nodes: readings.map((r) => ({ desc: r.desc, text: r.text, symbols: r.symbols, fonts: r.fonts })) }),
  })
  expect(readings.length, `${screen}：应读到非 ASCII 文字节点（否则判据为空）`).toBeGreaterThan(0)
  expect(offenders(readings), `${screen}：由禁止的字体画出的文字节点`).toEqual([])
}

/** 矢量图标（SVG path，不经字体）：容器里有且只有一个这样的图标，尺寸非零。 */
async function expectIcon(scope: Locator, selector: string, label: string): Promise<void> {
  const icon = scope.locator(selector)
  await expect(icon, `${label}：应有矢量图标 ${selector}`).toHaveCount(1)
  const box = await icon.boundingBox()
  expect(box !== null && box.width > 0 && box.height > 0, `${label}：图标尺寸应非零，实际 ${JSON.stringify(box)}`).toBe(true)
}

/** 导入示例谱面，展开它的集合，让难度行（星级）进入渲染。 */
async function importDemoAndExpand(page: Page): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSZ)
  await page.getByTestId('beatmap-set').first().waitFor({ state: 'visible', timeout: 60_000 })
  await page.getByTestId('beatmap-set').first().click()
  await globalSettled(page)
  await expect(page.getByTestId('beatmap-row').first()).toBeVisible()
  await page.waitForTimeout(1200) // 字体与列表落定（同 46d 2b）
}

async function openMenu(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('menu-button-play')).toHaveClass(/is-expanded/)
  await expect(page.getByTestId('menu-button-settings')).toHaveClass(/is-expanded/)
}

/** 同 46e 的夹具：一个会打到 6.3 s 的滑条，不按键即进结算。 */
function buildResultsOsz(setId: number): Buffer {
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[TimingPoints]
0,2000,4,2,0,100,1,0

[Metadata]
Title:${RESULT_TITLE}
TitleUnicode:${RESULT_TITLE}
Artist:46f-artist
ArtistUnicode:46f-artist
Creator:46f-mapper
Version:${RESULT_VERSION}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:0.4
SliderTickRate:1

[HitObjects]
256,192,${RESULT_HEAD_MS},2,0,L|336:192,1,80
`
  const wavDataUri = synthSoundDataUri({ durationMs: 10000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ '46f.osu': new TextEncoder().encode(osu), 'audio.wav': wavBytes }))
}

test('主菜单：设置钮的齿轮与开始游玩钮的圆标是矢量图形；周围的文字不由符号字体画', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openMenu(page)
  await page.waitForTimeout(600) // 展开动画落定
  await expectFontClean(page, '主菜单')
  await expectIcon(page.getByTestId('menu-button-settings'), 'svg[data-icon="cog"]', '设置钮')
  await expectIcon(page.getByTestId('menu-button-play'), 'svg.mm-play-mark', '开始游玩钮')
  expect(errors).toEqual([])
})

test('开场：四个模式图标是 RulesetIcon 的矢量形状；它们出现的那一段里，所在容器没有符号字符', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('intro-rulesets')).toBeVisible({ timeout: 10_000 })
  // 模式图标只在 1450–2080 ms 之间可见（introTimeline.ts），这段里一次读完结构，不另外等待。
  const structure = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="intro-rulesets"]')
    if (!root) return null
    return {
      text: (root.textContent ?? '').trim(),
      icons: Array.from(root.querySelectorAll('[data-testid="ruleset-icon"]')).map((el) => {
        const r = el.getBoundingClientRect()
        return { mode: el.getAttribute('data-mode') ?? '', w: r.width, h: r.height }
      }),
    }
  })
  test.info().annotations.push({ type: 'font-probe', description: JSON.stringify({ screen: '开场（模式图标）', structure }) })
  expect(structure, '开场模式图标应在渲染中').not.toBeNull()
  expect(structure!.icons.map((i) => i.mode), '四个模式按 osu、taiko、catch、mania 排列').toEqual(['osu', 'taiko', 'catch', 'mania'])
  for (const icon of structure!.icons) expect(icon.w > 0 && icon.h > 0, `模式 ${icon.mode} 的图标尺寸非零`).toBe(true)
  expect(SYMBOL_RE.test(structure!.text), `开场模式图标容器里不应有符号字符，实际「${structure!.text}」`).toBe(false)
  expect(errors).toEqual([])
})

test('选歌页：难度行、页脚、排序的图标不由符号字体画；打开难度面板右键菜单之后同样', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await importDemoAndExpand(page)
  const row = page.getByTestId('beatmap-row').first()
  await expectFontClean(page, '选歌页')
  await expectIcon(page.getByTestId('footer-back'), 'svg[data-icon="chevron-left"]', '选歌页返回钮')
  await expectIcon(page.getByTestId('sort-direction'), 'svg[data-icon="arrow-up"], svg[data-icon="arrow-down"]', '排序方向钮')
  await expectIcon(page.getByTestId('footer-mods'), 'svg[data-icon="exchange-alt"]', 'Mods 钮')
  await expectIcon(page.getByTestId('random-button'), 'svg[data-icon="random"]', 'Random 钮')
  await expectIcon(page.getByTestId('footer-options'), 'svg[data-icon="cog"]', 'Options 钮')
  await expectIcon(page.getByTestId('selected-star'), 'svg[data-icon="star"]', '选中难度的星级')
  await expectIcon(row.getByTestId('row-star'), 'svg[data-icon="star"]', '难度行的星级')
  // 收藏 / 隐藏这些动作在右键菜单里。
  await openRowMenu(page, row)
  await expectFontClean(page, '选歌页（难度面板右键菜单展开）')
  expect(errors).toEqual([])
})

test('过渡屏：返回钮的箭头是 chevron-left 矢量图标；文字不由符号字体画', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  // 手动时钟：过渡屏停在载入中，返回钮不会在探针读之前收走（16b 同法，必须排在第一次 goto 之前）。
  await installLoaderClock(page)
  await gotoSongSelect(page)
  await importDemoAndExpand(page)
  await startFromSelect(page)
  await advanceLoaderClock(page, 400)
  const back = page.getByTestId('loader-back')
  await expect(back).toBeVisible({ timeout: 20_000 })
  await expect(back).toHaveText('返回')
  await expectIcon(back, 'svg[data-icon="chevron-left"]', '过渡屏返回钮')
  await expectFontClean(page, '过渡屏')
  expect(errors).toEqual([])
})

test('点唱机：浮层里的文字不由符号字体画', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await expectFontClean(page, '点唱机')
  expect(errors).toEqual([])
})

test('通知：完成态卡片的关闭钮是 check 矢量图标；卡片上的文字不由符号字体画', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSZ)
  // 38h：进行中的进度卡也画关闭钮（图标是 times，点它是取消导入，由 `38h-import-progress.spec.ts` 读）；这里读完成态卡的关闭钮，所以要等导入完成。
  // 原值 → 新值：`getByTestId('notification-dismiss').first()` → 只取 `data-state="done"` 的卡的关闭钮。理由：进行中的卡现在也有关闭钮，`first()` 会先落在它身上（times），等不到 check。
  const dismiss = page.locator('[data-testid="notification-item"][data-state="done"]').getByTestId('notification-dismiss')
  await expect(dismiss).toBeVisible({ timeout: 60_000 })
  await expectIcon(dismiss, 'svg[data-icon="check"]', '通知关闭钮')
  await expectFontClean(page, '通知')
  expect(errors).toEqual([])
})

test('设置页：文字与控件不由符号字体画', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openMenu(page)
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.waitForTimeout(600)
  await expectFontClean(page, '设置页')
  expect(errors).toEqual([])
})

test('结算页：底栏与成绩卡不由符号字体画；星级是 star 矢量图标', async ({ page }) => {
  test.setTimeout(180_000)
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '46f-results.osz', mimeType: 'application/octet-stream', buffer: buildResultsOsz(946301) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await startFromSelect(page)
  await waitForGameplayPlaying(page)
  await waitUntilTrackTime(page, RESULTS_READ_MS)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })
  await expectIcon(page.getByTestId('results-stars'), 'svg[data-icon="star"]', '结算页星级')
  await expectFontClean(page, '结算页')
  expect(errors).toEqual([])
})
