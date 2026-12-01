// 49y：设置抽屉整块按外层单位 s1 等比（票面 `.scratch/rebuild/issues/49y-settings-drawer-narrow-overflow.md` 的 Agent Brief）。
//
// 官方设置面板挂在外层 `ScalingContainer(Everything)` 里（`OsuGame.cs:1147`、`:1227`；宽度 `SettingsPanel.cs:44`、`:49`），
// 所以抽屉里任一元素的几何 = 1024×768（s1 = 1）下的几何 × s1，s1 = min(W/1024, H/768)（`OsuGame.cs:940-942`）。
// 期望值都从 1024×768 的读数乘手算的 s1 得到（不 import 被测代码）。
//
// 等比：主面板与改键子面板各取一组锚点（字号、nub、下拉、恢复钮……），1280×720、1920×1080、2560×1440 下 = 1024×768 的读数 × s1（±1 px）。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'

test.setTimeout(180_000)

const BASE = { width: 1024, height: 768 }
/** 等比用例比较的视口（第一个是 s1 = 1 的基准）。 */
const PROPORTIONAL = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
]

/** 票面容差：等比锚点 ±1 px。 */
const ANCHOR_TOL = 1

function s1Of(vp: { width: number; height: number }): number {
  return Math.min(vp.width / 1024, vp.height / 768)
}

function label(vp: { width: number; height: number }): string {
  return `${vp.width}×${vp.height}`
}

async function setViewport(page: Page, vp: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(vp)
  const s1 = s1Of(vp)
  await expect
    .poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s1'))), { message: `${label(vp)}：:root 的 --s1` })
    .toBeCloseTo(s1, 6)
  // 换视口时带过渡的长度（侧栏宽、子面板位移）会从旧值缓到新值：等抽屉里的 CSS 过渡与 Web Animations 走完再量。
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const host = document.querySelector('.settings-overlay')
          return document.getAnimations().filter((a) => {
            const target = (a.effect as KeyframeEffect | null)?.target
            return a.playState === 'running' && target instanceof Element && host !== null && host.contains(target)
          }).length
        }),
      { message: `${label(vp)}：抽屉里的过渡走完` },
    )
    .toBe(0)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

async function openDrawer(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  // 进场位移走完（`settingsDrawerIn`）。
  await expect.poll(async () => (await page.locator('.settings-overlay').boundingBox())?.x).toBe(0)
}

/** 一组锚点：键是锚点名，值是 [选择器, 读什么]。读数是 px。
 *  `client-height` 是去掉上下边框的高（包围盒高 − 计算样式的上下边框宽；不用取整到整数的 `clientHeight`）：1 px 描边按票面不缩，
 *  带 1 px 描边、高度由内容撑开的元素，2560×1440 下整盒高会差 2 × 0.875 px。 */
type Anchor = readonly [selector: string, read: 'font-size' | 'width' | 'height' | 'client-height']

const MAIN_ANCHORS: Record<string, Anchor> = {
  分区标题字号: ['[data-testid="settings-section-general"] h2', 'font-size'],
  小节标题字号: ['[data-testid="settings-subsection-general-language"] h3', 'font-size'],
  条目标签字号: ['label:has(> [data-testid="settings-show-unicode-toggle"])', 'font-size'],
  侧栏分区名字号: ['[data-testid="settings-nav-general"]', 'font-size'],
  开关nub宽: ['[data-testid="settings-show-unicode-toggle"]', 'width'],
  开关nub高: ['[data-testid="settings-show-unicode-toggle"]', 'height'],
  滑条高: ['[data-testid="settings-volume-master"]', 'height'],
  滑条标签宽: ['label:has(> [data-testid="settings-volume-master"]) > .slider-label', 'width'],
  下拉高: ['[data-testid="settings-language-select"]', 'height'],
  下拉宽: ['[data-testid="settings-language-select"]', 'width'],
  恢复钮宽: ['[data-testid="settings-revert-language-select"]', 'width'],
  快捷操作按钮高: ['[data-testid="settings-run-setup-wizard"]', 'height'],
  配置按钮高: ['[data-testid="settings-keybinds-configure"]', 'height'],
  搜索框高: ['[data-testid="settings-search"]', 'client-height'],
}

const SUBPANEL_ANCHORS: Record<string, Anchor> = {
  子面板标题字号: ['[data-testid="settings-keybinds-subpanel"] h2', 'font-size'],
  返回钮高: ['[data-testid="settings-keybinds-subpanel-back"]', 'height'],
  标签页字号: ['[data-testid="keybinds-tab-ruleset"]', 'font-size'],
  标签页高: ['[data-testid="keybinds-tab-ruleset"]', 'client-height'],
  规则集下拉高: ['[data-testid="keybinds-ruleset-select"]', 'height'],
  键位槽字号: ['[data-testid="keybinds-slot"]', 'font-size'],
  键位槽宽: ['[data-testid="keybinds-slot"]', 'width'],
  键位槽高: ['[data-testid="keybinds-slot"]', 'client-height'],
  动作名字号: ['[data-testid="keybinds-action-row"] .action-name', 'font-size'],
  行恢复钮宽: ['[data-testid="keybinds-reset-action"]', 'width'],
  全部恢复按钮高: ['[data-testid="keybinds-reset-category"]', 'height'],
}

async function readAnchors(page: Page, anchors: Record<string, Anchor>): Promise<Record<string, number>> {
  return page.evaluate((list) => {
    const out: Record<string, number> = {}
    for (const [name, [selector, read]] of Object.entries(list)) {
      const el = document.querySelector(selector)
      if (!el) throw new Error(`锚点 ${name}：找不到 ${selector}`)
      if (read === 'font-size') out[name] = parseFloat(getComputedStyle(el).fontSize)
      else if (read === 'client-height') {
        const cs = getComputedStyle(el)
        out[name] = el.getBoundingClientRect().height - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth)
      }
      else out[name] = el.getBoundingClientRect()[read]
    }
    return out
  }, anchors)
}

function expectProportional(actual: Record<string, number>, base: Record<string, number>, s1: number, at: string): void {
  const off = Object.entries(actual)
    .map(([name, v]) => ({ name, v, want: base[name]! * s1 }))
    .filter(({ v, want }) => Math.abs(v - want) > ANCHOR_TOL)
    .map(({ name, v, want }) => `${name}：读到 ${v.toFixed(2)} px，期望 1024×768 的 ${base[name]!.toFixed(2)} × ${s1} = ${want.toFixed(2)} px`)
  expect(off, `${at}：不等比的锚点（容差 ±${ANCHOR_TOL} px）`).toEqual([])
}

// 先红：49y 之前抽屉里的字号、控件、间距是 rem / px，1280×720 下分区标题仍是 24 px（期望 22.5），1920×1080 下仍是 24 px（期望 33.75）。
test('等比：主面板与改键子面板的锚点 = 1024×768 的读数 × s1（±1 px）', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.setViewportSize(BASE)
  await gotoSongSelect(page)
  await openDrawer(page)
  await setViewport(page, BASE)

  const base = await readAnchors(page, MAIN_ANCHORS)
  for (const vp of PROPORTIONAL) {
    await setViewport(page, vp)
    expectProportional(await readAnchors(page, MAIN_ANCHORS), base, s1Of(vp), `主面板 ${label(vp)}`)
  }

  await setViewport(page, BASE)
  await openKeybindsSubPanel(page)
  await setViewport(page, BASE)
  const subBase = await readAnchors(page, SUBPANEL_ANCHORS)
  for (const vp of PROPORTIONAL) {
    await setViewport(page, vp)
    expectProportional(await readAnchors(page, SUBPANEL_ANCHORS), subBase, s1Of(vp), `改键子面板 ${label(vp)}`)
  }
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
