// introTimeline 纯函数核实：把官方 `IntroTriangles.cs` `TrianglesIntroSequence.LoadComplete()`
// （第 185–260 行）的绝对时间轴，逐点对照 `introFrameAt(elapsedMs)` 的输出。
//
// 表格覆盖：每个区间的内部代表值 + 每个区间边界值本身（199/200/399/400/699/700/899/900/
// 1059/1060/1449/1450/1649/1650/1849/1850/2079/2080/2999/3000/3500），逐行深比较整帧。
// 离线可测，不涉及 DOM / 计时器 / 音频。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  INTRO_LOGO_1_MS,
  INTRO_LOGO_2_MS,
  INTRO_LOGO_SCALE_DURATION_MS,
  INTRO_RULESETS_1_MS,
  INTRO_RULESETS_2_MS,
  INTRO_RULESETS_3_MS,
  INTRO_TEXT_1_MS,
  INTRO_TEXT_2_MS,
  INTRO_TEXT_3_MS,
  INTRO_TEXT_4_MS,
  INTRO_TEXT_GLITCH_MS,
  INTRO_TOTAL_MS,
  introFrameAt,
  type IntroFrame,
} from './introTimeline.ts'

test('时间点常量逐字对应官方 IntroTriangles.cs 第 171–183 行', () => {
  assert.equal(INTRO_TEXT_1_MS, 200)
  assert.equal(INTRO_TEXT_2_MS, 400)
  assert.equal(INTRO_TEXT_3_MS, 700)
  assert.equal(INTRO_TEXT_4_MS, 900)
  assert.equal(INTRO_TEXT_GLITCH_MS, 1060)
  assert.equal(INTRO_RULESETS_1_MS, 1450)
  assert.equal(INTRO_RULESETS_2_MS, 1650)
  assert.equal(INTRO_RULESETS_3_MS, 1850)
  assert.equal(INTRO_LOGO_SCALE_DURATION_MS, 920)
  assert.equal(INTRO_LOGO_1_MS, 2080)
  // 官方第 183 行 `logo_2 = logo_1 + logo_scale_duration`。
  assert.equal(INTRO_LOGO_2_MS, INTRO_LOGO_1_MS + INTRO_LOGO_SCALE_DURATION_MS)
  assert.equal(INTRO_LOGO_2_MS, 3000)
  assert.equal(INTRO_TOTAL_MS, INTRO_LOGO_2_MS)
})

// 各阶段共享的空帧片段（仅作书写便利；每行仍逐字段深比较整帧，漏改任一字段都会在该行暴露）。
// 表格只列离散字段；连续量在文件后半单独核。
type DiscreteFrame = Pick<IntroFrame, 'welcomeText' | 'welcomeTextVisible' | 'trianglesVisible' | 'rulesetsVisible' | 'rulesetsScale' | 'lazerLogoVisible' | 'complete'>

const BEFORE_TEXT: DiscreteFrame = {
  welcomeText: '',
  welcomeTextVisible: true,
  trianglesVisible: false,
  rulesetsVisible: false,
  rulesetsScale: 0,
  lazerLogoVisible: false,
  complete: false,
}

interface Case {
  readonly t: number
  readonly expected: DiscreteFrame
}

const cases: readonly Case[] = [
  // ---- [0, 200)：欢迎文字还没出现 ----
  { t: 0, expected: BEFORE_TEXT },
  { t: 100, expected: BEFORE_TEXT },
  { t: 199, expected: BEFORE_TEXT },

  // ---- [200, 400)：官方第 198 行 "wel" ----
  { t: 200, expected: { ...BEFORE_TEXT, welcomeText: 'wel' } },
  { t: 250, expected: { ...BEFORE_TEXT, welcomeText: 'wel' } },
  { t: 399, expected: { ...BEFORE_TEXT, welcomeText: 'wel' } },

  // ---- [400, 700)：官方第 201 行 "welcome" ----
  { t: 400, expected: { ...BEFORE_TEXT, welcomeText: 'welcome' } },
  { t: 500, expected: { ...BEFORE_TEXT, welcomeText: 'welcome' } },
  { t: 699, expected: { ...BEFORE_TEXT, welcomeText: 'welcome' } },

  // ---- [700, 900)：官方第 204 行 "welcome to" ----
  { t: 700, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to' } },
  { t: 800, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to' } },
  { t: 899, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to' } },

  // ---- [900, 1060)：官方第 208 行 "welcome to osu!next"，三角层尚未出现 ----
  { t: 900, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!next' } },
  { t: 1000, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!next' } },
  { t: 1059, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!next' } },

  // ---- [1060, 1450)：官方第 213 行 triangles.FadeIn() ----
  {
    t: 1060,
    expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!next', trianglesVisible: true },
  },
  {
    t: 1200,
    expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!next', trianglesVisible: true },
  },
  {
    t: 1449,
    expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!next', trianglesVisible: true },
  },

  // ---- [1450, 1650)：官方第 219/220 行欢迎文字与三角层淡出，第 218 行模式图标行淡入并缩到 0.8 ----
  {
    t: 1450,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 1,
      lazerLogoVisible: false,
      complete: false,
    },
  },
  {
    t: 1500,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 1,
      lazerLogoVisible: false,
      complete: false,
    },
  },
  {
    t: 1649,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 1,
      lazerLogoVisible: false,
      complete: false,
    },
  },

  // ---- [1650, 1850)：官方第 225 行 rulesets.ScaleTo(2) ----
  {
    t: 1650,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 2,
      lazerLogoVisible: false,
      complete: false,
    },
  },
  {
    t: 1750,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 2,
      lazerLogoVisible: false,
      complete: false,
    },
  },
  {
    t: 1849,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 2,
      lazerLogoVisible: false,
      complete: false,
    },
  },

  // ---- [1850, 2080)：官方第 230 行 rulesets.ScaleTo(4) ----
  {
    t: 1850,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 4,
      lazerLogoVisible: false,
      complete: false,
    },
  },
  {
    t: 2000,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 4,
      lazerLogoVisible: false,
      complete: false,
    },
  },
  {
    t: 2079,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 4,
      lazerLogoVisible: false,
      complete: false,
    },
  },

  // ---- [2080, 3000)：官方第 236 行 rulesets.FadeOut()、第 239 行 lazerLogo.FadeIn() ----
  {
    t: 2080,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: false,
      rulesetsScale: 0,
      lazerLogoVisible: true,
      complete: false,
    },
  },
  {
    t: 2500,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: false,
      rulesetsScale: 0,
      lazerLogoVisible: true,
      complete: false,
    },
  },
  {
    t: 2999,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: false,
      rulesetsScale: 0,
      lazerLogoVisible: true,
      complete: false,
    },
  },

  // ---- [3000, ∞)：官方第 246–259 行 logo_2 的 LoadMenu() ----
  {
    t: 3000,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: false,
      rulesetsScale: 0,
      lazerLogoVisible: false,
      complete: true,
    },
  },
  {
    t: 3500,
    expected: {
      welcomeText: 'welcome to osu!next',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: false,
      rulesetsScale: 0,
      lazerLogoVisible: false,
      complete: true,
    },
  },
]

// 表格只管离散字段；连续量（字距、间距、外层缩放、logo 缩放与进度）在下面单独按官方公式核。
function discrete(frame: IntroFrame): DiscreteFrame {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(BEFORE_TEXT)) out[k] = (frame as unknown as Record<string, unknown>)[k]
  return out as unknown as DiscreteFrame
}

test('introFrameAt：每个区间内部代表值与每个边界值逐一匹配时间点表格', () => {
  for (const { t, expected } of cases) {
    assert.deepEqual(discrete(introFrameAt(t)), expected, `t=${t}`)
  }
})

test('introFrameAt：负数 elapsedMs 等价于 0', () => {
  assert.deepEqual(introFrameAt(-50), introFrameAt(0))
  assert.deepEqual(discrete(introFrameAt(-50)), cases[0].expected)
  // 极负值同样被夹到 0，不产出 NaN/异常。
  assert.deepEqual(introFrameAt(Number.NEGATIVE_INFINITY), introFrameAt(0))
})


// ---- 119（A-13）：连续量，公式逐条取自官方 IntroTriangles.cs:204-240 ----
const near = (a: number, b: number, msg: string, eps = 1e-9): void =>
  assert.ok(Math.abs(a - b) <= eps, `${msg}：实际 ${a}，期望 ${b}`)
const inQuad = (x: number): number => x * x
const inQuint = (x: number): number => x * x * x * x * x

test('欢迎文字字距：官方 :186 起始 5，:208 起 text_4 之后 5000 ms 线性到 50', () => {
  near(introFrameAt(0).welcomeSpacing, 5, 't=0')
  near(introFrameAt(900).welcomeSpacing, 5, 't=900')
  near(introFrameAt(1450).welcomeSpacing, 5 + (45 * 550) / 5000, 't=1450（欢迎文字最后一帧）')
  near(introFrameAt(3400).welcomeSpacing, 5 + (45 * 2500) / 5000, '线性不夹到片头结束')
  near(introFrameAt(99999).welcomeSpacing, 50, '5000 ms 后停在 50')
})

test('模式图标行：内层缩放与间距在 1450/1650/1850 瞬切（官方 :216-231），不是平滑过渡', () => {
  const step = (t: number): [number, number] => [introFrameAt(t).rulesetsScale, introFrameAt(t).rulesetsSpacing]
  assert.deepEqual(step(1449), [0, 0])
  assert.deepEqual(step(1450), [1, 200])
  assert.deepEqual(step(1649), [1, 200])
  assert.deepEqual(step(1650), [2, 30])
  assert.deepEqual(step(1849), [2, 30])
  assert.deepEqual(step(1850), [4, 10])
  assert.deepEqual(step(2079), [4, 10])
  assert.deepEqual(step(2080), [0, 0])
})

test('模式图标行外层缩放：1450 起 1000 ms 线性 1→0.8；1850 起以当前值 0.92 用 1000 ms 线性到 1.3（后一段顶掉前一段）', () => {
  near(introFrameAt(0).rulesetsOuterScale, 1, 't=0')
  near(introFrameAt(1450).rulesetsOuterScale, 1, 't=1450')
  near(introFrameAt(1650).rulesetsOuterScale, 0.96, 't=1650')
  near(introFrameAt(1850).rulesetsOuterScale, 0.92, 't=1850')
  near(introFrameAt(2079).rulesetsOuterScale, 0.92 + 0.38 * 0.229, 't=2079')
  near(introFrameAt(2850).rulesetsOuterScale, 1.3, 't=2850')
})

test('lazer logo：出现即 Scale 1.2×1.2，644 ms 停住，再 InQuint 276 ms 收到 0.4；外层 1.2→1.0 走 InQuad 920 ms（官方 :233-240）', () => {
  const at = (t: number): number => introFrameAt(t).lazerLogoScale
  const outer = (t: number): number => 1.2 - 0.2 * inQuad((t - 2080) / 920)
  const inner = (t: number): number => (t < 2724 ? 1.2 : 1.2 - 0.8 * inQuint((t - 2724) / 276))
  near(at(2080), 1.44, 't=2080 出现时已是 1.2×1.2，不从小放大')
  for (const t of [2200, 2500, 2723, 2724, 2800, 2862, 2950, 2999]) near(at(t), inner(t) * outer(t), `t=${t}`)
  // 停住那一段里没有收缩：644 ms 内只有外层 InQuad 在缓慢缩。
  assert.ok(at(2724) > 1.2 * 1.0, '2724 时 logo 仍比 1.2 大')
  // 收尾落在 0.4×~1.0：与主菜单球径 200 对得上（球径换算在 Intro.svelte）。
  near(at(2999), inner(2999) * outer(2999), '收尾')
  assert.ok(at(2999) < 0.42 && at(2999) > 0.4, '收尾 0.4 附近')
  assert.equal(introFrameAt(1000).lazerLogoScale, 0, '不可见时为 0')
  assert.equal(introFrameAt(3000).lazerLogoScale, 0, '到点让位后为 0')
})

test('lazer logo 描画进度：0→1 在 920 ms 内线性（官方 :238 Progress，logo 逐笔画出）', () => {
  near(introFrameAt(2080).lazerLogoProgress, 0, 't=2080')
  near(introFrameAt(2540).lazerLogoProgress, 0.5, 't=2540')
  near(introFrameAt(2999).lazerLogoProgress, 919 / 920, 't=2999')
  assert.equal(introFrameAt(1000).lazerLogoProgress, 0)
})
