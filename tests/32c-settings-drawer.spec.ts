// 32c：设置抽屉的端到端 spec。第一阶段写（当时只写不跑）；第二阶段 2a 起在本机独显上跑（2026-10-29），断言的每一条都写了端到端拔线。
//
// 覆盖的票面验收（`.scratch/rebuild/issues/32c-settings-side-drawer.md`）与范围追加：
//   A. 入口与几何：工具栏「设置」按钮打开；抽屉贴左、宽 570（官方 `SettingsPanel.WIDTH`）；压暗屏幕；推屏到 28.5 px。
//      拔线：`settingsDrawerMotion.ts` 的 `SETTINGS_PUSH_TARGET` 改成 0 ⇒ 推屏断言红；`App.svelte` 去掉 `.screen-dim` 的 `settingsOpen` ⇒ 压暗断言红。
//   E. 搜索（故事 315）：搜「打击音」只剩「谱面打击音」一项，所在分区是唯一可见的皮肤分区；无匹配给空状态；清空后全部可见。
//      拔线：`settingsSearch.ts` 的 `searchSettings` 恒返回全可见 ⇒ 「只剩一项」与空状态两条都红（这是票面要求的拔线）。
//   K. 不回归：第二阶段回归清单见 32c 报告（`ls tests | grep -i setting` 为 `32b-settings-reach-game`、`32c-settings-drawer` 两个，
//      加上 `grep -rln settings tests/*.spec.ts` 的 33 个，共 33 个文件，逐个列在报告里）。
//
// 入口说明：工具栏「设置」按钮（A–K、S、I8）与 Ctrl+O（O1–O3，第一阶段补上）。主菜单的设置入口由 `MainMenu.svelte` 的 `onSettings` 触发，没有稳定的 testid，这里不覆盖。

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { readStoredSetting } from './helpers/firstRunStorage41'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'

/** 官方常数（字面量，不从实现里导入，改实现常数时这里的期望不跟着变）。 */
const OFFICIAL_DRAWER_WIDTH = 570 // SettingsPanel.cs:49
const OFFICIAL_PUSH_PX = 570 * 0.05 // OsuGame.cs:108、:1740

async function openSettingsFromToolbar(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

/** 抽屉外壳（App.svelte 的 `.settings-overlay`）。 */
function drawerShell(page: Page) {
  return page.locator('.settings-overlay')
}

test.describe('32c 设置抽屉（第一阶段结构）', () => {
  test('A 入口与几何：贴左、宽 570、压暗屏幕、推屏 28.5（外层单位 × s1）', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    // 46c：设置面板在屏幕层之外，尺寸是外层单位 × s1（s1 = min(W/1024, H/768)）。
    const viewport = page.viewportSize()!
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)

    // 抽屉贴左：位移动画走完之后 x 为 0，宽为官方 570。
    await expect.poll(async () => (await drawerShell(page).boundingBox())?.x).toBe(0)
    const box = await drawerShell(page).boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeCloseTo(OFFICIAL_DRAWER_WIDTH * s1, 1)

    await expect(page.getByTestId('screen-dim')).toBeVisible()
    // 推屏：每帧 DampContinuously 趋近，到位后落在目标值（`App.svelte` 的 pushStep 到位即归位）。124 / F-02 起照官方只平移（`OsuGame.cs:1749` 的 X），读屏幕外层 `transform` 的 x 分量。
    await expect
      .poll(async () => page.locator('.screen-stage').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform).m41))
      .toBeCloseTo(OFFICIAL_PUSH_PX * s1, 1)
  })

  test('E 搜索：只在非首分区出现的关键词只剩那一项；没有匹配给空状态；清空后全部可见', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)

    await page.getByTestId('settings-search').fill('打击音')
    await expect(page.getByTestId('settings-beatmap-hitsounds-toggle')).toBeVisible()
    await expect(page.getByTestId('settings-volume-master')).toBeHidden()
    await expect(page.getByTestId('settings-section-input')).toBeHidden()
    await expect(page.getByTestId('settings-section-gameplay')).toBeVisible()
    await expect(page.getByTestId('settings-search-empty')).toHaveCount(0)

    await page.getByTestId('settings-search').fill('没有这个设置xyzzy')
    await expect(page.getByTestId('settings-search-empty')).toBeVisible()

    await page.getByTestId('settings-search').fill('')
    await expect(page.getByTestId('settings-volume-master')).toBeVisible()
    await expect(page.getByTestId('settings-search-empty')).toHaveCount(0)
  })

  // #136：中文字形盒（Noto Sans SC 约 1.45em）高过下拉值与卡片标题的紧行高，`overflow: hidden` 连纵向一起裁，「简体中文」上缘被切 2 px、「语言」上缘被切 1 px。
  // 量法同审计脚本：文字节点的 `Range.getClientRects()`（字形盒）对照它所在的裁切元素的 padding box（`overflow: hidden` 的裁切边），上下各自超出多少。
  // 拔线：去掉 `Dropdown.svelte` 的 `.dd-value` / `SettingsScreen.svelte` 的 `.select-row > span:first-child` 上的 `padding-block: var(--glyph-bleed)`（连同负外边距）⇒ 对应那一条红（修前读数 2.0 / 1.0）。
  test('#136 下拉值「简体中文」与卡片标题「语言」：字形盒不被纵向裁切', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    const clipped = (selector: string) =>
      page.locator(selector).first().evaluate((el) => {
        const r = el.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(el)
        let top = 0
        let bottom = 0
        for (const f of range.getClientRects()) {
          top = Math.max(top, r.top - f.top)
          bottom = Math.max(bottom, f.bottom - r.bottom)
        }
        return { text: el.textContent, overflow: getComputedStyle(el).overflowY, top: Math.round(top * 10) / 10, bottom: Math.round(bottom * 10) / 10 }
      })
    const value = await clipped('[data-testid="settings-language-select"] .dd-value')
    expect(value.text).toBe('简体中文')
    expect(value.overflow).toBe('hidden') // 截断仍在（省略号要它）
    expect(value.top, `「简体中文」上缘被裁 ${value.top} px`).toBeLessThanOrEqual(0.5)
    expect(value.bottom, `「简体中文」下缘被裁 ${value.bottom} px`).toBeLessThanOrEqual(0.5)
    const label = await clipped('#settings-language-label')
    expect(label.text).toBe('语言')
    expect(label.top, `「语言」上缘被裁 ${label.top} px`).toBeLessThanOrEqual(0.5)
    expect(label.bottom, `「语言」下缘被裁 ${label.bottom} px`).toBeLessThanOrEqual(0.5)
  })

  // #10 A4（ppy/osu e643ee3）：规则集 > osu! 的「命中动画」（缺省开），与 taiko 小节里同名的一项各自独立落盘。
  // 拔线：去掉 `SettingsScreen.svelte` 里 `toggleOsuHitAnimations` 的 `setSetting` ⇒ 落盘断言红；去掉 `settingsSearch.ts` 的 `osu-hit-animations` 条目 ⇒ 搜索断言红。
  test('A4 规则集 > osu!「命中动画」：缺省开、点一下落盘为关、与 taiko 那一项互不影响，搜得到', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await page.getByTestId('settings-search').fill('命中动画')
    const osuToggle = page.getByTestId('settings-osu-hit-animations-toggle')
    const taikoToggle = page.getByTestId('settings-taiko-hit-animations-toggle')
    await expect(osuToggle).toBeVisible()
    await expect(taikoToggle).toBeVisible()
    await expect(osuToggle).toBeChecked()
    await expect(page.getByTestId('settings-subsection-ruleset-osu')).toBeVisible()

    await osuToggle.click()
    await expect(osuToggle).not.toBeChecked()
    await expect.poll(() => readStoredSetting(page, SETTINGS_SCHEMA.osuHitAnimations.key)).toBe(false)
    await expect(taikoToggle).toBeChecked()
    expect(await readStoredSetting(page, SETTINGS_SCHEMA.taikoHitAnimations.key)).toBeUndefined()

    await osuToggle.click()
    await expect(osuToggle).toBeChecked()
    await expect.poll(() => readStoredSetting(page, SETTINGS_SCHEMA.osuHitAnimations.key)).not.toBe(false)
  })

  // M1 / M2（2a 审查裁定 2，主菜单）：同一个作用域判断，主菜单的热键照样要认工具栏按钮。M1：方向键照常展开；M2：按钮上的 Enter 归按钮，
  // 抽屉照常打开，主菜单不因为 Initial 态「任意键展开」先 preventDefault 掉它。
  // 49x：从选歌页点首页回来的主菜单是 TopLevel（官方 `LogoArriving(resuming)`），要 Initial 态就冷启动（`helpers/navigation.ts` 的 `gotoMainMenuInitial`）。
})
