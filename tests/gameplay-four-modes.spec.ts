// 四个模式各自的 demo `.osz` 能不能真的走完「导入 → 选歌 → 开始游玩」并画出自己那一套。
//
// **为什么这条测试非有不可**：其余端到端用例全部只跑 osu!。taiko/catch/mania 的单元测试
// 测的是 ruleset 的纯逻辑——不经过 `src/modes/registry.ts` 的分派、不经过真实游玩屏、不经过渲染。
// 换句话说，注册表接错线（比如三个模式全落到 osu! 分支）不会让任何既有测试变红。
//
// **断言里那个物件总数是刻意的**：四个 demo 的**原始** hitobject 数其实两两相同
// （osu 84 / catch 84、taiko 88 / mania 88），单看原始数分辨不出模式。
// 而屏幕上那个总数是**各模式转换器 + 嵌套物件模型**算出来的，四个模式各不相同
// ——所以它同时验证了「分派对了」与「跑的是这个模式自己的转换链」。
// 一句「有 canvas 且无报错」是不够的：我第一次就是用那种弱断言，让一张
// **taiko 渲染成 osu! 命中圈**的截图通过了检查（当时的真实原因是我把四次导入放进同一个
// test，IndexedDB 累积、`start-difficulty.first()` 每次都选中最先导入的那张图）。
import { expect } from '@playwright/test'
import { test } from './helpers/seededTest'
import { demoOszPayload, type DemoMode } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'

/** 屏幕上「已判定 / 总数」里的总数。由各模式自己的转换链决定，故可用来区分模式。 */
const EXPECTED_TOTAL: Record<string, number> = {
  osu: 94,
  taiko: 88,
  catch: 119,
  mania: 93,
}

for (const mode of Object.keys(EXPECTED_TOTAL) as DemoMode[]) {
  // 每个模式**独立一个 test**：Playwright 按 test 隔离存储上下文。放在同一个 test 里循环导入，
  // IndexedDB 会累积，选中的永远是第一次导入的那张图。
  test(`${mode}: demo .osz 导入后进入游玩，跑的是该模式自己的转换链`, { tag: '@core' }, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`)
    })

    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload(mode))

    const startButton = page.getByTestId('start-difficulty').first()
    await expect(startButton).toBeVisible({ timeout: 20000 })
    await startButton.click()

    // 舞台 + 血条都出现 = ruleset、渲染器、时钟三者均已就绪
    //
    // D203（02g 第二阶段）：`hud-health` 与 `playfield-stage` 不同时出现——HUD 那一组要等加载期结束
    // （解码、图集烘焙、`clock.play()`）才挂上，机器忙时这段超过 `expect` 的默认 5 s（19h-b 终稿回归
    // 红过；忙时单跑 ×10 是 2 过 8 红）。所以先等游玩状态机真正进入 `playing`（默认 20 s，同一个
    // 地基级等待点，见 `tests/helpers/gameplayReady.ts`），再断言血条可见。这条等待是等就绪信号，
    // 不是对加载速度的断言：延长它不放宽任何被测性质。
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await waitForGameplayPlaying(page)
    await expect(page.getByTestId('hud-health')).toBeVisible()

    // 让渲染循环真的跑一段，确认它不是"起来就炸"
    await page.waitForTimeout(2000)

    const progress = await page.getByTestId('hud-progress').textContent()
    const total = Number((progress ?? '').split('/')[1]?.trim())
    expect(total, `${mode}: 物件总数 ${total} 与该模式的期望 ${EXPECTED_TOTAL[mode]} 不符——` +
      `注册表可能分派到了别的模式，或该模式的转换链变了`).toBe(EXPECTED_TOTAL[mode])

    // #10 A7：默认皮肤下误差条按模式分（官方 12df2e4）：catch 左右两份彩色方块条（`CatchArgonSkinTransformer.cs:51-69`），其余模式左右两份竖条。
    const meterKind = mode === 'catch' ? 'colour-error' : 'hit-error'
    const otherKind = mode === 'catch' ? 'hit-error' : 'colour-error'
    // 一次 evaluate 读完三项：CI 的软件渲染下每次 expect 往返约 2 s，分三次读会把这条 @core 用例推过 30 s 的上限。
    const meters = await page.evaluate(([kind, other]) => ({
      left: document.querySelectorAll(`[data-testid="hud-${kind}-left"]`).length,
      right: document.querySelectorAll(`[data-testid="hud-${kind}-right"]`).length,
      otherLeft: document.querySelectorAll(`[data-testid="hud-${other}-left"]`).length,
    }), [meterKind, otherKind] as const)
    expect(meters, `${mode}: 误差条应为左右各一份 ${meterKind}、没有 ${otherKind}`).toEqual({ left: 1, right: 1, otherLeft: 0 })

    expect(errors, `${mode} 有页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}
