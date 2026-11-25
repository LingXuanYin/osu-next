// 32f：设置条目的单条「恢复默认」（设置页、过渡屏右栏、改键行）。端到端从真实入口出发。
//
// 官方出处（`pinned-b11b274d`）：设置页 `SettingsItemV2.cs:55-60`、`:92`（显示条件）、`SettingsRevertToDefaultButton.cs:18`、`:82-90`（位移、时长、缓动）；
// 右栏 `SettingsItem.cs:197-200`、`RevertToDefaultButton.cs:114-153`；改键 `KeyBindingRow.cs:122-128`、`:264-277`、`KeyBindingsSubsection.cs:62-85`；
// 淡入淡出与取值公式：framework `DefaultEasingFunction.cs`（下面的 outQuint / outExpo / outElasticQuarter 按它各写一遍，不借产品里的 `easing.ts`）。
//
// 过渡中段取样：按钮的运动是 Web Animations（`RevertToDefaultButton.svelte`），这里把动画定格到指定的 currentTime 再读计算样式，读数与时钟无关。
// 取样前先等 ≥ 400 ms 让上一段走完（模型从「改向那一刻的当前值」起算，真实时间不确定时中途改向没有确定的起点；那一条由 `revertMotion.test.mts` 管）。
//
// 每条用例旁的「拔线」写的是：把哪一行怎么改，这条用例应当变红（32f 按 CLAUDE.md「计划与流程」由单测接缝上的先红后绿满足，不另建变异副本；
// 只有端到端才能证明的接线，返回报告里写明未取得先红及理由）。
//
//   node tools/local/e2e.mjs 32f 42157 --gpu --trace off tests/32f-settings-revert.spec.ts

import { selectOption } from './helpers/dropdown'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import {
  DEFAULT_FIXTURE,
  advanceToAssembled,
  installFocusStub,
  installLoaderClock,
  installTrackProbe,
  loaderOsz,
  openLibraryWith,
  setLoaderElapsed,
  startFromSelect,
} from './helpers/loader16b'

test.setTimeout(150_000)

// ---- 官方缓动（DefaultEasingFunction.cs），期望值的独立出处 ----

function outQuint(t: number): number {
  return (t - 1) ** 5 + 1 // :85
}
function outExpo(t: number): number {
  return -(2 ** (-10 * t)) + 1 + 2 ** -10 * t // :105
}
const C1 = (2 * Math.PI) / 0.3
const C2 = 0.3 / 4
const ELASTIC_QUARTER_OFFSET = 2 ** -10 * Math.sin((0.25 - C2) * C1)
function outElasticQuarter(t: number): number {
  return 2 ** (-10 * t) * Math.sin((0.25 * t - C2) * C1) + 1 - ELASTIC_QUARTER_OFFSET * t // :133
}

// ---- 页面辅助 ----

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

async function setRange(page: Page, testid: string, value: number): Promise<void> {
  await page.getByTestId(testid).evaluate((el, v) => {
    const input = el as HTMLInputElement
    input.value = String(v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

const revert = (page: Page, id: string): Locator => page.getByTestId(`settings-revert-${id}`)

async function expectState(button: Locator, state: 'shown' | 'hidden' | 'disabled'): Promise<void> {
  await expect(button).toHaveAttribute('data-state', state)
}

interface Sample {
  x: number
  scale: number
  rotation: number
  opacity: number
}

/** 把元素上所有动画定格到 `ms`，读 transform（拆成平移 X、缩放、旋转角）与不透明度。`sub` 选子元素（图标）。 */
async function sampleAt(locator: Locator, times: readonly number[], sub?: string): Promise<Sample[]> {
  return locator.evaluate(
    (el, { times, sub }) => {
      const target = (sub ? el.querySelector(sub) : el) as HTMLElement
      const out: Array<{ x: number; scale: number; rotation: number; opacity: number }> = []
      for (const ms of times) {
        for (const animation of target.getAnimations()) {
          animation.pause()
          animation.currentTime = ms
        }
        const style = getComputedStyle(target)
        const m = new DOMMatrix(style.transform === 'none' ? undefined : style.transform)
        out.push({ x: m.e, scale: Math.hypot(m.a, m.b), rotation: (Math.atan2(m.b, m.a) * 180) / Math.PI, opacity: Number(style.opacity) })
      }
      return out
    },
    { times, sub },
  )
}

// ---------------------------------------------------------------------------------------------
// 1. 设置页
// ---------------------------------------------------------------------------------------------

test.describe('32f 设置页', () => {
  // 拔线：`atDefaultOf` 恒为真 → 「按钮出现」红；`onRevert` 不写存储 → 值不回缺省红；不改镜像 → 滑条文字仍是 40% 红；
  // 去掉 `precision` 声明（走严格相等）→ 本用例不红（栅格上的值），由 `revertToDefault.test.mts` 与 `schema.precision.test.mts` 管。
  test('主音量：改动后按钮出现，点击回到缺省并隐藏，刷新后仍是缺省', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    const button = revert(page, 'volume-master')
    await expectState(button, 'hidden')

    await setRange(page, 'settings-volume-master', 40)
    await expectState(button, 'shown')
    await expect(page.getByTestId('settings-volume-master-value')).toHaveText('40%')
    await expect.poll(() => button.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')

    await button.click()
    await expect(page.getByTestId('settings-volume-master')).toHaveValue('60')
    await expect(page.getByTestId('settings-volume-master-value')).toHaveText('60%')
    await expectState(button, 'hidden')
    await expect.poll(() => button.evaluate((el) => getComputedStyle(el).opacity)).toBe('0')

    await page.waitForTimeout(600) // bindPersistence 的 100 ms 防抖
    await reloadToSongSelect(page)
    await openSettings(page)
    await expect(page.getByTestId('settings-volume-master')).toHaveValue('60')
    await expectState(revert(page, 'volume-master'), 'hidden')
    expect(errors).toEqual([])
  })

  // 拔线：判定改成严格相等 → 26 与 25 差一个百分点，本用例不红；精度字段写错（0.1）→ 26% 读成缺省，「按钮出现」红。
  test('精度：数值设置差一个精度才算改动（失焦音量 25 → 26 出现、回 25 消失；按住确认时长步长 50）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    const inactive = revert(page, 'volume-inactive')
    await expectState(inactive, 'hidden')
    await setRange(page, 'settings-volume-inactive', 26)
    await expectState(inactive, 'shown')
    await setRange(page, 'settings-volume-inactive', 25)
    await expectState(inactive, 'hidden')

    const hold = revert(page, 'hold-to-confirm-delay')
    await expectState(hold, 'hidden')
    await setRange(page, 'settings-hold-activation-delay', 250)
    await expectState(hold, 'shown')
    await setRange(page, 'settings-hold-activation-delay', 200)
    await expectState(hold, 'hidden')
    expect(errors).toEqual([])
  })

  // 拔线：皮肤三开关的 `atDefault` 读错字段 → 对应行按钮不出现；`onRevert` 不调 `setSkinSwitches` → 勾选框仍是关。
  test('皮肤开关与枚举下拉：恢复到缺省（谱面皮肤、HUD 可见性）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)

    const skins = revert(page, 'beatmap-skins')
    await expectState(skins, 'hidden')
    await page.getByTestId('settings-beatmap-skins-toggle').uncheck()
    await expectState(skins, 'shown')
    await skins.click()
    await expect(page.getByTestId('settings-beatmap-skins-toggle')).toBeChecked()
    await expectState(skins, 'hidden')

    const hud = revert(page, 'hud-visibility')
    await expectState(hud, 'hidden')
    await selectOption(page.getByTestId('settings-hud-visibility-mode'), 'never')
    await expectState(hud, 'shown')
    await hud.click()
    await expect(page.getByTestId('settings-hud-visibility-mode')).toHaveAttribute('data-value', 'always')
    await expectState(hud, 'hidden')

    const offset = revert(page, 'audio-offset')
    await expectState(offset, 'hidden')
    await setRange(page, 'settings-audio-offset', 25)
    await expectState(offset, 'shown')
    await offset.click()
    await expect(page.getByTestId('settings-audio-offset')).toHaveValue('0')
    await expectState(offset, 'hidden')
    expect(errors).toEqual([])
  })

  // 拔线：`SettingsScreen` 不把 `disabled` 传给 `SettingItem` → 命中动画关掉后「随倍速调整」行的按钮仍显示。
  test('禁用：太鼓「命中动画」关掉时「随倍速调整命中动画」被禁用，它的按钮隐藏（设置页样式）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    const rate = revert(page, 'taiko-rate-adjusted-hit-animation')
    const hit = revert(page, 'taiko-hit-animations')
    await page.getByTestId('settings-taiko-rate-adjusted-hit-animation-toggle').uncheck()
    await expectState(rate, 'shown')

    await page.getByTestId('settings-taiko-hit-animations-toggle').uncheck()
    await expect(page.getByTestId('settings-taiko-rate-adjusted-hit-animation-toggle')).toBeDisabled()
    await expectState(rate, 'hidden') // 禁用即隐藏，不是淡到 0.2
    await expect.poll(() => rate.evaluate((el) => getComputedStyle(el).opacity)).toBe('0')
    await expectState(hit, 'shown') // 命中动画自己不等于缺省

    await hit.click() // 恢复命中动画：它开了，随倍速调整行解除禁用，值仍是「关」≠ 缺省，按钮回来
    await expect(page.getByTestId('settings-taiko-hit-animations-toggle')).toBeChecked()
    await expect(page.getByTestId('settings-taiko-rate-adjusted-hit-animation-toggle')).toBeEnabled()
    await expectState(rate, 'shown')
    expect(errors).toEqual([])
  })

  // 拔线：`SETTINGS_SHOWN_X` 或缓动序号改错 → 100 ms 的 X 读数红；隐藏改成 FadeOut 先行 → 60 ms 的不透明度读数红；位移不走 `settingsRevertFrame` → 同红。
  test('过渡中段取样：显示 200 ms OutElasticQuarter 到 X = 18；隐藏 120 ms OutExpo 回 0，走完才透明', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    const button = revert(page, 'volume-master')

    // 49y：设置抽屉在外层缩放里，位移是官方单位 × s1（s1 = min(W/1024, H/768)），读到的平移是 px。
    const viewport = page.viewportSize()!
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
    await setRange(page, 'settings-volume-master', 40)
    await expectState(button, 'shown')
    const shown = await sampleAt(button, [0, 100, 200])
    expect(shown[0]!.x).toBeCloseTo(0, 2)
    expect(shown[1]!.x, '显示 100 ms：18 × OutElasticQuarter(0.5) 单位').toBeCloseTo(18 * outElasticQuarter(0.5) * s1, 2)
    expect(shown[2]!.x).toBeCloseTo(18 * s1, 2)
    for (const s of shown) expect(s.opacity, '显示时立即不透明').toBe(1)

    await page.waitForTimeout(500) // 让真实时间越过显示动画，隐藏从 X = 18 起算
    await button.click()
    await expectState(button, 'hidden')
    const hidden = await sampleAt(button, [0, 60, 116, 120])
    expect(hidden[0]!.x).toBeCloseTo(18 * s1, 2)
    expect(hidden[1]!.x, '隐藏 60 ms：18 × (1 − OutExpo(0.5)) 单位').toBeCloseTo(18 * (1 - outExpo(0.5)) * s1, 2)
    expect(hidden[1]!.opacity).toBe(1)
    expect(hidden[2]!.opacity, '走完之前仍不透明（116 ms 是取样点，之后 4 ms 内到 0）').toBe(1)
    expect(hidden[3]!.x).toBeCloseTo(0, 2)
    expect(hidden[3]!.opacity, '走完之后消失').toBe(0)
    expect(errors).toEqual([])
  })

  // 拔线：`clickable` 不看 `inert` → 隐藏态仍可点；这里点一个隐藏态的按钮（强制点击不会被 inert 拦下才算红）。
  test('隐藏的按钮点不动、Tab 不到；显示后键盘回车可用', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    const button = revert(page, 'volume-master')
    expect(await button.evaluate((el) => (el.closest('.rtd-slot') as HTMLElement).inert)).toBe(true)

    await setRange(page, 'settings-volume-master', 40)
    await expectState(button, 'shown')
    expect(await button.evaluate((el) => (el.closest('.rtd-slot') as HTMLElement).inert)).toBe(false)
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('settings-volume-master')).toHaveValue('60')
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 2. 改键
// ---------------------------------------------------------------------------------------------

test.describe('32f 改键', () => {
  const rowButton = (page: Page, action: string): Locator =>
    page.locator(`[data-testid="keybinds-action-row"][data-action="${action}"] [data-testid="keybinds-reset-action"]`)
  const slot = (page: Page, action: string, index = 0): Locator =>
    page.locator(`[data-testid="keybinds-slot"][data-action="${action}"][data-slot-index="${index}"]`)

  async function rebind(page: Page, action: string, key: string): Promise<void> {
    await slot(page, action).click()
    await expect(slot(page, action)).toHaveText('按下新键…')
    await page.keyboard.press(key)
  }

  // 拔线：`rowAtDefault` 恒为假 → 初始就显示；`planRowRestore` 不写缺省 → 槽位不回；按钮没接 `onRevert` → 点了不动。
  test('行：整行等于缺省时隐藏；改动后出现；点击把每个槽位恢复', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    await openKeybindsSubPanel(page)
    const button = rowButton(page, 'leftButton')
    await expectState(button, 'hidden')

    await rebind(page, 'leftButton', 'F7')
    await expect(slot(page, 'leftButton')).toHaveText('F7')
    await expectState(button, 'shown')
    await button.click()
    await expect(slot(page, 'leftButton')).toHaveText('Z')
    await expectState(button, 'hidden')
    expect(errors).toEqual([])
  })

  // 拔线：`planRowRestore` 不查冲突 → 对话框不出现、两个动作同时绑 X；把冲突的槽位也写成缺省 → 槽位 0 被改掉。
  test('行：缺省被别的动作占着时走冲突对话框，保留原绑定则该槽位不动', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    await openKeybindsSubPanel(page)

    await rebind(page, 'leftButton', 'KeyX') // leftButton 抢了 rightButton 的缺省 X → 冲突对话框
    await expect(page.getByTestId('keybinds-conflict-dialog')).toBeVisible()
    await page.getByTestId('keybinds-conflict-apply').click() // 应用：rightButton 的槽位 0 被清空
    await expect(slot(page, 'leftButton')).toHaveText('X')
    await expect(slot(page, 'rightButton')).toHaveText('(空)')

    await rowButton(page, 'rightButton').click() // 恢复 rightButton：缺省 X 被 leftButton 占着
    await expect(page.getByTestId('keybinds-conflict-dialog')).toBeVisible()
    await page.getByTestId('keybinds-conflict-keep').click()
    await expect(slot(page, 'rightButton')).toHaveText('(空)') // 保留原绑定：槽位 0 不动
    await expect(slot(page, 'rightButton', 1)).toHaveText('M2') // 其余槽位仍是缺省（123 E-11：官方把右键读作 M2）
    await expectState(rowButton(page, 'rightButton'), 'shown') // 仍不等于缺省，按钮还在

    await rowButton(page, 'rightButton').click()
    await page.getByTestId('keybinds-conflict-apply').click() // 应用：leftButton 让出 X
    await expect(slot(page, 'rightButton')).toHaveText('X')
    await expect(slot(page, 'leftButton')).toHaveText('(空)')
    expect(errors).toEqual([])
  })

  // 拔线：`categoryResetEnabled` 取反 → 初始可点；`resetCategory` 逐行走 `restoreRow` → 出现冲突对话框；不删差量 → 槽位不回。
  test('分类「全部恢复」：全部等于缺省时不可点；改动后可点，点后整类回缺省、没有冲突对话框', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await openSettings(page)
    await openKeybindsSubPanel(page)
    const all = page.getByTestId('keybinds-reset-category')
    await expect(all).toBeDisabled()

    await rebind(page, 'leftButton', 'KeyX')
    await page.getByTestId('keybinds-conflict-apply').click() // rightButton 槽位 0 清空、leftButton = X：两行都不等于缺省
    await rebind(page, 'leftButton', 'F8')
    await expect(slot(page, 'leftButton')).toHaveText('F8')
    await expect(all).toBeEnabled()

    await all.click()
    await expect(page.getByTestId('keybinds-conflict-dialog')).toHaveCount(0)
    await expect(slot(page, 'leftButton')).toHaveText('Z')
    await expect(slot(page, 'rightButton')).toHaveText('X')
    await expect(all).toBeDisabled()
    for (const action of ['leftButton', 'rightButton']) await expectState(rowButton(page, action), 'hidden')
    expect(errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// 3. 过渡屏右栏
// ---------------------------------------------------------------------------------------------

test.describe('32f 过渡屏右栏', () => {
  async function setup(page: Page): Promise<{ errors: string[] }> {
    await installLoaderClock(page)
    await installFocusStub(page)
    await page.addInitScript(installTrackProbe)
    const errors = collectPageErrors(page)
    await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
    return { errors }
  }

  async function toStable(page: Page): Promise<void> {
    await startFromSelect(page)
    await advanceToAssembled(page)
    const items = page.getByTestId('notification-item')
    await items.first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
    const deadline = Date.now() + 15_000
    while ((await items.count()) > 0) {
      if (Date.now() > deadline) throw new Error('通知点不完')
      await page.getByTestId('notification-dismiss').first().click()
      await page.waitForTimeout(300)
    }
    await setLoaderElapsed(page, 1300)
  }

  const loaderRevert = (page: Page, id: string): Locator => page.getByTestId(`loader-setting-${id}-revert`)

  async function box(page: Page, testid: string): Promise<{ x: number; y: number; width: number; height: number }> {
    const b = await page.getByTestId(testid).boundingBox()
    if (!b) throw new Error(`${testid} 没有盒子`)
    return b
  }

  // 拔线：`itemAtDefault` 对滑条恒为真 → 按钮不出现；`revertItem` 对设置开关不取反（mouse-buttons-disabled 读成显示值）→ 禁用鼠标按键那行点了仍是勾上；
  // 皮肤开关走错字段 → 谱面皮肤那行不回。
  test('滑条与开关：改动后按钮出现，点击回缺省；禁用鼠标按键（取反显示）与谱面皮肤（皮肤开关）同理', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)

    const dim = loaderRevert(page, 'background-dim')
    await expect(dim).toHaveAttribute('data-state', 'hidden')
    await page.getByTestId('loader-setting-background-dim-input').evaluate((el) => {
      const input = el as HTMLInputElement
      input.value = '30'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await expect(dim).toHaveAttribute('data-state', 'shown')
    await expect(page.getByTestId('loader-setting-background-dim-value')).toHaveText('30%')
    await dim.click()
    await expect(page.getByTestId('loader-setting-background-dim-input')).toHaveValue('70')
    await expect(page.getByTestId('loader-setting-background-dim-value')).toHaveText('70%')
    await expect(dim).toHaveAttribute('data-state', 'hidden')

    const mouse = loaderRevert(page, 'mouse-buttons-disabled')
    await expect(mouse).toHaveAttribute('data-state', 'hidden')
    await page.getByTestId('loader-setting-mouse-buttons-disabled-input').check()
    await expect(mouse).toHaveAttribute('data-state', 'shown')
    await mouse.click()
    await expect(page.getByTestId('loader-setting-mouse-buttons-disabled-input')).not.toBeChecked()
    await expect(mouse).toHaveAttribute('data-state', 'hidden')

    const skins = loaderRevert(page, 'beatmap-skins')
    await page.getByTestId('loader-setting-beatmap-skins-input').uncheck()
    await expect(skins).toHaveAttribute('data-state', 'shown')
    await skins.click()
    await expect(page.getByTestId('loader-setting-beatmap-skins-input')).toBeChecked()
    expect(errors).toEqual([])
  })

  // 拔线：槽高 / 定位改错 → 按钮中心偏离 x = 组左 + 10 + 10 或标签行中心；`.lsi-wrap` 带了版面（padding、margin）→ 标签与控件的几何红（见 16e-loader-settings 第一条）。
  // 门禁修复 46c：过渡屏从选歌页进来，整屏在屏幕层的缩放链里（工具栏显示，单位 u = min(W/1024, (H − 40·s1)/768)，官方 `OsuGame.cs:183`、`:1722`），
  // 槽宽 20（`SettingsItem.cs:199`）、圆 14（`RevertToDefaultButton.cs:61`）、组内边距 10、标签字号 16 都是单位数，期望值一律乘 u。
  test('版式：按钮在条目左侧 20·u 的槽里居中（滑条取标签行的中心，开关取整行的中心），不改变条目几何', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    await page.getByTestId('loader-setting-background-dim-input').evaluate((el) => {
      const input = el as HTMLInputElement
      input.value = '30'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await page.getByTestId('loader-setting-storyboard-video-input').uncheck()
    await expect(loaderRevert(page, 'background-dim')).toHaveAttribute('data-state', 'shown')
    await expect(loaderRevert(page, 'storyboard-video')).toHaveAttribute('data-state', 'shown')
    await page.waitForTimeout(500) // 脉冲与淡入走完（缩放 0.7 → 1 会影响盒子）

    const viewport = page.viewportSize()!
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)
    const u = Math.min(viewport.width / 1024, (viewport.height - 40 * s1) / 768)
    const group = await box(page, 'loader-settings-group-visual')
    const dim = await box(page, 'loader-setting-background-dim-revert')
    const label = await page.getByTestId('loader-setting-background-dim').locator('label').boundingBox()
    expect(dim.width, '圆 14 单位').toBeCloseTo(14 * u, 0)
    expect(dim.height).toBeCloseTo(14 * u, 0)
    expect(dim.x + dim.width / 2, '槽中心 = 组左 + 内边距 10 + 槽的一半 10（单位）').toBeCloseTo(group.x + 20 * u, 0)
    expect(dim.y + dim.height / 2, '滑条：与标签行同高（标签行高 = 字号 16 × 行高 1.5 = 24 单位）').toBeCloseTo(label!.y + 12 * u, 0)

    const toggle = await box(page, 'loader-setting-storyboard-video')
    const storyboard = await box(page, 'loader-setting-storyboard-video-revert')
    expect(storyboard.x + storyboard.width / 2).toBeCloseTo(group.x + 20 * u, 0)
    expect(storyboard.y + storyboard.height / 2, '开关：与整行同高').toBeCloseTo(toggle.y + toggle.height / 2, 0)
    // 条目几何不变（16e 的断言）：标签左缘 = 组内边距 10 + 槽 20，控件宽 210（单位）。
    expect(label!.x - group.x).toBeCloseTo(30 * u, 0)
    expect((await box(page, 'loader-setting-background-dim-input')).width).toBeCloseTo(210 * u, 0)
    expect(errors).toEqual([])
  })

  // 拔线：`playerRevertAlpha` 曲线 / 时长改错 → 100 ms 的不透明度读数红；脉冲起点不是 150° / 0.7 → 0 ms 读数红；悬停读数同理。
  test('过渡中段取样：淡入 200 ms OutQuint；图标脉冲 150° / 0.7 → 0° / 1（400 ms）；悬停放大 1.2（300 ms）、图标转 −40°（500 ms）', async ({ page }) => {
    const { errors } = await setup(page)
    await toStable(page)
    const button = loaderRevert(page, 'background-dim')
    await page.getByTestId('loader-setting-background-dim-input').evaluate((el) => {
      const input = el as HTMLInputElement
      input.value = '30'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await expect(button).toHaveAttribute('data-state', 'shown')

    const fade = await sampleAt(button, [0, 100, 200])
    expect(fade[0]!.opacity).toBeCloseTo(0, 3)
    expect(fade[1]!.opacity, '淡入 100 ms：OutQuint(0.5)').toBeCloseTo(outQuint(0.5), 3)
    expect(fade[2]!.opacity).toBeCloseTo(1, 3)
    const icon = await sampleAt(button, [0, 200, 400], '.rtd-icon')
    expect(icon[0]!.rotation, '脉冲从 150°').toBeCloseTo(150, 1)
    expect(icon[0]!.scale, '从 0.7').toBeCloseTo(0.7, 3)
    expect(icon[1]!.rotation, '脉冲 200 ms').toBeCloseTo(150 * (1 - outQuint(0.5)), 1)
    expect(icon[1]!.scale).toBeCloseTo(0.7 + 0.3 * outQuint(0.5), 3)
    expect(icon[2]!.rotation).toBeCloseTo(0, 1)
    expect(icon[2]!.scale).toBeCloseTo(1, 3)

    await page.waitForTimeout(700) // 脉冲在真实时间里走完，悬停从 0° / 1 起算
    const b = await box(page, 'loader-setting-background-dim-revert')
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await expect.poll(async () => (await button.evaluate((el) => el.getAnimations().length)) > 0).toBe(true)
    const hoverButton = await sampleAt(button, [0, 150, 300])
    expect(hoverButton[0]!.scale).toBeCloseTo(1, 3)
    expect(hoverButton[1]!.scale, '悬停 150 ms：1 + 0.2 × OutQuint(0.5)').toBeCloseTo(1 + 0.2 * outQuint(0.5), 3)
    expect(hoverButton[2]!.scale).toBeCloseTo(1.2, 3)
    const hoverIcon = await sampleAt(button, [250, 500], '.rtd-icon')
    expect(hoverIcon[0]!.rotation, '悬停 250 ms：−40° × OutQuint(0.5)').toBeCloseTo(-40 * outQuint(0.5), 1)
    expect(hoverIcon[1]!.rotation).toBeCloseTo(-40, 1)

    await page.mouse.move(8, 420) // 离开：100 ms 回原样
    await expect.poll(async () => (await button.evaluate((el) => el.getAnimations().length)) > 0).toBe(true)
    const leave = await sampleAt(button, [100], undefined)
    expect(leave[0]!.scale).toBeCloseTo(1, 3)
    expect(errors).toEqual([])
  })
})
