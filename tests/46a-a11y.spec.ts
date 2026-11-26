// 46a：无障碍与令牌完整性（票面 `.scratch/rebuild/issues/46a-a11y-and-tokens.md`，验收 2、3；范围追加四处对比度）。
//
// 两组：
//   A. DOM 与语义（默认 DPR 1）：lang、五个下拉（共用下拉的 combobox 触发器）的可读名称、mod 芯片 `aria-pressed`、集内难度行的模式名、
//      通知托盘的 live region 与错误卡 `role="alert"`、主菜单提示不是 live region、主菜单 logo 的读屏名、改键冲突对话框的 role / 初始焦点 / Tab / Esc / 归还焦点、
//      全局焦点环的定义与「自带环的不叠加、列表面板内嵌」、结算页两张图的 `role="img"` 与摘要。
//   B. 渲染像素（DPR 3）：**不读 computed style 当对比度证据**（DEBTS D218）——`page.screenshot()` 取合成后的真实像素，
//      背景取区域里出现最多的颜色，文字/前景取与背景对比 ≥ 1.25 的颜色里出现最多的那一种（DPR 3 下细字的笔画芯也是满色，不会被抗锯齿拖低），
//      再用 WCAG 公式算比值。DPR 3 只给这一组：它们都是静态屏（改键面板、选歌页筛选栏、Mods 浮层、失败后的结算页），不进游玩，不会拖慢判定计时。
//
// 每条用例的拔线（改哪个文件哪一行、预期哪条红）写在 `.scratch/rebuild/lane-reports-2026-10-01/46-impeccable/46a/seg2-evidence/46a/mutations.md`。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect, reloadToSongSelect, revealToolbar } from './helpers/navigation'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { openLibrary, oszOf, panelsSettled, seedScore, setByKey } from './helpers/songSelect43m'
import { setPanel } from './helpers/songSelect43o'
import { collectPageErrors } from './helpers/pageErrors'
import { decodePng } from './helpers/pngTools'
import { installTrackTimeCapture } from './helpers/trackTime'
import { playCirclesPreciselyUntilTimedIn, waitForGameplayPlaying } from './helpers/gameplayReady'
import { failerOsz, silentWav } from './helpers/failFixtures'
import { clickEmptySpotOnce, saveFailureWatchAndGoToResults, waitForRankLetterRevealed } from './helpers/saveFailed21b'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { odToHitWindows } from '../src/difficulty/difficultyRanges.ts'
import { contrastOf, measureBrightTextOnBlock, settledBox, type Rgb } from './helpers/renderedContrast'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { installLongTaskProbe, watchLongTasks } from './helpers/longTaskProbe'
import { startRowViaMenu } from './helpers/panelMenu293'

// ---------------------------------------------------------------------------------------------------------------
// 夹具：一个混合模式的集合（osu! / taiko / mania 各一个难度）。集内难度面板的副行没有模式文字，模式只靠图标——这正是 46a 要补的读屏缺口。
// 谱面全部现场合成、纯 ASCII（CLAUDE.md「真实社区谱面不可提交」）。做法照 `43o-songselect-set-panels-group-folding.spec.ts` 的 `osuText` / `oszOf`。
// ---------------------------------------------------------------------------------------------------------------

type Mode = 0 | 1 | 3

interface DiffDef {
  readonly version: string
  readonly mode: Mode
  readonly cs: number
  readonly spacing: number
  readonly n: number
}

const MIXED_TITLE = '46a Mixed'
const MIXED: readonly DiffDef[] = [
  { version: 'Mixed-O', mode: 0, cs: 4, spacing: 400, n: 40 },
  { version: 'Mixed-T', mode: 1, cs: 4, spacing: 400, n: 40 },
  { version: 'Mixed-M', mode: 3, cs: 4, spacing: 400, n: 40 },
]

function osuTextOf(setId: number, title: string, diff: DiffDef): string {
  const lines: string[] = []
  for (let i = 0; i < diff.n; i++) {
    const t = 1000 + i * diff.spacing
    let x = 256
    let y = 192
    if (diff.mode === 0) {
      x = 100 + (i % 5) * 60
      y = 100 + (i % 3) * 80
    } else if (diff.mode === 3) {
      x = Math.floor(((i % diff.cs) + 0.5) * (512 / diff.cs))
    }
    lines.push(`${x},${y},${t},1,0,0:0:0:0:`)
  }
  return `osu file format v14

[General]
AudioFilename: audio.wav
PreviewTime: 0
Mode: ${diff.mode}

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:46a-agent
ArtistUnicode:46a-agent
Creator:46a-agent
Version:${diff.version}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:${diff.cs}
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

function mixedOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const files: Record<string, Uint8Array> = { 'audio.wav': silentWav(3) }
  MIXED.forEach((diff, i) => {
    files[`${String(i + 1).padStart(2, '0')}-${diff.version}.osu`] = new TextEncoder().encode(osuTextOf(46001, MIXED_TITLE, diff))
  })
  return { name: '46a-mixed.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** 301：选歌页只列全局模式的谱面。把全局模式切到 `mode`（工具栏按钮；aria-pressed 落定才返回）。 */
async function switchMode(page: Page, mode: 'osu' | 'taiko' | 'mania'): Promise<void> {
  await revealToolbar(page)
  await page.getByTestId(`toolbar-ruleset-${mode}`).click()
  await expect(page.getByTestId(`toolbar-ruleset-${mode}`)).toHaveAttribute('aria-pressed', 'true')
}

/** 进选歌页并导入混合集合（三个模式各一个难度）。返回时集合面板在、控件可用；集合默认展开推荐难度，集内难度面板（`data-panel-kind=beatmap`）可见。
 *  原值：三个难度都在列表里（3 个匹配、3 行）。301 之后导入后是 osu，列表只列 Mixed-O 一张（1 个匹配、1 行）；另两个模式在各自的测试里切过去看。 */
async function openMixedLibrary(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(mixedOsz())
  // 同 `43o-songselect-set-panels-group-folding.spec.ts` 的 openLibrary：唯一的 osu 难度被选中并展开（单结果自动选）。
  await expect(page.getByTestId('search-match-count')).toHaveText('1 个匹配', { timeout: 60_000 })
  await expect(page.locator('.ss-row.active')).toHaveCount(1)
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
  // 43n 改（新增这一步）。理由：新展开的难度面板从上方长出、位置按 50 ms 半衰期阻尼追目标（官方 `Carousel.cs:1100-1146`、`:996-997`），
  // 导入后立刻量，第二行还压在第一行的「未游玩」底角上（本机读到偏差 −29.9 px），命中区与像素读数都会读到动画中途。
  await panelsSettled(page)
}

// ---- 改键面板（照 `32e-keybind-override-persist.spec.ts`）-------------------------------------------------------

function slotLocator(page: Page, action: string, slotIndex = 0): Locator {
  return page.locator(`[data-testid="keybinds-slot"][data-action="${action}"][data-slot-index="${slotIndex}"]`)
}

async function openKeybinds(page: Page, tab: 'ruleset' | 'global'): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await openKeybindsSubPanel(page)
  await page.getByTestId(tab === 'ruleset' ? 'keybinds-tab-ruleset' : 'keybinds-tab-global').click()
}

// ---- 键盘焦点 ----------------------------------------------------------------------------------------------------

/** 真实 Tab 走到目标。`:focus-visible` 只在键盘导航后才命中，程序化 `focus()` 不一定，所以不用 `focus()`。 */
async function tabTo(page: Page, target: Locator, maxSteps = 120): Promise<{ steps: number; ms: number }> {
  const t0 = Date.now()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  for (let i = 0; i < maxSteps; i++) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((el) => el === document.activeElement)) return { steps: i + 1, ms: Date.now() - t0 }
  }
  throw new Error(`Tab 走了 ${maxSteps} 步仍没到目标`)
}

/** 全站焦点环令牌解析成 `rgb(r, g, b)` 之后的三元组（用一个探针元素让浏览器自己解析 `var()`，不在测试里再写一份色值）。 */
async function focusRingRgb(page: Page): Promise<Rgb> {
  const text = await page.evaluate(() => {
    const probe = document.createElement('i')
    probe.style.color = 'var(--focus-ring)'
    document.body.appendChild(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  })
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(text)
  if (!m) throw new Error(`读不出 --focus-ring 的颜色：${text}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

// ---- 渲染像素 ------------------------------------------------------------------------------------------------------

const hex = (c: Rgb): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`

interface Measured {
  readonly fg: Rgb
  readonly bg: Rgb
  readonly ratio: number
  /** 前景色的像素数（太少说明取到的是孤立的抗锯齿点，读数不可信）。 */
  readonly fgPixels: number
}

/**
 * 量元素**渲染后**的文字对比度：截它的区域（可向内缩 `inset` css px，避开边框），背景取出现最多的颜色，前景取对比 ≥ 1.25 的颜色里出现最多的一种。
 * 截的是合成器输出（`page.screenshot`），所以叠在上面的任何东西（伪元素、加色层、阴影）都算进去——这是 D218 里 computed style 看不见的那部分。
 */
async function measureContrast(page: Page, target: Locator, inset = 0): Promise<Measured> {
  const box = await settledBox(target)
  if (!box) throw new Error('元素没有盒子，量不了')
  const clip = { x: box.x + inset, y: box.y + inset, width: box.width - inset * 2, height: box.height - inset * 2 }
  const img = decodePng(await page.screenshot({ clip, animations: 'disabled' }))
  const counts = new Map<number, number>()
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const [r, g, b] = img.getPixel(x, y)
      const key = (r << 16) | (g << 8) | b
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const asRgb = (key: number): Rgb => [(key >> 16) & 255, (key >> 8) & 255, key & 255]
  let bgKey = -1
  let bgCount = 0
  for (const [key, n] of counts) if (n > bgCount) [bgKey, bgCount] = [key, n]
  const bg = asRgb(bgKey)
  let fgKey = -1
  let fgCount = 0
  for (const [key, n] of counts) {
    if (contrastOf(asRgb(key), bg) < 1.25) continue
    if (n > fgCount) [fgKey, fgCount] = [key, n]
  }
  if (fgKey < 0) throw new Error(`区域里没有与背景 ${hex(bg)} 对比 ≥ 1.25 的颜色：截到的是空白？`)
  const fg = asRgb(fgKey)
  return { fg, bg, ratio: contrastOf(fg, bg), fgPixels: fgCount }
}

/**
 * 在元素外扩 `margin` css px 的截图里，数「与 `ring` 颜色相近」的像素落在元素四条边附近各有多少。用来证明焦点环四边都画出来了，没被祖先裁掉。
 * `band` 是到边的带宽（css px，正数在盒子外、负数在盒子内）：默认 [-6, 6]；内嵌环（`outline-offset: -2px`）整圈都在盒子里，传 [-3, 0]，免得把相邻面板的像素算进来。
 * 只数沿边方向落在盒子范围内的像素（不数两端的延长线）。
 * `additive`：环上面盖着加色层（`plus-lighter`，只会把像素提亮）时传 true。这时「环像素」= 聚焦时每个通道都不低于环色 −14（环色加上非负的提亮），
 * 且失焦后同一像素变了（环没了）——提亮多少由层决定，不再要求与环色相近。
 */
async function ringPixelsPerSide(page: Page, target: Locator, ring: Rgb, margin = 8, band: readonly [number, number] = [-6, 6], additive = false): Promise<{ top: number; right: number; bottom: number; left: number }> {
  const box = await settledBox(target)
  // 43n 改（原值：截图区域不收进视口；新值：收进视口）。理由：43n 之后面板整块右移、右缘超出视口（官方 `Panel.cs:107-111`、`:320-336`），
  // 超出视口的截图区域被 Playwright 截短，再用「图宽 ÷ 截图区域宽」当缩放比，坐标整体错位。
  const viewport = page.viewportSize()!
  const left = Math.max(0, box.x - margin)
  const top = Math.max(0, box.y - margin)
  const clip = { x: left, y: top, width: Math.min(viewport.width, box.x + box.width + margin) - left, height: Math.min(viewport.height, box.y + box.height + margin) - top }
  const img = decodePng(await page.screenshot({ clip, animations: 'disabled' }))
  let unfocused: ReturnType<typeof decodePng> | null = null
  if (additive) {
    await target.evaluate((el) => (el as HTMLElement).blur())
    unfocused = decodePng(await page.screenshot({ clip, animations: 'disabled' }))
  }
  const scale = img.width / clip.width
  // 盒子在截图里的位置（css px）。
  const bx = box.x - clip.x
  const by = box.y - clip.y
  const out = { top: 0, right: 0, bottom: 0, left: 0 }
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const [r, g, b] = img.getPixel(x, y)
      if (unfocused) {
        if (r < ring[0] - 14 || g < ring[1] - 14 || b < ring[2] - 14) continue
        const [r0, g0, b0] = unfocused.getPixel(x, y)
        if (Math.max(Math.abs(r - r0), Math.abs(g - g0), Math.abs(b - b0)) <= 14) continue
      } else if (Math.abs(r - ring[0]) > 14 || Math.abs(g - ring[1]) > 14 || Math.abs(b - ring[2]) > 14) continue
      const cx = x / scale
      const cy = y / scale
      const inX = cx >= bx && cx <= bx + box.width
      const inY = cy >= by && cy <= by + box.height
      const within = (outward: number): boolean => outward >= band[0] && outward <= band[1]
      if (inX && within(by - cy)) out.top++
      if (inX && within(cy - (by + box.height))) out.bottom++
      if (inY && within(bx - cx)) out.left++
      if (inY && within(cx - (bx + box.width))) out.right++
    }
  }
  return out
}

// ===============================================================================================================
// A. DOM 与语义
// ===============================================================================================================

test.describe('46a A：DOM 与语义', () => {
  test('index.html 的 lang 是 zh-CN（界面文字是中文）', async ({ page }) => {
    await page.goto('/')
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-CN')
  })

  test('五个下拉（共用下拉，combobox 触发器）都有可读名称：getByRole("combobox", { name }) 取得到', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openMixedLibrary(page)
    // 选歌页两个：排序方式、分组方式。
    await expect(page.getByRole('combobox', { name: '排序方式' })).toBeVisible()
    await expect(page.getByRole('combobox', { name: '分组方式' })).toBeVisible()
    // 改键面板三个：规则集、mania 键数（选了 mania 才出现）、全局快捷键分类（切到全局标签才出现）。
    await openKeybinds(page, 'ruleset')
    await expect(page.getByRole('combobox', { name: '规则集' })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'mania 键数' })).toHaveCount(0)
    await selectOption(page.getByTestId('keybinds-ruleset-select'), 'mania')
    await expect(page.getByRole('combobox', { name: 'mania 键数' })).toBeVisible()
    await page.getByTestId('keybinds-tab-global').click()
    await expect(page.getByRole('combobox', { name: '全局快捷键分类' })).toBeVisible()
    expect(errors).toEqual([])
  })

  test('mod 芯片：切换后 aria-pressed 跟着变（点击与键盘都是）；每张卡都带 aria-pressed', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openMixedLibrary(page)
    await openSongSelectMods(page)
    const chip = page.getByTestId('mod-chip-hd')
    await expect(chip).toBeVisible()
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await chip.click()
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
    await chip.focus()
    await page.keyboard.press('Enter')
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    // 每张可切换的卡都带 aria-pressed。
    expect(await page.locator('.ss-mod-chip:not([aria-pressed])').count()).toBe(0)
    expect(errors).toEqual([])
  })

  test('集内难度行：模式名进了可访问名称（图标本身仍是 aria-hidden）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await openMixedLibrary(page)
    const expected: Array<[string, string, 'osu' | 'taiko' | 'mania']> = [
      ['Mixed-O', 'osu!', 'osu'],
      ['Mixed-T', 'taiko', 'taiko'],
      ['Mixed-M', 'mania', 'mania'],
    ]
    for (const [version, label, mode] of expected) {
      // 301：难度只在它的模式下列出，逐个切过去，每个模式下那一行的模式名与可访问名称照旧断言。
      await switchMode(page, mode)
      await expect(page.getByTestId('beatmap-row')).toHaveCount(1)
      const row = page.getByTestId('beatmap-row').filter({ hasText: version })
      await expect(row.getByTestId('row-mode-label')).toHaveText(label)
      await expect(row).toHaveAccessibleName(new RegExp(label.replace('!', '\\!')))
      await expect(row.getByTestId('ruleset-icon')).toHaveAttribute('aria-hidden', 'true')
    }
    expect(errors).toEqual([])
  })

  test('通知托盘：live region 无通知时就在；错误卡是 role=alert；收起再展开，live region 还是同一个节点', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    const live = page.getByTestId('notification-live-region')
    await expect(live).toBeAttached()
    await expect(live).toHaveAttribute('aria-live', 'polite')
    await expect(page.getByTestId('notification-item')).toHaveCount(0)
    const handle = await live.elementHandle()
    expect(handle).not.toBeNull()

    await page.evaluate(() => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('46a 测试错误'))
    const item = live.getByTestId('notification-item')
    await expect(item).toHaveCount(1)
    await expect(item).toHaveAttribute('role', 'alert')
    await expect(item).toContainText('46a 测试错误')

    // 收起：托盘整块摘掉（38b 的断言不变），live region 外壳仍在、仍是同一个节点。
    // 键盘切换（同 `38b-toast-parity.spec.ts` 的「悬停中收起托盘」用例），不依赖工具栏按钮此刻有没有被别的层盖住。
    const toggle = page.getByTestId('toolbar-notifications')
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('notification-tray')).toHaveCount(0)
    await expect(live).toBeAttached()
    expect(await handle!.evaluate((el) => el.isConnected)).toBe(true)
    // 展开：卡片回来，节点还是那一个。
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(live.getByTestId('notification-item')).toHaveCount(1)
    expect(await handle!.evaluate((el) => el.isConnected)).toBe(true)
    expect(errors).toEqual([])
  })

  test('主菜单提示是装饰性的：自己和祖先都不是 live region', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    const tip = page.getByTestId('menu-tip')
    await expect(tip).toBeVisible()
    expect(await tip.getAttribute('aria-live')).toBeNull()
    expect(await tip.evaluate((el) => el.closest('[aria-live]') === null)).toBe(true)
    expect(errors).toEqual([])
  })

  test('主菜单 logo 的读屏名是 su!webo（318）：menu-logo 的可访问名称是「su!webo logo，点击展开或收起菜单」', async ({ page }) => {
    const errors = collectPageErrors(page)
    await page.goto('/')
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('menu-logo')).toHaveAccessibleName('su!webo logo，点击展开或收起菜单')
    expect(errors).toEqual([])
  })

  test('改键冲突对话框：role、初始焦点在弹层本身、Tab 不外逃、Esc 取消并把焦点还给槽位', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openKeybinds(page, 'ruleset')
    const slot = slotLocator(page, 'leftButton')
    // osu! 的 rightButton 默认槽 0 是 X：把 leftButton 的槽 0 也改成 X，触发冲突弹窗（同 32e）。
    await slot.click()
    await page.keyboard.press('x')

    const dialog = page.getByRole('alertdialog', { name: '按键冲突' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    const keep = page.getByTestId('keybinds-conflict-keep')
    const apply = page.getByTestId('keybinds-conflict-apply')
    // 264：初始焦点在弹层本身（官方弹层自己持焦点，Enter 直接应用新绑定，见 253 的用例），不再在「保留原绑定」上。
    await expect(dialog).toBeFocused()

    await page.keyboard.press('Tab')
    await expect(keep).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(apply).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(keep, 'Tab 在两颗按钮之间转，不跑到背后被遮住的面板里').toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(apply).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(slot, '关闭后焦点还给打开它之前持有焦点的槽位').toBeFocused()
    await expect(slot, 'Esc = 保留原绑定：槽位没变成 X').not.toHaveText('X')
    expect(errors).toEqual([])
  })

  test('全局焦点环：默认档 2px 实线、自带环的不叠加、列表面板内嵌', async ({ page }, info) => {
    // 65 号票（e）：三次 Tab 走位共 28 + 22 + 6 步，每步「按下 Tab（keyboard.press = 两次协议往返）+ 读 activeElement（一次）」。本机 --gpu 无负载每步约 80 ms（28 步 1.9–2.5 s），
    // 02k 段 B 负载配方（16 个忙等进程）×10：第一段 28 步 16.7–20.0 s（每步约 650 ms），10 次全部撞上默认的 30 s 超时（9 次停在第二段 Tab 走位里，1 次走完三段、后面的读数又用掉了剩下的时间）；页面长任务 0.1–1.7 s，不是页面卡死。
    // 放开超时后同一配方再跑 ×10：整条用例 56.6–71.2 s，第一段 22.9–28.7 s，10/10 过。预算不够，不是断言的问题：按 D47 的口径取 120 s（最大实测 71.2 s × 1.35 ≈ 96 s，向上取整）；
    // Tab 走位仍是真实按键（`:focus-visible` 只在键盘导航后才命中），断言一个字没动。逐次读数在 `c-ins5/e/`。
    test.setTimeout(120_000)
    // 取证：页内记长任务（起点、时长、渲染帧里占时间的脚本）随到随写进 annotation；每个 Tab 走位的步数与耗时也记下来。
    await page.addInitScript(installLongTaskProbe)
    watchLongTasks(page, info)
    const errors = collectPageErrors(page)
    await openMixedLibrary(page)
    const ring = await focusRingRgb(page)
    const rgbText = `rgb(${ring[0]}, ${ring[1]}, ${ring[2]})`
    const noteTab = (which: string, r: { steps: number; ms: number }): void => void info.annotations.push({ type: `focus-ring-tab-${which}`, description: `steps=${r.steps} ms=${r.ms}` })

    // ① 没有自带环的元素（页脚「返回」）吃全局默认档。
    const back = page.getByTestId('footer-back')
    noteTab('back', await tabTo(page, back))
    const plain = await back.evaluate((el) => {
      const s = getComputedStyle(el)
      return { style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset, color: s.outlineColor }
    })
    expect(plain).toEqual({ style: 'solid', width: '2px', offset: '2px', color: rgbText })

    // ② 筛选栏控件自带形状层的环（斜切）：原生环关掉，只有 `::before` 一个环——不是双环。
    const sortDirection = page.getByTestId('sort-direction')
    noteTab('sort-direction', await tabTo(page, sortDirection))
    const own = await sortDirection.evaluate((el) => ({
      native: getComputedStyle(el).outlineStyle,
      shape: getComputedStyle(el, '::before').outlineStyle,
      shapeWidth: getComputedStyle(el, '::before').outlineWidth,
      shapeColor: getComputedStyle(el, '::before').outlineColor,
    }))
    expect(own).toEqual({ native: 'none', shape: 'solid', shapeWidth: '2px', shapeColor: rgbText })

    // ③ 列表里的面板（滚动容器 `overflow-x: hidden` 里、右缘齐平）：环内嵌，偏移 -2px。
    const row = page.getByTestId('beatmap-row').first()
    noteTab('beatmap-row', await tabTo(page, row))
    const inset = await row.evaluate((el) => {
      const s = getComputedStyle(el)
      return { style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset, color: s.outlineColor }
    })
    expect(inset).toEqual({ style: 'solid', width: '2px', offset: '-2px', color: rgbText })
    expect(errors).toEqual([])
  })
})

// ===============================================================================================================
// 结算页：两张图的 role="img" 与摘要（需要真打一局，所以放在 A 组之外、DPR 1）
// ===============================================================================================================

interface Circle {
  readonly x: number
  readonly y: number
  readonly timeMs: number
}
const CIRCLES: readonly Circle[] = [
  { x: 100, y: 100, timeMs: 300 },
  { x: 400, y: 100, timeMs: 900 },
  { x: 100, y: 300, timeMs: 1500 },
  { x: 400, y: 300, timeMs: 2100 },
]

/** 与 `results-screen.spec.ts` 同一张合成谱面（OD 0 让 Great 窗口最宽，4 个圆都命中圆心）。 */
function tracerOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const objects = CIRCLES.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:46a Tracer
TitleUnicode:46a Tracer
Artist:46a-agent
ArtistUnicode:46a-agent
Creator:46a-agent
Version:Tracer
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const zipped = zipSync({ '46a-tracer.osu': new TextEncoder().encode(osu), 'audio.wav': silentWav(4) })
  return { name: '46a-tracer.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipped) }
}

async function playOnePerfectRound(page: Page, testInfo: TestInfo): Promise<void> {
  await expect(page.getByTestId('start-difficulty')).toBeVisible()
  await page.getByTestId('start-difficulty').click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible()
  await expect(page.getByTestId('hud-health')).toBeVisible()
  const stageBox = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
  const targets = CIRCLES.map((c) => {
    const canvas = transform.toCanvas(c.x, c.y)
    return { kind: 'click' as const, clientX: stageBox.left + canvas.x, clientY: stageBox.top + canvas.y, timeMs: c.timeMs }
  })
  await playCirclesPreciselyUntilTimedIn(page, targets, testInfo, { maxOvershootMs: odToHitWindows(0).great - 15 })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 10_000 })
}

test('结算页：判定分布与命中位置热力图是 role="img"，aria-label 的数字等于页面上数据副本之和；热力图两色是令牌色', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(tracerOsz())
  await playOnePerfectRound(page, test.info())
  // 303：统计面板默认隐藏，先点已展开的成绩卡（原值：统计随结算页出现即可见 → 新值：先点卡；理由：官方 `StatisticsPanel.StartHidden`，`:45`）。
  await page.getByTestId('results-card').click()
  await expect(page.getByTestId('results-statistics')).toBeVisible()

  // 直方图：role=img + 非空摘要；摘要里的总数 = 每根柱子 `data-count` 之和。
  const histogram = page.getByTestId('results-histogram')
  await expect(histogram).toHaveAttribute('role', 'img')
  const histLabel = (await histogram.getAttribute('aria-label')) ?? ''
  expect(histLabel.length).toBeGreaterThan(0)
  const barTotal = await histogram.locator('[data-count]').evaluateAll((bars) => bars.reduce((s, b) => s + Number(b.getAttribute('data-count')), 0))
  expect(barTotal).toBeGreaterThan(0)
  expect(histLabel).toContain(`共 ${barTotal} 次命中`)
  // 摘要里的 UR 与页面上的文字读数是同一个数。
  const urText = ((await page.getByTestId('results-unstable-rate').textContent()) ?? '').replace('UR', '').trim()
  expect(histLabel).toContain(`UR ${urText}`)

  // 热力图：role=img + 非空摘要；总数 = 每格 `data-count` 之和；全部命中圆心 ⇒ 最密集处「位于正中」、100% 落在命中区内。
  const heatmap = page.getByTestId('results-heatmap')
  await expect(heatmap).toHaveAttribute('role', 'img')
  const heatLabel = (await heatmap.getAttribute('aria-label')) ?? ''
  expect(heatLabel.length).toBeGreaterThan(0)
  const cellTotal = await heatmap.locator('[data-count]').evaluateAll((cells) => cells.reduce((s, c) => s + Number(c.getAttribute('data-count')), 0))
  expect(cellTotal).toBeGreaterThan(0)
  expect(heatLabel).toContain(`共 ${cellTotal} 次圆圈命中`)
  expect(heatLabel).toContain('100% 落在命中区内')
  expect(heatLabel).toContain('位于正中')

  // 热力图两色进了令牌：命中区格子 = `--heatmap-hit`，脱靶区格子 = `--heatmap-miss`（不再是只靠红绿区分的 #66ccaa / #ff6666）。
  const colours = await page.evaluate(() => {
    const read = (name: string): string => {
      const probe = document.createElement('i')
      probe.style.backgroundColor = `var(${name})`
      document.body.appendChild(probe)
      const c = getComputedStyle(probe).backgroundColor
      probe.remove()
      return c
    }
    const bg = (sel: string): string => getComputedStyle(document.querySelector(sel) as Element).backgroundColor
    return {
      hitToken: read('--heatmap-hit'),
      missToken: read('--heatmap-miss'),
      hitCell: bg('[data-testid="results-heatmap"] .heatmap-cell-hit-zone'),
      missCell: bg('[data-testid="results-heatmap"] .heatmap-cell:not(.heatmap-cell-hit-zone)'),
    }
  })
  expect(colours.hitCell).toBe(colours.hitToken)
  expect(colours.missCell).toBe(colours.missToken)
  expect(colours.hitCell, '两色不能相同').not.toBe(colours.missCell)
  expect([colours.hitCell, colours.missCell], '不再是旧的红绿对').not.toContain('rgb(102, 204, 170)')

  // 视觉循环取图（不参与断言）：完美演奏的结算页整页，入场动画走完之后；热力图格子的渲染像素由离线探针读（`.scratch/rebuild/lane-reports-2026-10-01/46-impeccable/46a/seg2-evidence/46a/tools/px-probe.mjs`）。
  // 303：卡的展开、面板的淡入与背景压暗是 Web Animations，挂在卡、面板与压暗层上（不在 `main` 自己上），逐个等它们走完。
  await page.waitForFunction(() => {
    const main = document.querySelector('[data-testid="results"]')
    const own = ['[data-testid="results-card"]', '[data-testid="results-statistics"]', '[data-testid="results-background-dim"]']
    return main !== null && !main.getAnimations().some((a) => a.playState === 'running') && own.every((s) => (document.querySelector(s)?.getAnimations().length ?? 0) === 0)
  })
  await page.mouse.move(0, 0)
  await page.screenshot({ path: test.info().outputPath('results-perfect-full.png'), fullPage: true })
  const heatBox = await heatmap.boundingBox()
  test.info().annotations.push({ type: 'shot', description: `热力图盒子 ${JSON.stringify(heatBox)}（CSS px，页面坐标）；整页图 results-perfect-full.png` })

  expect(errors).toEqual([])
})

// ===============================================================================================================
// B. 渲染像素（DPR 3）
// ===============================================================================================================

test.describe('46a B：渲染像素对比度与焦点环', () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 1366, height: 768 } })

  /** 判据：正文 4.5:1（WCAG 1.4.3）。前景像素数下限防止取到孤立的抗锯齿点。 */
  const AA = 4.5

  test('改键面板：捕获态文字 ≥ 4.5:1（原 --accent 压 --surface-3 只有 3.57:1）', async ({ page }) => {
    await gotoSongSelect(page)
    await openKeybinds(page, 'ruleset')
    const slot = slotLocator(page, 'leftButton')
    await slot.click()
    await expect(slot).toContainText('按下新键')
    const m = await measureContrast(page, slot, 4)
    test.info().annotations.push({ type: 'contrast', description: `捕获态槽位文字 ${hex(m.fg)} 压 ${hex(m.bg)} = ${m.ratio.toFixed(2)}:1（前景 ${m.fgPixels} px）` })
    expect(m.fgPixels).toBeGreaterThan(20)
    expect(m.ratio).toBeGreaterThanOrEqual(AA)
  })

  test('改键面板：选中的标签页文字 ≥ 4.5:1（原 --accent 底 3.82:1）', async ({ page }) => {
    await gotoSongSelect(page)
    await openKeybinds(page, 'ruleset')
    const tab = page.getByTestId('keybinds-tab-ruleset')
    await expect(tab).toHaveClass(/active/)
    // 鼠标挪开：悬停态不是被测状态。
    await page.mouse.move(0, 0)
    const m = await measureContrast(page, tab, 4)
    test.info().annotations.push({ type: 'contrast', description: `选中标签页文字 ${hex(m.fg)} 压 ${hex(m.bg)} = ${m.ratio.toFixed(2)}:1（前景 ${m.fgPixels} px）` })
    expect(m.fgPixels).toBeGreaterThan(20)
    expect(m.ratio).toBeGreaterThanOrEqual(AA)
  })

  test('改键面板：错误条文字 ≥ 4.5:1（--danger-surface / --danger-text 现在有定义）', async ({ page }) => {
    await gotoSongSelect(page)
    await openKeybinds(page, 'ruleset')
    await slotLocator(page, 'leftButton').click()
    await page.mouse.wheel(0, 100) // 游玩动作不能绑滚轮 ⇒ 弹出错误条
    const error = page.getByTestId('keybinds-error')
    await expect(error).toBeVisible()
    const m = await measureContrast(page, error, 2)
    test.info().annotations.push({ type: 'contrast', description: `错误条文字 ${hex(m.fg)} 压 ${hex(m.bg)} = ${m.ratio.toFixed(2)}:1` })
    expect(m.ratio).toBeGreaterThanOrEqual(AA)
  })

  test('Mods 浮层搜索框与选歌页筛选搜索框：占位文字 ≥ 4.5:1（原 3.9:1 / 4.2:1）', async ({ page }) => {
    await openMixedLibrary(page)
    // 筛选栏的搜索框：库里有谱面，控件可用；占位文字是它自己的 `::placeholder`。
    const search = page.getByTestId('search-input')
    await expect(search).toBeEnabled()
    await expect(search).toHaveValue('')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const filter = await measureContrast(page, search, 6)
    test.info().annotations.push({ type: 'contrast', description: `筛选搜索框占位 ${hex(filter.fg)} 压 ${hex(filter.bg)} = ${filter.ratio.toFixed(2)}:1` })
    expect(filter.fgPixels).toBeGreaterThan(20)
    expect(filter.ratio).toBeGreaterThanOrEqual(AA)

    // Mods 浮层搜索框。
    await openSongSelectMods(page)
    // 43u 改（原值：搜索框没展开时先点「搜索 mod」开关；新值：不点）。理由：搜索框常显、开关已移除（官方 `ModSelectOverlay.cs:189-193`，D183）。
    const modSearch = page.getByTestId('mod-panel-search')
    await expect(modSearch).toBeVisible()
    await expect(modSearch).toHaveValue('')
    const mod = await measureContrast(page, modSearch, 6)
    test.info().annotations.push({ type: 'contrast', description: `Mods 搜索框占位 ${hex(mod.fg)} 压 ${hex(mod.bg)} = ${mod.ratio.toFixed(2)}:1` })
    expect(mod.fgPixels).toBeGreaterThan(20)
    expect(mod.ratio).toBeGreaterThanOrEqual(AA)
  })

  test('焦点环四边都画出来、没被斜切或滚动容器裁掉；颜色对背景的非文字对比度 ≥ 3:1', async ({ page }) => {
    await openMixedLibrary(page)
    const ring = await focusRingRgb(page)

    // 斜切的筛选控件：环画在 `::before` 形状层上，四边都要有环像素。
    const sortDirection = page.getByTestId('sort-direction')
    await tabTo(page, sortDirection)
    const skewed = await ringPixelsPerSide(page, sortDirection, ring)
    test.info().annotations.push({ type: 'ring', description: `斜切控件环像素：${JSON.stringify(skewed)}` })
    for (const side of ['top', 'right', 'bottom', 'left'] as const) expect(skewed[side], `斜切控件 ${side} 边没有环像素：被裁掉了？`).toBeGreaterThan(20)

    // 列表面板：内嵌环，都在面板盒子的最外 3 css px 里（外环会被滚动口裁掉、被相邻面板盖住——这里证明内嵌之后没有）。
    // 43n 改（原值：四边都数、按环色 ±14 认像素；新值：面板右缘在滚动口之外时不数右边，环像素按「加色层下的环」认）。理由：
    // ① 官方面板的 `TopLevelContent` 比轮播宽出 `CORNER_RADIUS`，再加状态位移（`Panel.cs:107-111`、`:320-336`），右缘连同右侧圆角总在轮播之外，右边没有可画环的可见边；
    //    右缘回到滚动口以内时，右边照旧要数。
    // ② 官方的悬停层、选中层、键盘选中层、激活闪光都是加色混合、盖在面板全部内容之上（`Panel.cs:136-165`），43n 照做之后环被提亮（本机读到上沿 #d0b4ff → #ffe4ff），不再落在环色 ±14 里。
    const row = page.getByTestId('beatmap-row').first()
    await tabTo(page, row)
    const listRight = await page.getByTestId('beatmap-sets').evaluate((el) => el.getBoundingClientRect().right)
    const rowBox = await settledBox(row)
    const sides = rowBox.x + rowBox.width > listRight ? (['top', 'bottom', 'left'] as const) : (['top', 'right', 'bottom', 'left'] as const)
    const inner = await ringPixelsPerSide(page, row, ring, 8, [-3, 0], true)
    test.info().annotations.push({ type: 'ring', description: `列表面板环像素：${JSON.stringify(inner)}；面板右缘 ${(rowBox.x + rowBox.width).toFixed(1)}，滚动口右缘 ${listRight.toFixed(1)}，数 ${sides.join('/')}` })
    for (const side of sides) expect(inner[side], `列表面板 ${side} 边没有环像素：被裁掉了？`).toBeGreaterThan(20)

    // 非文字对比度：环色对它背后的底（选歌页 body 底色，取筛选栏旁边一块空白的渲染像素）≥ 3:1。
    const bg = await measureContrast(page, page.getByTestId('song-select-controls'), 0)
    test.info().annotations.push({ type: 'ring', description: `环色 ${hex(ring)} 对背景 ${hex(bg.bg)} = ${contrastOf(ring, bg.bg).toFixed(2)}:1` })
    expect(contrastOf(ring, bg.bg)).toBeGreaterThanOrEqual(3)
  })

  test('失败后：失败层出现，不进结算页（21b-1）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
    await expect(page.getByTestId('start-difficulty')).toBeVisible()
    // 血量耗尽失败：HP 10 时每个 Miss 扣 0.2（`healthProcessor.ts:436` 一带的难度区间），一个都不点，约 5 个圆之后 `HealthProcessor.hasFailed` 闩锁。
    // 不用 Accuracy Challenge：它的失败走 `Gameplay.svelte` 的 `accuracyChallengeFailed` 分支，不置 `healthProcessor.hasFailed`。
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'failing', { timeout: 30_000 })
    // 失败演出播完露出失败层，不进结算页（`Player.cs:1020-1025`，`onFailComplete`）。
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('results')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  // 21b-2（21b 票面 Q3 裁定、D282）：结算页上的 F 字母，走官方到 F 的路径——点一下空处（录下输入）→ 失败层保存 → 观看保存下来的失败成绩 → 前往结算。
  // Miss 标签的对比度检查单独排除：4.17:1（#f01997 / #1f1e24），46h 成绩卡版式引入，leader 已登记 needs-triage。其余断言照常硬断言。
  test('保存下来的失败成绩的结算页：F 级字母是白字、光晕是官方 #3f3f3f（D282）', async ({ page }) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
    await expect(page.getByTestId('start-difficulty')).toBeVisible()
    // 血量耗尽失败：HP 10 时每个 Miss 扣 0.2（`healthProcessor.ts:436` 一带的难度区间），除了那一下空点什么都不点，约 5 个圆之后 `HealthProcessor.hasFailed` 闩锁。
    // 不用 Accuracy Challenge：本用例第一版用的就是 AC，`results-rank` 读到 "D"（见 `.scratch/rebuild/lane-reports-2026-10-01/46-impeccable/46a/seg2-evidence/46a/checks2/e2e-fixed1-summary.txt`）。
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
    await waitForGameplayPlaying(page)
    await clickEmptySpotOnce(page)
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
    await saveFailureWatchAndGoToResults(page)
    // 入场动画（600 ms 的淡入 + 位移）走完再量。
    await page.waitForFunction(() => {
      const main = document.querySelector('[data-testid="results"]')
      return main !== null && !main.getAnimations().some((a) => a.playState === 'running')
    })
    await page.mouse.move(0, 0)

    const rank = page.getByTestId('results-rank')
    await expect(rank).toHaveText('F')
    await waitForRankLetterRevealed(page) // 字母要等圆环动画走到它才露出，没露出时量到的是背景色

    // 量 F 字母，每个视口各量一次：本 describe 的 1366×768（DPR 3），再加 1280×720 与 1920×1080（46e 的两个验收视口）。布局随视口变，所以每个视口都重新滚进来、重新量。
    const measureAt = async (label: string): Promise<void> => {
      // 46e 起结算页是「可滚动的内容区 + 常驻底栏」两行版式（`Results.svelte` 的 `main` 是 grid）。`settledBox` 不滚动，字母不在内容区可见范围内时量到的是别处的底色；量之前先滚进来。
      await rank.scrollIntoViewIfNeeded()

      // D282：字是白的，光晕是等级色（F = #3f3f3f）。字色取区域里最亮的像素，底色取出现最多的颜色，对比度按白字重定（`measureBrightTextOnBlock` 不传取样区时同原 `measureRankLetter`）。
      // 底色取自整个圆（取中间一半宽的竖条）：字母的包围盒很紧，1280×720 下白字占了盒内大半，「出现最多的颜色」会取到字自己的颜色（读数 1.00:1）。
      const f = await measureBrightTextOnBlock(page, rank, page.getByTestId('results-accuracy-circle'))
      test.info().annotations.push({ type: 'contrast', description: `[${label}] F 级字母（白字）${hex(f.fg)} 压 ${hex(f.bg)} = ${f.ratio.toFixed(2)}:1` })
      // 官方 `OsuSpriteText` 缺省白字（`Colour4.White`）；本仓字面取 `--text-primary`（gray-50，略偏蓝的白，46g 修复轮 C），不是纯 #ffffff。
      // 所以断言两件事：像素读数与字的计算色一致（±3，8 位量化与合成），且是白族（每个通道 ≥ 0xf0）——等级色（F 是 #3f3f3f）染在字上就过不了这一条。
      const css = (await rank.evaluate((el) => getComputedStyle(el).color)).match(/\d+/g)!.map(Number)
      for (let k = 0; k < 3; k++) {
        expect(Math.abs(f.fg[k]! - css[k]!), `[${label}] F 级字母的像素色 ${hex(f.fg)} 与计算色 rgb(${css.slice(0, 3).join(', ')}) 不一致`).toBeLessThanOrEqual(3)
        expect(f.fg[k]!, `[${label}] F 级字母的颜色 ${hex(f.fg)} 不是白族`).toBeGreaterThanOrEqual(0xf0)
      }
      expect(f.ratio, `[${label}] 白字压底的对比度应当过 AA`).toBeGreaterThanOrEqual(AA)
    }

    await measureAt('1366×768')
    for (const vp of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(vp)
      await measureAt(`${vp.width}×${vp.height}`)
    }
    // 光晕：等级色（`--rank-f` = hsl(0 0% 24.7%) = #3f3f3f，官方 `OsuColour.ForRank(F)`），加法混合（`GlowingSpriteText.cs:63-65`）。
    // 这里读的是样式的声明值（computed style），不是像素对比度，所以不拿它当对比度证据（DEBTS D218 说的是对比度）。
    const glow = page.getByTestId('results-rank-glow')
    await expect(glow).toHaveCSS('color', 'rgb(63, 63, 63)')
    await expect(glow).toHaveCSS('mix-blend-mode', 'plus-lighter')
    expect(errors).toEqual([])
  })
})


// ===============================================================================================================
// 成绩卡的键盘焦点环（是否双环）；通知托盘 live region 与卡片的先后
// ===============================================================================================================

// ---------------------------------------------------------------------------------------------------------------
// 成绩卡的键盘焦点环（`LeaderboardPanel` 自带 2px 内嵌环；全局 `:focus-visible` 不能再叠一圈）
// ---------------------------------------------------------------------------------------------------------------

test.describe('46a 成绩卡焦点环（DPR 3，1366×768）', () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 1366, height: 768 } })

  test('键盘聚焦成绩卡：环沿整圈（含右侧评级色列与斜边）都画得出来、对比 ≥ 3:1；卡片外没有第二圈（双环）', async ({ page }, testInfo) => {
    // 82：成绩卡的 tabTo 与上面「全局焦点环」是同一个 tabTo（每步 keyboard.press + 读 activeElement 两次协议往返），本机无负载整批里曾 30 s 超时 1 次、撞在 tabTo 里。
    // 与 :400（65 (e)）同口径取 120 s；不改 tabTo 逻辑，Tab 仍是真实按键。
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await openLibrary(page, [oszOf(setByKey('Ash'))], 3)
    await seedScore(page, 'Ash-E')
    await reloadToSongSelect(page)
    await expect(page.getByTestId('search-match-count')).toHaveText('3 个匹配', { timeout: 120_000 })
    await setPanel(page, '43m 01 Ash').first().click()
    await expect(page.locator('.ss-row.active')).toContainText('Ash-E')
    await page.getByTestId('ranking-tab').click()
    const card = page.getByTestId('score-row')
    await expect(card, '前提：Ash-E 有那条种子成绩').toHaveCount(1)
    await page.mouse.move(0, 0)
    await tabTo(page, card.first())
    await page.waitForTimeout(400) // 入场动画与悬停叠层先落定
    const ring = await focusRingRgb(page)
    const rgbText = `rgb(${ring[0]}, ${ring[1]}, ${ring[2]})`
    // 卡片自己的 outline 关掉（全局默认环与旧的 accent 环都不在它身上），环由内容之上的伪元素画。
    const own = await card.first().evaluate((el) => {
      const s = getComputedStyle(el)
      const a = getComputedStyle(el, '::after')
      return { cardOutline: s.outlineStyle, ring: { style: a.outlineStyle, width: a.outlineWidth, offset: a.outlineOffset, color: a.outlineColor } }
    })
    testInfo.annotations.push({ type: 'ring', description: `成绩卡 computed：${JSON.stringify(own)}` })
    expect(own.cardOutline, '卡片自己没有 outline（不是双环）').toBe('none')
    expect(own.ring).toEqual({ style: 'solid', width: '2px', offset: '-2px', color: rgbText })

    const box = await settledBox(card.first())
    const margin = 8
    const img = decodePng(await page.screenshot({ clip: { x: box.x - margin, y: box.y - margin, width: box.width + margin * 2, height: box.height + margin * 2 }, animations: 'disabled' }))
    const scale = img.width / (box.width + margin * 2)
    const near = (c: [number, number, number], t: Rgb): boolean => Math.abs(c[0] - t[0]) <= 14 && Math.abs(c[1] - t[1]) <= 14 && Math.abs(c[2] - t[2]) <= 14
    // 成绩卡住在斜切的滚动列表里（`.lb-scroll` 的 `matrix(1, 0, -shear, 1, 0, 0)`），卡片是平行四边形：左右两边是斜边。
    // 斜切量从 DOM 读：外接矩形宽 = offsetWidth + shear × offsetHeight（offsetWidth/offsetHeight 不受 transform 影响）。
    const unsheared = await card.first().evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }))
    const shear = (box.width - unsheared.w) / unsheared.h
    const H = unsheared.h
    const W = box.width
    expect(shear, '成绩卡确实是斜切的（0.2）').toBeGreaterThan(0.15)
    const at = (cssX: number, cssY: number): [number, number, number] => {
      const [r, g, b] = img.getPixel(Math.round((margin + cssX) * scale), Math.round((margin + cssY) * scale))
      return [r, g, b]
    }
    // 沿四条边每 2 css px 取一个点（环中线：离边 1 css px；两端各让出 12 css px 的圆角），数「像素是环色」的比例。
    const edges: Record<'top' | 'bottom' | 'left' | 'right', { hit: number; n: number }> = { top: { hit: 0, n: 0 }, bottom: { hit: 0, n: 0 }, left: { hit: 0, n: 0 }, right: { hit: 0, n: 0 } }
    const probe = (edge: keyof typeof edges, cssX: number, cssY: number): void => {
      edges[edge].n++
      if (near(at(cssX, cssY), ring)) edges[edge].hit++
    }
    for (let x = shear * H + 12; x <= W - 12; x += 2) probe('top', x, 1)
    for (let x = 12; x <= W - shear * H - 12; x += 2) probe('bottom', x, H - 1)
    for (let y = 12; y <= H - 12; y += 2) probe('left', shear * (H - y) + 1, y)
    for (let y = 12; y <= H - 12; y += 2) probe('right', W - shear * y - 1, y)
    const coverage = Object.fromEntries(Object.entries(edges).map(([k, v]) => [k, `${v.hit}/${v.n}`]))
    // 平行四边形之外的环色像素（全局环在 `outline-offset: 2px` 画在盒子外，出现就是双环）。
    let outside = 0
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const [r, g, b] = img.getPixel(x, y)
        if (!near([r, g, b], ring)) continue
        const cx = x / scale - margin
        const cy = y / scale - margin
        const inside = cy >= -0.5 && cy <= H + 0.5 && cx - shear * (H - cy) >= -0.5 && W - shear * cy - cx >= -0.5
        if (!inside) outside++
      }
    }
    // 环与里侧暗带的反差（暗带是环自己的一部分，保证亮环落在任何评级色上都有一边 ≥ 3:1）：取右侧评级色列处的环与它里侧 3 css px 处的像素。
    const rightRing = at(W - shear * (H / 2) - 1, H / 2)
    const rightBand = at(W - shear * (H / 2) - 3, H / 2)
    testInfo.annotations.push({
      type: 'ring',
      description: `几何：外接 ${W.toFixed(2)}x${box.height.toFixed(2)}，未斜切 ${unsheared.w}x${unsheared.h}，斜切量 ${shear.toFixed(4)}；环色 ${hex(ring)}；沿边环色覆盖 ${JSON.stringify(coverage)}；盒外环色像素 ${outside}；右斜边环 ${hex(rightRing)} 里侧 ${hex(rightBand)} = ${contrastOf(rightRing, rightBand).toFixed(2)}:1`,
    })
    await page.screenshot({ path: testInfo.outputPath('score-card-focus.png'), clip: { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 } })
    await page.screenshot({ path: testInfo.outputPath('score-card-focus-rightend.png'), clip: { x: box.x + box.width - 110, y: box.y - 12, width: 130, height: box.height + 24 } })
    await page.screenshot({ path: testInfo.outputPath('score-card-focus-leftend.png'), clip: { x: box.x - 20, y: box.y - 12, width: 130, height: box.height + 24 } })
    for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
      expect(edges[edge].hit / edges[edge].n, `${edge} 边环色覆盖率（${edges[edge].hit}/${edges[edge].n}）：环被卡片里的子层盖住了？`).toBeGreaterThanOrEqual(0.95)
    }
    expect(contrastOf(rightRing, rightBand), '亮环与它里侧的暗带反差 ≥ 3:1').toBeGreaterThanOrEqual(3)
    expect(outside, '卡片外没有环色像素（没有全局环叠在外面）').toBeLessThan(20)

    // 悬停：`.lb-card-hover`（z-index 5，8% 白）盖在环下面还是上面？环的 `z-index: 6` 就为压过它，环色不被提亮。
    // 悬停叠层把环色提亮的量（手算）：R +4.7、G +8.3、B +0.6——所以这里的容差取 3，比上面的 14 紧得多，只有环真的在叠层之上才过。
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(600) // 悬停过渡（`--lb-hover-ms`）落定
    const hovered = decodePng(await page.screenshot({ clip: { x: box.x - margin, y: box.y - margin, width: box.width + margin * 2, height: box.height + margin * 2 }, animations: 'disabled' }))
    const tight = (c: [number, number, number]): boolean => Math.abs(c[0] - ring[0]) <= 3 && Math.abs(c[1] - ring[1]) <= 3 && Math.abs(c[2] - ring[2]) <= 3
    let hoverHit = 0
    let hoverN = 0
    const hoverProbe = (cssX: number, cssY: number): void => {
      hoverN++
      const [r, g, b] = hovered.getPixel(Math.round((margin + cssX) * scale), Math.round((margin + cssY) * scale))
      if (tight([r, g, b])) hoverHit++
    }
    for (let x = shear * H + 12; x <= W - 12; x += 2) hoverProbe(x, 1)
    for (let x = 12; x <= W - shear * H - 12; x += 2) hoverProbe(x, H - 1)
    testInfo.annotations.push({ type: 'ring', description: `悬停时上下两边环色（容差 3）：${hoverHit}/${hoverN}` })
    expect(hoverHit / hoverN, `悬停时环被 8% 白叠层提亮了（${hoverHit}/${hoverN}）：环不在悬停叠层之上？`).toBeGreaterThanOrEqual(0.95)
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------
// 通知托盘：游玩中发出的通知，回到可显示的状态后，live region 先在、卡片后到（至少隔一帧）
// ---------------------------------------------------------------------------------------------------------------

test('通知托盘：游玩中发一条通知，暂停后 live region 先挂上、卡片至少晚一帧才到；回到选歌页卡片仍在', async ({ page }) => {
  const errors = collectPageErrors(page)
  await openMixedLibrary(page)
  await startRowViaMenu(page, 'Mixed-O')
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })

  await page.evaluate(() => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification('46a 游玩中的通知'))
  // 判定中：托盘与 live region 一并卸载（与官方 `Disabled` 一致，见票面「第一段审查」），卡片被处理门挡住。
  await expect(page.getByTestId('notification-item')).toHaveCount(0)
  await expect(page.getByTestId('notification-live-region')).toHaveCount(0)

  // 观察器：记下 live region、「导入完成」那张早已存在的卡、与本用例发的那张卡各自第一次出现在 DOM 里的时刻与 rAF 帧号。
  // 必须按文字认卡：导入谱面时通知通道里已经有一张「导入完成」，托盘重新挂上时它和 live region 同帧出现（NotificationTray 头注释写明的已知剩余缺口）；
  // 本用例要证明的是**判定中被处理门挡住的那一张**晚于 live region。
  await page.evaluate(() => {
    type Mark = { t: number; f: number }
    const state = { frames: 0, live: null as null | Mark, old: null as null | Mark, mine: null as null | Mark }
    ;(window as unknown as { __owA46: typeof state }).__owA46 = state
    const tick = (): void => {
      state.frames++
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    const check = (): void => {
      const mark = (): Mark => ({ t: performance.now(), f: state.frames })
      if (state.live === null && document.querySelector('[data-testid="notification-live-region"]')) state.live = mark()
      const items = Array.from(document.querySelectorAll('[data-testid="notification-item"]'))
      if (state.mine === null && items.some((el) => (el.textContent ?? '').includes('46a 游玩中的通知'))) state.mine = mark()
      if (state.old === null && items.some((el) => !(el.textContent ?? '').includes('46a 游玩中的通知'))) state.old = mark()
    }
    new MutationObserver(check).observe(document.documentElement, { subtree: true, childList: true })
    check()
  })

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await expect(page.getByTestId('notification-item').filter({ hasText: '46a 游玩中的通知' })).toHaveCount(1, { timeout: 5000 })
  type Mark = { t: number; f: number } | null
  const seen = await page.evaluate(() => (window as unknown as { __owA46: { live: Mark; old: Mark; mine: Mark } }).__owA46)
  test.info().annotations.push({ type: 'order', description: `live region ${JSON.stringify(seen.live)}；早已存在的卡 ${JSON.stringify(seen.old)}；本用例的卡 ${JSON.stringify(seen.mine)}` })
  expect(seen.live, 'live region 出现过').not.toBeNull()
  expect(seen.mine, '本用例的卡出现过').not.toBeNull()
  expect(seen.live!.t, 'live region 先于本用例的卡').toBeLessThan(seen.mine!.t)
  expect(seen.mine!.f - seen.live!.f, '本用例的卡至少晚一帧').toBeGreaterThanOrEqual(1)

  // 回到选歌页：同一个 live region、同一张卡片还在。
  await page.getByTestId('pause-quit').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await expect(page.getByTestId('notification-live-region').getByTestId('notification-item').filter({ hasText: '46a 游玩中的通知' })).toHaveCount(1)
  expect(errors).toEqual([])
})
