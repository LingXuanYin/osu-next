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
const BEFORE_TEXT: IntroFrame = {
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
  readonly expected: IntroFrame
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

  // ---- [900, 1060)：官方第 208 行 "welcome to osu!"，三角层尚未出现 ----
  { t: 900, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!' } },
  { t: 1000, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!' } },
  { t: 1059, expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!' } },

  // ---- [1060, 1450)：官方第 213 行 triangles.FadeIn() ----
  {
    t: 1060,
    expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!', trianglesVisible: true },
  },
  {
    t: 1200,
    expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!', trianglesVisible: true },
  },
  {
    t: 1449,
    expected: { ...BEFORE_TEXT, welcomeText: 'welcome to osu!', trianglesVisible: true },
  },

  // ---- [1450, 1650)：官方第 219/220 行欢迎文字与三角层淡出，第 218 行模式图标行淡入并缩到 0.8 ----
  {
    t: 1450,
    expected: {
      welcomeText: 'welcome to osu!',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 0.8,
      lazerLogoVisible: false,
      complete: false,
    },
  },
  {
    t: 1500,
    expected: {
      welcomeText: 'welcome to osu!',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 0.8,
      lazerLogoVisible: false,
      complete: false,
    },
  },
  {
    t: 1649,
    expected: {
      welcomeText: 'welcome to osu!',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: true,
      rulesetsScale: 0.8,
      lazerLogoVisible: false,
      complete: false,
    },
  },

  // ---- [1650, 1850)：官方第 225 行 rulesets.ScaleTo(2) ----
  {
    t: 1650,
    expected: {
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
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
      welcomeText: 'welcome to osu!',
      welcomeTextVisible: false,
      trianglesVisible: false,
      rulesetsVisible: false,
      rulesetsScale: 0,
      lazerLogoVisible: false,
      complete: true,
    },
  },
]

test('introFrameAt：每个区间内部代表值与每个边界值逐一匹配时间点表格', () => {
  for (const { t, expected } of cases) {
    assert.deepEqual(introFrameAt(t), expected, `t=${t}`)
  }
})

test('introFrameAt：负数 elapsedMs 等价于 0', () => {
  assert.deepEqual(introFrameAt(-50), introFrameAt(0))
  assert.deepEqual(introFrameAt(-50), cases[0].expected)
  // 极负值同样被夹到 0，不产出 NaN/异常。
  assert.deepEqual(introFrameAt(Number.NEGATIVE_INFINITY), introFrameAt(0))
})
